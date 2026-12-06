import { useCallback, useEffect, useMemo, useState } from 'react';

import { send } from '@actual-app/core/platform/client/connection';
import type {
  AccountEntity,
  TransactionEntity,
} from '@actual-app/core/types/models';

import { accountBalance } from '#spreadsheet/bindings';

import { useAccountCurrency } from './useAccountCurrency';
import { useSyncedPref } from './useSyncedPref';

type LatestRate = {
  currency: string;
  rate: number | null;
  date: string | null;
};

// The latest rate of each account currency to the base
export function useLatestRates() {
  const [base] = useSyncedPref('defaultCurrencyCode');
  const [rates, setRates] = useState<LatestRate[]>([]);

  useEffect(() => {
    let current = true;
    void send('fx-rates-latest').then(result => {
      if (current) {
        setRates(result);
      }
    });
    return () => {
      current = false;
    };
  }, [base]);

  return rates;
}

// An account's balance valued now in the base, to combine with other figures
export function accountBalanceNow(accountId: AccountEntity['id']) {
  return {
    name: `account-balance-now-${accountId}`,
    query: accountBalance(accountId).query.calculate({ $sum: '$amount_now' }),
  };
}

// The server's valueNow, for upcoming transactions, which no view converts:
// an account's amount in another's currency, or in the base without one.
// 0 until the rates arrive.
export function useValueNow() {
  const rates = useLatestRates();
  const currencyOf = useAccountCurrency();
  const [base] = useSyncedPref('defaultCurrencyCode');
  return useCallback(
    (
      amount: number,
      accountId: AccountEntity['id'],
      inAccountId?: AccountEntity['id'],
    ) => {
      const from = currencyOf(accountId);
      const to = currencyOf(inAccountId ?? '');
      if (from === to) {
        return amount;
      }
      const rateToBase = (currency: string | null) =>
        currency === base
          ? 1
          : rates.find(rate => rate.currency === currency)?.rate;
      const fromRate = rateToBase(from);
      const toRate = rateToBase(to);
      return fromRate && toRate ? Math.round((amount * fromRate) / toRate) : 0;
    },
    [rates, currencyOf, base],
  );
}

// Upcoming transactions as one account's register shows them: a transfer from
// an account in another currency, valued now in this one's
export function useValuedPreviews(
  previews: readonly TransactionEntity[],
  accountId: AccountEntity['id'] | undefined,
) {
  const valueNow = useValueNow();
  return useMemo(() => {
    const valued = (preview: TransactionEntity): TransactionEntity => ({
      ...preview,
      amount: valueNow(preview.amount, preview.account, accountId),
      ...(preview.subtransactions && {
        subtransactions: preview.subtransactions.map(valued),
      }),
    });
    return accountId
      ? previews.map(preview =>
          preview.account === accountId ? preview : valued(preview),
        )
      : previews;
  }, [previews, accountId, valueNow]);
}
