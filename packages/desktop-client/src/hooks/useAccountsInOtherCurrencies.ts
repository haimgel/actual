import { useCallback } from 'react';

import { isTemporaryId } from '@actual-app/core/shared/transactions';
import type { TransactionEntity } from '@actual-app/core/types/models';

import { useAccountCurrency } from './useAccountCurrency';
import { useAccounts } from './useAccounts';

// Accounts not to offer when moving saved transactions: one in another currency
// would relabel their amounts, and the server refuses it
export function useAccountsInOtherCurrencies() {
  const { data: accounts = [] } = useAccounts();
  const currencyOf = useAccountCurrency();
  return useCallback(
    (transactions: Array<Pick<TransactionEntity, 'id' | 'account'>>) => {
      const currencies = transactions
        .filter(transaction => !isTemporaryId(transaction.id))
        .map(transaction => currencyOf(transaction.account));
      return accounts
        .map(account => account.id)
        .filter(id => currencies.some(code => code !== currencyOf(id)));
    },
    [accounts, currencyOf],
  );
}
