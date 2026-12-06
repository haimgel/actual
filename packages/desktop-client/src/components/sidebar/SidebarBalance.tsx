import type { CSSProperties } from '@actual-app/components/styles';

import { AccountCellValue } from '#components/fx/AccountCurrency';
import { CellValueText } from '#components/spreadsheet/CellValue';
import type { Binding, SheetFields } from '#spreadsheet';

type SidebarBalanceProps<FieldName extends SheetFields<'account'>> = {
  binding: Binding<'account', FieldName>;
  accountId?: string;
  style?: CSSProperties;
  testId?: string;
};

export function SidebarBalance<FieldName extends SheetFields<'account'>>({
  binding,
  accountId,
  style,
  testId,
}: SidebarBalanceProps<FieldName>) {
  return (
    <AccountCellValue<'account', FieldName>
      accountId={accountId}
      binding={binding}
      type="financial"
    >
      {props => (
        <CellValueText<'account', FieldName>
          {...props}
          data-testid={testId ?? props.name}
          style={{ textAlign: 'right', ...style }}
        />
      )}
    </AccountCellValue>
  );
}
