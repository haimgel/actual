import { aqlQuery } from '#server/aql';
import { createAllBudgets } from '#server/budget/base';
import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import * as sheet from '#server/sheet';
import { batchUpdateTransactions } from '#server/transactions';
import { prefetchBalanceOfForTransaction } from '#server/transactions/transaction-rules';
import * as transfer from '#server/transactions/transfer';
import * as monthUtils from '#shared/months';
import { q } from '#shared/query';
import type { TransactionEntity } from '#types/models';

import { app } from './app';

async function setBase(value: string) {
  await db.update('preferences', { id: 'defaultCurrencyCode', value });
}

async function addTransaction(
  account: string,
  date: string,
  amount: number,
  category: string | null = 'food',
) {
  return db.insertTransaction({ account, date, amount, category });
}

// amount_now is unrounded in SQL; AQL rounds it on output
function converted(id: string) {
  const row = db.firstSync<{
    amount_base: number | null;
    amount_now: number | null;
  }>(
    'SELECT amount_base, amount_now FROM v_transactions_internal_alive WHERE id = ?',
    [id],
  );
  return (
    row && {
      ...row,
      amount_now: row.amount_now == null ? null : Math.round(row.amount_now),
    }
  );
}

// Keeps the months createAllBudgets builds few
beforeEach(() => {
  global.currentMonth = '2024-03';
});
afterEach(() => {
  global.currentMonth = null;
});

beforeEach(async () => {
  await global.emptyDatabase()();
  await loadMappings();
  await db.insertAccount({ id: 'cad', name: 'Chequing' });
  await db.insertAccount({ id: 'usd', name: 'Checking USD' });
  await db.insertCategoryGroup({ id: 'income', name: 'Income', is_income: 1 });
  await db.insertCategoryGroup({ id: 'expenses', name: 'Expenses' });
  await db.insertCategory({ id: 'food', name: 'Food', cat_group: 'expenses' });
  await setBase('CAD');
  await app.handlers['fx-rates-set']({
    rates: [
      {
        from_currency: 'USD',
        to_currency: 'CAD',
        date: '2024-01-01',
        rate: 1.35,
      },
      {
        from_currency: 'USD',
        to_currency: 'CAD',
        date: '2024-01-03',
        rate: 1.4,
      },
    ],
  });
  await app.handlers['fx-account-currency-set']({ id: 'usd', currency: 'USD' });
});

describe('converted amounts', () => {
  it('uses the latest rate strictly before the date, and the latest for now', async () => {
    const second = await addTransaction('usd', '2024-01-02', -1000);
    const third = await addTransaction('usd', '2024-01-03', -1000);
    const fourth = await addTransaction('usd', '2024-01-04', -1000);

    expect(converted(second)).toEqual({
      amount_base: -1350,
      amount_now: -1400,
    });
    // A rate dated the same day is not used yet, so nothing moves when it lands
    expect(converted(third)).toEqual({ amount_base: -1350, amount_now: -1400 });
    expect(converted(fourth)).toEqual({
      amount_base: -1400,
      amount_now: -1400,
    });
  });

  it('keeps amounts in the base currency, and in accounts without a currency', async () => {
    const id = await addTransaction('cad', '2024-01-02', -1234);
    expect(converted(id)).toEqual({ amount_base: -1234, amount_now: -1234 });
  });

  it('uses the earliest rate before the first one', async () => {
    const id = await addTransaction('usd', '2023-12-01', -1000);
    expect(converted(id)?.amount_base).toBe(-1350);
  });

  it('inverts a pair stored the other way', async () => {
    await app.handlers['fx-rates-set']({
      rates: [
        {
          from_currency: 'CAD',
          to_currency: 'EUR',
          date: '2024-01-01',
          rate: 0.68,
        },
      ],
    });
    await db.insertAccount({ id: 'eur', name: 'Cash EUR' });
    await app.handlers['fx-account-currency-set']({
      id: 'eur',
      currency: 'EUR',
    });
    const id = await addTransaction('eur', '2024-01-02', -1000);
    expect(converted(id)?.amount_base).toBe(Math.round(-1000 / 0.68));
  });

  it('ignores derived fields on write', async () => {
    const id = await addTransaction('usd', '2024-01-02', -1000);
    await db.updateTransaction({ id, amount: -2000, amount_base: 5 } as never);
    expect(converted(id)?.amount_base).toBe(-2700);
  });
});

describe('fx-rates-set', () => {
  it('rejects only what cannot be a rate', async () => {
    const result = await app.handlers['fx-rates-set']({
      rates: [
        {
          from_currency: 'USD',
          to_currency: 'CAD',
          date: '2024-01-05',
          rate: 0,
        },
        {
          from_currency: 'usd',
          to_currency: 'CAD',
          date: '2024-01-05',
          rate: 1,
        },
        {
          from_currency: 'USD',
          to_currency: 'CAD',
          date: '2024-02-30',
          rate: 1,
        },
      ],
    });
    expect(result).toMatchObject({ error: 'invalid-rates' });
    expect('detail' in result && result.detail).toHaveLength(3);

    // A large move is still a rate
    expect(
      await app.handlers['fx-rates-set']({
        rates: [
          {
            from_currency: 'USD',
            to_currency: 'CAD',
            date: '2024-01-05',
            rate: 2.8,
          },
        ],
      }),
    ).toEqual({ added: 1, skipped: 0 });
  });

  it('rewrites a stored day only when told to', async () => {
    expect(
      await app.handlers['fx-rates-set']({
        rates: [
          {
            from_currency: 'USD',
            to_currency: 'CAD',
            date: '2024-01-01',
            rate: 9,
          },
        ],
      }),
    ).toEqual({ added: 0, skipped: 1 });
    expect(
      db.firstSync<{ rate: number }>('SELECT rate FROM fx_rates WHERE id = ?', [
        'USD:CAD:20240101',
      ])?.rate,
    ).toBe(1.35);

    await app.handlers['fx-rates-set']({
      rates: [
        {
          from_currency: 'USD',
          to_currency: 'CAD',
          date: '2024-01-01',
          rate: 1.36,
        },
      ],
      overwrite: true,
    });
    expect(
      db.firstSync<{ rate: number }>('SELECT rate FROM fx_rates WHERE id = ?', [
        'USD:CAD:20240101',
      ])?.rate,
    ).toBe(1.36);
  });

  it('refuses the reverse of a stored pair', async () => {
    expect(
      await app.handlers['fx-rates-set']({
        rates: [
          {
            from_currency: 'CAD',
            to_currency: 'USD',
            date: '2024-01-05',
            rate: 0.7,
          },
        ],
      }),
    ).toEqual({ error: 'reverse-pair-stored', pair: 'CAD:USD' });
  });
});

describe('fx-account-currency-set', () => {
  it('refuses a change on an account with history', async () => {
    await addTransaction('cad', '2024-01-02', -1000);
    expect(
      await app.handlers['fx-account-currency-set']({
        id: 'cad',
        currency: 'USD',
      }),
    ).toEqual({ error: 'account-has-transactions' });
  });

  it('refuses a currency without rates to the base', async () => {
    await db.insertAccount({ id: 'gbp', name: 'GBP' });
    expect(
      await app.handlers['fx-account-currency-set']({
        id: 'gbp',
        currency: 'GBP',
      }),
    ).toEqual({ error: 'missing-rates' });
  });

  it('refuses a currency before a base is set', async () => {
    await setBase('');
    await db.insertAccount({ id: 'eur', name: 'EUR' });
    expect(
      await app.handlers['fx-account-currency-set']({
        id: 'eur',
        currency: 'EUR',
      }),
    ).toEqual({ error: 'no-base' });
  });
});

describe('moving transactions', () => {
  it('refuses a move to an account in another currency', async () => {
    const id = await addTransaction('cad', '2024-01-02', -1000);
    await expect(
      batchUpdateTransactions({ updated: [{ id, account: 'usd' }] }),
    ).rejects.toThrow('another currency');
  });
});

describe('budget figures', () => {
  async function spent(month: string) {
    await sheet.waitOnSpreadsheet();
    return sheet
      .get()
      .getCellValue(monthUtils.sheetForMonth(month), 'sum-amount-food');
  }

  beforeEach(async () => {
    await sheet.loadSpreadsheet(db);
  });

  it('converts spending, and follows a rate that arrives later', async () => {
    await addTransaction('cad', '2024-01-10', -500);
    await addTransaction('usd', '2024-01-10', -1000);
    await createAllBudgets();
    expect(await spent('2024-01')).toBe(-500 - 1400);

    await app.handlers['fx-rates-set']({
      rates: [
        {
          from_currency: 'USD',
          to_currency: 'CAD',
          date: '2024-01-08',
          rate: 1.5,
        },
      ],
    });
    expect(await spent('2024-01')).toBe(-500 - 1500);
  });
});

describe('fx-base-switch', () => {
  function value<T>(sql: string) {
    return db.firstSync<{ value: T }>(sql)?.value;
  }

  beforeEach(async () => {
    await sheet.loadSpreadsheet(db);
    await app.handlers['fx-rates-set']({
      rates: [
        {
          from_currency: 'USD',
          to_currency: 'CAD',
          date: '2024-02-15',
          rate: 1.5,
        },
      ],
    });
    await db.update('zero_budgets', {
      id: '202401-food',
      month: 202401,
      category: 'food',
      amount: 1400,
      long_goal: 1,
    });
    await db.update('zero_budgets', {
      id: '202402-food',
      month: 202402,
      category: 'food',
      amount: 1500,
    });
    await db.update('zero_budget_months', { id: '2024-01', buffered: 700 });
    await db.update('categories', {
      id: 'food',
      goal_def: JSON.stringify([
        {
          type: 'periodic',
          amount: 500,
          period: { period: 'month', amount: 1 },
          starting: '2024-01-01',
          limit: { amount: 300, hold: false, period: 'monthly' },
        },
        { type: 'schedule', adjustment: 15, adjustmentType: 'fixed' },
        { type: 'percentage', percent: 10 },
      ]),
    });
  });

  it('converts each month at its last rate, automations at the latest', async () => {
    expect(await app.handlers['fx-base-switch']({ currency: 'USD' })).toEqual(
      {},
    );

    expect(
      db.runQuery(
        'SELECT id, amount, long_goal FROM zero_budgets ORDER BY id',
        [],
        true,
      ),
    ).toEqual([
      { id: '202401-food', amount: 1000, long_goal: 1 },
      { id: '202402-food', amount: 1000, long_goal: null },
    ]);
    expect(
      value(
        `SELECT buffered AS value FROM zero_budget_months WHERE id = '2024-01'`,
      ),
    ).toBe(500);
    expect(
      JSON.parse(
        value(
          `SELECT goal_def AS value FROM categories WHERE id = 'food'`,
        ) as string,
      ),
    ).toMatchObject([
      { amount: 333.33, limit: { amount: 200 } },
      { adjustment: 10 },
      { percent: 10 },
    ]);
    // An account without a currency keeps the old base
    expect(
      value(`SELECT fx_currency AS value FROM accounts WHERE id = 'cad'`),
    ).toBe('CAD');
    expect(
      value(`SELECT value FROM preferences WHERE id = 'defaultCurrencyCode'`),
    ).toBe('USD');
  });

  it('refuses a currency without a rate to the new base', async () => {
    await db.insertAccount({ id: 'gbp', name: 'GBP' });
    await db.update('accounts', { id: 'gbp', fx_currency: 'GBP' });
    expect(await app.handlers['fx-base-switch']({ currency: 'USD' })).toEqual({
      error: 'missing-rates',
      detail: ['GBP'],
    });

    await db.deleteAccount({ id: 'gbp' });
    expect(await app.handlers['fx-base-switch']({ currency: 'USD' })).toEqual(
      {},
    );
  });
});

describe('fx-rates-latest', () => {
  it('gives each account currency its latest rate to the base', async () => {
    expect(await app.handlers['fx-rates-latest']()).toEqual([
      { currency: 'USD', rate: 1.4, date: '2024-01-03' },
    ]);
  });
});

describe('transfers across currencies', () => {
  beforeEach(async () => {
    await db.insertPayee({ name: '', transfer_acct: 'cad' });
  });

  async function amounts() {
    return db.runQuery<{ account: string; amount: number }>(
      'SELECT acct AS account, amount FROM transactions WHERE tombstone = 0 ORDER BY acct',
      [],
      true,
    );
  }

  it('starts the other leg at 0 and never mirrors an amount onto it', async () => {
    const toUsd = await db.insertPayee({ name: '', transfer_acct: 'usd' });
    const transaction = {
      id: 'leg',
      account: 'cad',
      amount: -1400,
      payee: toUsd,
      date: '2024-01-10',
    };
    await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);
    expect(await amounts()).toEqual([
      { account: 'cad', amount: -1400 },
      { account: 'usd', amount: 0 },
    ]);

    const updated = { ...(await db.getTransaction('leg')), amount: -1500 };
    await db.updateTransaction(updated);
    await transfer.onUpdate(updated);
    expect(await amounts()).toEqual([
      { account: 'cad', amount: -1500 },
      { account: 'usd', amount: 0 },
    ]);
  });

  it('mirrors within one currency', async () => {
    await db.insertAccount({ id: 'cad2', name: 'Savings' });
    const toSavings = await db.insertPayee({ name: '', transfer_acct: 'cad2' });
    const transaction = {
      id: 'leg',
      account: 'cad',
      amount: -1000,
      payee: toSavings,
      date: '2024-01-10',
    };
    await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);
    expect(await amounts()).toEqual([
      { account: 'cad', amount: -1000 },
      { account: 'cad2', amount: 1000 },
    ]);
  });

  it('takes an amount entered the same way as the other leg as the other way', async () => {
    const toUsd = await db.insertPayee({ name: '', transfer_acct: 'usd' });
    const transaction = {
      id: 'leg',
      account: 'cad',
      amount: -1400,
      payee: toUsd,
      date: '2024-01-10',
    };
    await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);
    const { transfer_id: other } = await db.getTransaction('leg');

    await batchUpdateTransactions({ updated: [{ id: other, amount: -1000 }] });
    expect(await amounts()).toEqual([
      { account: 'cad', amount: -1400 },
      { account: 'usd', amount: 1000 },
    ]);
  });

  it('starts a leg moved into another currency at 0', async () => {
    await db.insertAccount({ id: 'cad2', name: 'Savings' });
    const toSavings = await db.insertPayee({ name: '', transfer_acct: 'cad2' });
    const toUsd = await db.insertPayee({ name: '', transfer_acct: 'usd' });
    const transaction = {
      id: 'leg',
      account: 'cad',
      amount: -1000,
      payee: toSavings,
      date: '2024-01-10',
    };
    await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    const repointed = { ...(await db.getTransaction('leg')), payee: toUsd };
    await db.updateTransaction(repointed);
    await transfer.onUpdate(repointed);
    expect(await amounts()).toEqual([
      { account: 'cad', amount: -1000 },
      { account: 'usd', amount: 0 },
    ]);
  });
});

describe('BALANCE_OF in a rule formula', () => {
  async function balanceOf(name: string, account: string | undefined) {
    const accounts = await db.getAccounts();
    const balances = await prefetchBalanceOfForTransaction(
      { account, date: '2024-02-01' } as TransactionEntity,
      new Map(accounts.map(a => [a.id, a])),
      [`=BALANCE_OF("${name}")`],
    );
    return balances.get(name);
  }

  beforeEach(async () => {
    await addTransaction('usd', '2024-01-02', 10000);
    await addTransaction('cad', '2024-01-02', 14000);
  });

  it("gives the balance in the transaction's currency", async () => {
    expect(await balanceOf('Checking USD', 'cad')).toBe(14000);
    expect(await balanceOf('Chequing', 'usd')).toBe(10000);
  });

  it('leaves a balance in the same currency as it is', async () => {
    expect(await balanceOf('Checking USD', 'usd')).toBe(10000);
    expect(await balanceOf('Chequing', 'cad')).toBe(14000);
  });

  it('uses the base currency without an account', async () => {
    expect(await balanceOf('Checking USD', undefined)).toBe(14000);
  });
});

describe('balances across currencies', () => {
  it('converts the sum, so an account netting to 0 stays 0', async () => {
    await app.handlers['fx-rates-set']({
      rates: [
        {
          from_currency: 'USD',
          to_currency: 'CAD',
          date: '2024-01-05',
          rate: 1.333333,
        },
      ],
    });
    for (const amount of [1001, 1001, 1001, -3003]) {
      await addTransaction('usd', '2024-01-10', amount, null);
    }
    const { data } = await aqlQuery(
      q('transactions')
        .filter({ account: 'usd' })
        .calculate({ $sum: '$amount_now' }),
    );
    expect(data).toBe(0);
  });
});
