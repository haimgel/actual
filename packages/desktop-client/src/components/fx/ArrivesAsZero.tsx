import { Trans } from 'react-i18next';

import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import type { AccountEntity } from '@actual-app/core/types/models';
import type { TransObjectLiteral } from '@actual-app/core/types/util';

import { useAccountCurrency } from '#hooks/useAccountCurrency';

// Warns that a balance transferred between currencies arrives as 0. Nothing
// else says so, and until the amount is entered the money is in no total.
export function ArrivesAsZero({
  from,
  to,
}: {
  from: AccountEntity;
  to: AccountEntity | undefined;
}) {
  const currencyOf = useAccountCurrency();
  if (!to || currencyOf(from.id) === currencyOf(to.id)) {
    return null;
  }
  return (
    <Text style={{ display: 'block', marginTop: 10, color: theme.warningText }}>
      <Trans>
        {{ accountName: to.name } as TransObjectLiteral} is in another currency,
        so this transfer arrives there as 0. After closing, open that account
        and enter the amount it received.
      </Trans>
    </Text>
  );
}
