// Handlers for rates and account currencies. Every guard refuses rather than
// warns: these writes fail silently otherwise. See MULTI_CURRENCY.md.
import { createApp } from '#server/app';
import * as db from '#server/db';
import { mutator } from '#server/mutators';
import { batchMessages } from '#server/sync';
import * as monthUtils from '#shared/months';

import { getBaseCurrency, getRate, isCurrencyCode, rateId } from './rates';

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
};

export const app = createApp<FxHandlers>();
app.method('fx-rates-set', mutator(setRates));
app.method('fx-account-currency-set', mutator(setAccountCurrency));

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
