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

// Checks edits before they are written, adjusting `updated` in place.
// - A transaction's amount is a fact in its account's currency: moving it to
//   an account in another currency would silently relabel it, so it throws.
// - A transfer's legs move money opposite ways. Across currencies nothing
//   mirrors them, so an amount entered the same way as the other leg is
//   taken as meant the other way, and the register shows it corrected.
export function checkTransactionUpdates(
  updated:
    | Array<{
        id?: string;
        account?: string | null;
        amount?: number | null;
        transfer_id?: string | null;
      }>
    | undefined,
) {
  for (const update of updated ?? []) {
    const stored =
      update.id &&
      db.firstSync<{ acct: string; transfer_id: string | null }>(
        'SELECT acct, transferred_id AS transfer_id FROM transactions WHERE id = ?',
        [update.id],
      );
    if (!stored) {
      continue;
    }
    const account = update.account || stored.acct;
    if (getAccountCurrency(account) !== getAccountCurrency(stored.acct)) {
      throw new Error(
        'A transaction cannot move to an account in another currency',
      );
    }
    const amount = update.amount;
    const transferId =
      'transfer_id' in update ? update.transfer_id : stored.transfer_id;
    const other =
      typeof amount === 'number' && transferId
        ? db.firstSync<{ acct: string; amount: number }>(
            'SELECT acct, amount FROM transactions WHERE id = ? AND tombstone = 0',
            [transferId],
          )
        : null;
    if (
      typeof amount === 'number' &&
      other &&
      amount * other.amount > 0 &&
      getAccountCurrency(other.acct) !== getAccountCurrency(account)
    ) {
      update.amount = -amount;
    }
  }
}

// The amount for a transfer's other leg in `toAccount`, or none to keep the
// one it has. Across currencies each leg is its own fact: a leg arriving in a
// new currency starts at 0, since mirroring would fabricate it.
export function counterpartAmount(
  transaction: { account: string; amount: number; transfer_id?: string | null },
  toAccount: string,
): { amount?: number } {
  const currency = getAccountCurrency(toAccount);
  if (getAccountCurrency(transaction.account) === currency) {
    return { amount: -transaction.amount };
  }
  const current = transaction.transfer_id
    ? db.firstSync<{ acct: string }>(
        'SELECT acct FROM transactions WHERE id = ?',
        [transaction.transfer_id],
      )?.acct
    : null;
  return current && getAccountCurrency(current) === currency
    ? {}
    : { amount: 0 };
}
