// Handlers for rates and account currencies. Every guard refuses rather than
// warns: these writes fail silently otherwise. See MULTI_CURRENCY.md.
import { createApp } from '#server/app';
import * as db from '#server/db';
import { fromDateRepr } from '#server/models';
import { mutator } from '#server/mutators';
import { batchMessages } from '#server/sync';
import * as monthUtils from '#shared/months';

import { convertAccounts } from './convert';
import { getBaseCurrency, getRate, isCurrencyCode, rateId } from './rates';
import { switchBase } from './switch';

export type FxRateInput = {
  from_currency: string;
  to_currency: string;
  // YYYY-MM-DD
  date: string;
  rate: number;
};

export type FxHandlers = {
  'fx-rates-set': typeof setRates;
  'fx-account-currency-set': typeof setAccountCurrency;
  'fx-base-switch': typeof switchBase;
  'fx-rates-latest': typeof latestRates;
  'fx-accounts-convert': typeof convertAccounts;
};

export const app = createApp<FxHandlers>();
app.method('fx-rates-set', mutator(setRates));
app.method('fx-account-currency-set', mutator(setAccountCurrency));
app.method('fx-base-switch', mutator(switchBase));
app.method('fx-rates-latest', latestRates);
app.method('fx-accounts-convert', mutator(convertAccounts));

function validateRate(input: FxRateInput): string | null {
  if (
    !isCurrencyCode(input.from_currency) ||
    !isCurrencyCode(input.to_currency)
  ) {
    return 'currencies must be ISO codes';
  }
  if (input.from_currency === input.to_currency) {
    return 'a rate needs two different currencies';
  }
  if (
    typeof input.date !== 'string' ||
    !monthUtils.isValidYearMonthDay(input.date)
  ) {
    return 'date must be YYYY-MM-DD';
  }
  // Only what cannot be a rate. Real currencies move 10-20% in a day, and a
  // feed that refused them would go stale exactly when it matters.
  if (
    typeof input.rate !== 'number' ||
    !Number.isFinite(input.rate) ||
    input.rate <= 0
  ) {
    return 'rate must be a positive number';
  }
  return null;
}

// Stores new days; a day already stored is kept unless `overwrite` corrects
// it. Rates are never deleted, so a currency in use always converts. A pair is
// stored in one direction only.
async function setRates({
  rates,
  overwrite = false,
}: {
  rates: FxRateInput[];
  overwrite?: boolean;
}) {
  const errors = rates
    .map((input, index) => ({ index, error: validateRate(input) }))
    .filter(({ error }) => error != null);
  if (errors.length > 0) {
    return { error: 'invalid-rates' as const, detail: errors };
  }

  const pairs = new Set(rates.map(r => `${r.from_currency}:${r.to_currency}`));
  for (const pair of pairs) {
    const [from, to] = pair.split(':');
    if (pairs.has(`${to}:${from}`) || reverseStored(from, to)) {
      return { error: 'reverse-pair-stored' as const, pair };
    }
  }

  let added = 0;
  let skipped = 0;
  await batchMessages(async () => {
    for (const input of rates) {
      const date = db.toDateRepr(input.date);
      const id = rateId(input.from_currency, input.to_currency, date);
      const stored = db.firstSync('SELECT 1 FROM fx_rates WHERE id = ?', [id]);
      if (stored && !overwrite) {
        skipped++;
      } else {
        await (stored
          ? db.updateWithSchema('fx_rates', { id, rate: input.rate })
          : db.insertWithSchema('fx_rates', { id, ...input }));
        added++;
      }
    }
  });
  return { added, skipped };
}

function reverseStored(from: string, to: string): boolean {
  return (
    db.firstSync(
      `SELECT 1 FROM fx_rates
        WHERE from_currency = ? AND to_currency = ? AND tombstone = 0 LIMIT 1`,
      [to, from],
    ) != null
  );
}

// A currency change reinterprets every amount in the account, so it is
// allowed only while the account is empty.
async function setAccountCurrency({
  id,
  currency,
}: {
  id: string;
  currency: string;
}) {
  if (!isCurrencyCode(currency)) {
    return { error: 'invalid-currency' as const };
  }
  const account = db.firstSync<{ fx_currency: string | null }>(
    'SELECT fx_currency FROM accounts WHERE id = ? AND tombstone = 0',
    [id],
  );
  if (!account) {
    return { error: 'unknown-account' as const };
  }
  if (account.fx_currency === currency) {
    return {};
  }
  if (
    db.firstSync(
      'SELECT 1 FROM transactions WHERE acct = ? AND tombstone = 0 LIMIT 1',
      [id],
    )
  ) {
    return { error: 'account-has-transactions' as const };
  }
  // Choosing the base later checks no rates, so an account's currency waits
  // for it
  const base = getBaseCurrency();
  if (!base) {
    return { error: 'no-base' as const };
  }
  if (getRate(currency, base) == null) {
    return { error: 'missing-rates' as const };
  }

  await db.update('accounts', { id, fx_currency: currency });
  return {};
}

// The latest stored rate of each account currency against the base, so
// Settings can show what every converted figure rests on and how current it is.
async function latestRates(): Promise<
  Array<{ currency: string; rate: number | null; date: string | null }>
> {
  const base = getBaseCurrency();
  if (!base) {
    return [];
  }
  const currencies = db.runQuery<{ fx_currency: string }>(
    `SELECT DISTINCT fx_currency FROM accounts
      WHERE tombstone = 0 AND fx_currency IS NOT NULL AND fx_currency != ?
      ORDER BY fx_currency`,
    [base],
    true,
  );
  return currencies.map(({ fx_currency: currency }) => {
    const row = db.firstSync<{
      from_currency: string;
      rate: number;
      date: number;
    }>(
      `SELECT from_currency, rate, date FROM fx_rates
        WHERE tombstone = 0
          AND ((from_currency = ? AND to_currency = ?)
            OR (from_currency = ? AND to_currency = ?))
        ORDER BY date DESC LIMIT 1`,
      [currency, base, base, currency],
    );
    if (!row) {
      return { currency, rate: null, date: null };
    }
    return {
      currency,
      rate: row.from_currency === currency ? row.rate : 1 / row.rate,
      date: fromDateRepr(row.date),
    };
  });
}
