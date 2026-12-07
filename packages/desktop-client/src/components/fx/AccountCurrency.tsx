import type { ComponentProps, ReactNode } from 'react';

import type { AccountEntity } from '@actual-app/core/types/models';

import { CellValue } from '#components/spreadsheet/CellValue';
import { CurrencyContext, useAccountCurrency } from '#hooks/useAccountCurrency';
import { useFormat } from '#hooks/useFormat';
import type { SheetFields, SheetNames } from '#spreadsheet';

// Two ways to show an account's amounts in its currency; without an account,
// both use the base currency. Formatting to a string: useAccountFormat. A
// component that formats inside, such as CellValue: wrap it in AccountCurrency,
// or use AccountCellValue. Wrap the amount, never a react-aria list item:
// ListBox and GridList render an item's contents outside its wrappers.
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

// useFormat in the account's currency, for amounts formatted to a string
export function useAccountFormat(accountId?: AccountEntity['id'] | null) {
  return useFormat(useAccountCurrency()(accountId ?? ''));
}

// An amount formatted in the account's currency, symbol included
export function AccountAmount({
  accountId,
  value,
}: {
  accountId?: AccountEntity['id'] | null;
  value: number;
}) {
  return useAccountFormat(accountId)(value, 'financial');
}

// A CellValue formatted in the account's currency
export function AccountCellValue<
  SheetName extends SheetNames,
  FieldName extends SheetFields<SheetName>,
>({
  accountId,
  ...props
}: ComponentProps<typeof CellValue<SheetName, FieldName>> & {
  accountId?: AccountEntity['id'] | null;
}) {
  return (
    <AccountCurrency accountId={accountId}>
      <CellValue {...props} />
    </AccountCurrency>
  );
}
