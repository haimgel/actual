import { useTranslation } from 'react-i18next';

import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { q } from '@actual-app/core/shared/query';
import type {
  AccountEntity,
  TransactionEntity,
} from '@actual-app/core/types/models';

import { AccountAmount } from '#components/fx/AccountCurrency';
import { useAccountCurrency } from '#hooks/useAccountCurrency';
import { useQuery } from '#hooks/useQuery';

// Beside a leg of a transfer across currencies: the other leg's own amount,
// and on hover the rate the two imply. The transfer icon already shows
// direction, so no sign. Only such legs query, and a budget has few of them.
// A leg still at 0 shows as 0, so one nobody has entered is visible.
export function OtherLeg({
  transaction,
  otherAccountId,
}: {
  transaction: Pick<TransactionEntity, 'account' | 'amount' | 'transfer_id'>;
  otherAccountId: AccountEntity['id'] | null | undefined;
}) {
  const { t } = useTranslation();
  const currencyOf = useAccountCurrency();
  const own = currencyOf(transaction.account);
  const code = otherAccountId ? currencyOf(otherAccountId) : null;
  const transferId =
    transaction.transfer_id && code && code !== own
      ? transaction.transfer_id
      : null;
  const { data } = useQuery<Pick<TransactionEntity, 'amount'>>(
    () =>
      transferId
        ? q('transactions').filter({ id: transferId }).select(['amount'])
        : null,
    [transferId],
  );
  const amount = transferId ? data?.[0]?.amount : undefined;
  if (amount == null) {
    return null;
  }
  return (
    <Text
      title={
        amount && transaction.amount
          ? t('1 {{code}} = {{rate}} {{own}}', {
              code,
              own,
              rate: Math.abs(transaction.amount / amount).toFixed(4),
            })
          : undefined
      }
      style={{
        color: theme.pageTextSubdued,
        marginLeft: 6,
        flexShrink: 0,
        whiteSpace: 'nowrap',
      }}
    >
      <AccountAmount accountId={otherAccountId} value={Math.abs(amount)} />
    </Text>
  );
}
