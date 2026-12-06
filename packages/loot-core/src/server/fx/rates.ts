// Rate lookup and conversion for server code. Transactions are converted by
// the views (see ./schema.ts); this is for figures that are not transactions.
import * as db from '#server/db';
import { currencies } from '#shared/currencies';

import { rateSql } from './schema';

export function isCurrencyCode(value: unknown): value is string {
  return value !== '' && currencies.some(c => c.code === value);
}

export function rateId(from: string, to: string, date: number) {
  return `${from}:${to}:${date}`;
}

// The budget's base currency, or '' when none is set
export function getBaseCurrency(): string {
  const row = db.firstSync<{ value: string | null }>(
    `SELECT value FROM preferences WHERE id = 'defaultCurrencyCode'`,
  );
  return row?.value ?? '';
}

// The account's currency; an account without one is in the base currency
export function getAccountCurrency(accountId: string): string {
  const row = db.firstSync<{ fx_currency: string | null }>(
    'SELECT fx_currency FROM accounts WHERE id = ?',
    [accountId],
  );
  return row?.fx_currency || getBaseCurrency();
}

// Units of `to` per one unit of `from`, picked by the same SQL as the views:
// the latest rate strictly before `before` (YYYYMMDD), else the pair's earliest.
// Null only when the pair has no rate.
export function getRate(
  from: string,
  to: string,
  before = 99999999,
): number | null {
  if (from === to) {
    return 1;
  }
  const row = db.firstSync<{ rate: number | null }>(
    `WITH q(a, b, d) AS (SELECT ?, ?, ?)
      SELECT ${rateSql('q.a', 'q.b', 'q.d')} AS rate FROM q`,
    [from, to, before],
  );
  return row?.rate ?? null;
}

// The latest rate to the base. Every account currency has one: it is checked
// when the currency or the base is set, and rates are never deleted.
function rateToBase(currency: string): number {
  const base = getBaseCurrency();
  const rate = base ? getRate(currency, base) : 1;
  if (rate == null) {
    throw new Error(`No ${currency}:${base} rate`);
  }
  return rate;
}

// An account's amount valued at the latest rate, for figures that are not
// transactions: in `inAccountId`'s currency, or in the base without one.
export function valueNow(
  amount: number,
  accountId: string,
  inAccountId?: string | null,
): number {
  const from = getAccountCurrency(accountId);
  const to = inAccountId ? getAccountCurrency(inAccountId) : getBaseCurrency();
  return Math.round(
    from === to ? amount : (amount * rateToBase(from)) / rateToBase(to),
  );
}

