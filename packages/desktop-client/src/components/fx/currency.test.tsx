import type {
  AccountEntity,
  TransactionEntity,
} from '@actual-app/core/types/models';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AmountInput } from '#components/util/AmountInput';
import { CurrencyContext } from '#hooks/useAccountCurrency';
import { useAccountsInOtherCurrencies } from '#hooks/useAccountsInOtherCurrencies';
import { useValuedPreviews } from '#hooks/useLatestRates';

import {
  AccountAmount,
  AccountCurrency,
  useNativeFormat,
} from './AccountCurrency';

const accounts = [
  { id: 'cad', name: 'Chequing', fx_currency: null },
  { id: 'cad2', name: 'Savings', fx_currency: 'CAD' },
  { id: 'usd', name: 'Checking USD', fx_currency: 'USD' },
] as AccountEntity[];

vi.mock('@actual-app/core/platform/client/connection', () => ({
  send: async () => [{ currency: 'USD', rate: 1.4, date: '2024-01-02' }],
}));
vi.mock('#hooks/useAccounts', () => ({
  useAccounts: () => ({ data: accounts }),
}));
vi.mock('#hooks/useSyncedPref', () => ({
  useSyncedPref: (name: string) => [
    name === 'defaultCurrencyCode' ? 'CAD' : undefined,
    vi.fn(),
  ],
}));

// The symbol is wrapped in direction marks
const text = (value: string | null | undefined) =>
  value?.replace(/[\u202A\u202C]/g, '');

describe('an amount in no one currency', () => {
  function NativeAmount() {
    return (
      <span data-testid="amount">{useNativeFormat()(1234, 'financial')}</span>
    );
  }
  const shown = () => text(screen.getByTestId('amount').textContent);

  it('has no symbol, rather than that of the base', () => {
    render(<NativeAmount />);
    expect(shown()).toBe('12.34');
  });

  it('takes the symbol of the account around it', () => {
    render(
      <AccountCurrency accountId="usd">
        <NativeAmount />
      </AccountCurrency>,
    );
    expect(shown()).toBe('US$12.34');
  });

  it('applies to the inputs too', () => {
    const { unmount } = render(<AmountInput value={1234} />);
    const input = () =>
      text(screen.getByRole<HTMLInputElement>('textbox').value);
    expect(input()).toBe('12.34');
    unmount();

    render(
      <CurrencyContext.Provider value="USD">
        <AmountInput value={1234} />
      </CurrencyContext.Provider>,
    );
    expect(input()).toBe('US$12.34');
  });
});

describe('AccountAmount', () => {
  it('names the currency of its account', () => {
    const { container } = render(
      <AccountAmount accountId="usd" value={1234} />,
    );
    expect(text(container.textContent)).toBe('US$12.34');
  });
});

describe('useAccountsInOtherCurrencies', () => {
  const otherThan = (ids: string[], transactionId = 'saved') =>
    renderHook(() => useAccountsInOtherCurrencies()).result.current(
      ids.map(account => ({ id: transactionId, account })),
    );

  it('lists the accounts a transaction cannot move to', () => {
    expect(otherThan(['cad'])).toEqual(['usd']);
    expect(otherThan(['usd'])).toEqual(['cad', 'cad2']);
  });

  it('leaves every account open to an unsaved transaction', () => {
    expect(otherThan(['cad'], 'temp')).toEqual([]);
  });

  it('leaves none for a selection in several currencies', () => {
    expect(otherThan(['cad', 'usd'])).toEqual(['cad', 'cad2', 'usd']);
  });
});

describe("upcoming transactions in an account's register", () => {
  const amounts = (accountId: string | undefined, previews: unknown[]) =>
    renderHook(() =>
      useValuedPreviews(previews as TransactionEntity[], accountId),
    ).result;

  it('values a transfer from an account in another currency', async () => {
    const fromUsd = [{ id: '1', account: 'usd', amount: -50000 }];
    const inCad = amounts('cad', fromUsd);
    await waitFor(() => expect(inCad.current[0].amount).toBe(-70000));

    const fromCad = [
      {
        id: '1',
        account: 'cad',
        amount: -50000,
        subtransactions: [{ id: '2', account: 'cad', amount: -14000 }],
      },
    ];
    const inUsd = amounts('usd', fromCad);
    await waitFor(() => expect(inUsd.current[0].amount).toBe(-35714));
    expect(inUsd.current[0].subtransactions?.[0].amount).toBe(-10000);
  });

  it('leaves the rest as they are', () => {
    const previews = [
      { id: '1', account: 'usd', amount: -50000 },
      { id: '2', account: 'cad', amount: -50000 },
    ];
    expect(amounts(undefined, previews).current).toBe(previews);
    expect(amounts('usd', previews).current[0]).toBe(previews[0]);
    expect(amounts('cad2', [previews[1]]).current[0].amount).toBe(-50000);
  });
});
