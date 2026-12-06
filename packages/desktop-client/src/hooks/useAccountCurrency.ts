import { createContext, useCallback } from 'react';

import type { AccountEntity } from '@actual-app/core/types/models';

import { useAccounts } from './useAccounts';
import { useSyncedPref } from './useSyncedPref';

// The currency amounts inside it are in, when not the base: set around an
// account's own figures. useFormat reads it before the base currency.
export const CurrencyContext = createContext<string | null>(null);

// Resolves an account to its currency code. An account without one is in the
// base currency, as the server treats it; null only when no base is set.
export function useAccountCurrency() {
  const { data: accounts = [] } = useAccounts();
  const [base] = useSyncedPref('defaultCurrencyCode');
  return useCallback(
    (accountId: AccountEntity['id']) =>
      accounts.find(account => account.id === accountId)?.fx_currency ||
      base ||
      null,
    [accounts, base],
  );
}

// What a view sums: one account in its own currency, several valued now in the
// base. Pure, so class components can call it.
export function sumField(
  accounts: Array<Pick<AccountEntity, 'id'>>,
  accountId: string | undefined,
) {
  return accounts.some(account => account.id === accountId)
    ? '$amount'
    : '$amount_now';
}
