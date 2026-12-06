import type { ReactNode } from 'react';

import type { AccountEntity } from '@actual-app/core/types/models';

import { CurrencyContext, useAccountCurrency } from '#hooks/useAccountCurrency';
import { useFormat } from '#hooks/useFormat';

// Formats every amount inside in the account's currency. Without an account,
// amounts are in the base currency.
export function AccountCurrency({
  accountId,
  children,
}: {
  accountId?: AccountEntity['id'] | null;
  children: ReactNode;
}) {
  const currencyOf = useAccountCurrency();
  return (
    <CurrencyContext.Provider value={accountId ? currencyOf(accountId) : null}>
      {children}
    </CurrencyContext.Provider>
  );
}

// An amount formatted in the account's currency, symbol included
export function AccountAmount({
  accountId,
  value,
}: {
  accountId?: AccountEntity['id'] | null;
  value: number;
}) {
  return (
    <AccountCurrency accountId={accountId}>
      <Formatted value={value} />
    </AccountCurrency>
  );
}

function Formatted({ value }: { value: number }) {
  return useFormat()(value, 'financial');
}
