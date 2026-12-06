// Switching the base currency converts the budget's stored figures, so every
// month reads in the new base. Spending converts on its own through the
// views. See MULTI_CURRENCY.md, "Switching the base".
import * as db from '#server/db';
import { batchMessages } from '#server/sync';

import { getBaseCurrency, getRate } from './rates';

type Automation = Record<string, unknown>;

// Automation money fields are whole units; percentages, counts and weights
// are not money.
function convertAutomation(template: Automation, rate: number): Automation {
  const money = (value: unknown) =>
    typeof value === 'number' ? Math.round(value * rate * 100) / 100 : value;
  const result = { ...template };
  if (
    ['periodic', 'by', 'spend', 'goal', 'limit'].includes(String(result.type))
  ) {
    result.amount = money(result.amount);
  }
  if (result.type === 'simple') {
    result.monthly = money(result.monthly);
  }
  if (result.adjustmentType === 'fixed') {
    result.adjustment = money(result.adjustment);
  }
  if (result.limit && typeof result.limit === 'object') {
    const limit = result.limit as Automation;
    result.limit = { ...limit, amount: money(limit.amount) };
  }
  return result;
}

// Converts every stored budget figure and sets the base, in one sync batch.
export async function switchBase({
  currency,
}: {
  currency: string;
}): Promise<{ error?: 'missing-rates'; detail?: string[] }> {
  const from = getBaseCurrency();
  const accounts = db.runQuery<{ id: string; fx_currency: string | null }>(
    'SELECT id, fx_currency FROM accounts WHERE tombstone = 0',
    [],
    true,
  );
  const missing = [
    ...new Set([from, ...accounts.map(a => a.fx_currency || from)]),
  ].filter(code => getRate(code, currency) == null);
  if (missing.length > 0) {
    return { error: 'missing-rates', detail: missing };
  }

  // A month converts at the rate of its last day, close to the spending it
  // covers; months not yet ended, at the latest rate.
  const rates = new Map<number, number>();
  const rateFor = (month: number) => {
    if (!rates.has(month)) {
      rates.set(month, getRate(from, currency, month * 100 + 32) as number);
    }
    return rates.get(month) as number;
  };
  const latest = getRate(from, currency) as number;

  await batchMessages(async () => {
    // An account without a currency was in the old base, and stays in it
    for (const { id, fx_currency } of accounts) {
      if (!fx_currency) {
        await db.update('accounts', { id, fx_currency: from });
      }
    }

    const budgets = db.runQuery<{
      id: string;
      month: number;
      amount: number | null;
      goal: number | null;
    }>('SELECT id, month, amount, goal FROM zero_budgets', [], true);
    for (const { id, month, amount, goal } of budgets) {
      const rate = rateFor(month);
      await db.update('zero_budgets', {
        id,
        amount: amount && Math.round(amount * rate),
        goal: goal && Math.round(goal * rate),
      });
    }

    const held = db.runQuery<{ id: string; buffered: number | null }>(
      'SELECT id, buffered FROM zero_budget_months WHERE buffered != 0',
      [],
      true,
    );
    for (const { id, buffered } of held) {
      const rate = rateFor(parseInt(id.replace('-', '')));
      await db.update('zero_budget_months', {
        id,
        buffered: Math.round((buffered as number) * rate),
      });
    }

    // Automations budget the months ahead, so they convert at the latest rate
    const automated = db.runQuery<{ id: string; goal_def: string }>(
      `SELECT id, goal_def FROM categories
        WHERE goal_def IS NOT NULL AND goal_def != ''`,
      [],
      true,
    );
    for (const { id, goal_def } of automated) {
      const templates = JSON.parse(goal_def);
      if (Array.isArray(templates)) {
        await db.update('categories', {
          id,
          goal_def: JSON.stringify(
            templates.map(t => convertAutomation(t, latest)),
          ),
        });
      }
    }

    await db.update('preferences', {
      id: 'defaultCurrencyCode',
      value: currency,
    });
  });
  return {};
}
