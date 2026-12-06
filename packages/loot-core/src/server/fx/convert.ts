// One-off: rewrites accounts that recorded foreign money as base-currency
// amounts into native amounts, from a reviewed plan. Drop this file from the
// patch once the rewrite is done.
import * as db from '#server/db';
import { batchMessages } from '#server/sync';

import { getBaseCurrency, getRate, isCurrencyCode } from './rates';

export type AccountConversion = {
  // Every account whose transactions the plan touches, including accounts
  // that only receive moved transactions
  accounts: Array<{ id: string; currency: string }>;
  // Every live transaction of every account listed, with its native amount;
  // `account` moves it to another listed account
  transactions: Array<{ id: string; amount: number; account?: string }>;
};

type ConvertError =
  | 'invalid-plan'
  | 'unknown-account'
  | 'account-not-in-base'
  | 'plan-incomplete'
  | 'missing-rates';

export async function convertAccounts(
  plan: AccountConversion,
): Promise<{ converted: number } | { error: ConvertError; detail?: unknown }> {
  const base = getBaseCurrency();
  const currencies = new Map(plan.accounts.map(a => [a.id, a.currency]));
  if (
    !base ||
    currencies.size !== plan.accounts.length ||
    plan.accounts.some(a => !isCurrencyCode(a.currency)) ||
    plan.transactions.some(
      t =>
        !Number.isSafeInteger(t.amount) ||
        (t.account != null && !currencies.has(t.account)),
    )
  ) {
    return { error: 'invalid-plan' };
  }

  // Only accounts still holding base-currency history can be rewritten
  for (const { id } of plan.accounts) {
    const account = db.firstSync<{ fx_currency: string | null }>(
      'SELECT fx_currency FROM accounts WHERE id = ? AND tombstone = 0',
      [id],
    );
    if (!account) {
      return { error: 'unknown-account', detail: id };
    }
    if (account.fx_currency && account.fx_currency !== base) {
      return { error: 'account-not-in-base', detail: id };
    }
  }

  const ids = [...currencies.keys()];
  const live = db.runQuery<{
    id: string;
    acct: string;
    transferred_id: string | null;
  }>(
    `SELECT id, acct, transferred_id FROM transactions
      WHERE tombstone = 0 AND acct IN (${ids.map(() => '?').join(', ')})`,
    ids,
    true,
  );
  const planned = new Map(plan.transactions.map(t => [t.id, t]));
  const liveIds = new Set(live.map(t => t.id));
  const uncovered = live.filter(t => !planned.has(t.id)).map(t => t.id);
  const unknown = plan.transactions
    .filter(t => !liveIds.has(t.id))
    .map(t => t.id);
  if (
    uncovered.length > 0 ||
    unknown.length > 0 ||
    planned.size !== plan.transactions.length
  ) {
    return { error: 'plan-incomplete', detail: { uncovered, unknown } };
  }

  const missing = [...new Set(currencies.values())].filter(
    currency => getRate(currency, base) == null,
  );
  if (missing.length > 0) {
    return { error: 'missing-rates', detail: missing };
  }

  const transferPayee = (accountId: string) =>
    db.firstSync<{ id: string }>(
      'SELECT id FROM payees WHERE transfer_acct = ? AND tombstone = 0',
      [accountId],
    )?.id;

  // Currencies first, then amounts, written directly so no transfer logic
  // mirrors an amount onto a leg in another currency
  await batchMessages(async () => {
    for (const { id, currency } of plan.accounts) {
      await db.update('accounts', { id, fx_currency: currency });
    }
    for (const row of live) {
      const { amount, account } = planned.get(
        row.id,
      ) as AccountConversion['transactions'][number];
      const moved = account != null && account !== row.acct;
      await db.update('transactions', {
        id: row.id,
        amount,
        ...(moved ? { acct: account } : {}),
      });
      if (moved && row.transferred_id) {
        await db.update('transactions', {
          id: row.transferred_id,
          description: transferPayee(account),
        });
      }
    }
  });

  return { converted: live.length };
}
