import type { AccountEntity } from '@actual-app/core/types/models';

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
