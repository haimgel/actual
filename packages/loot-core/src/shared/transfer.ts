import type { TransactionEntity } from '#types/models';

export function validForTransfer(
  fromTransaction: TransactionEntity,
  toTransaction: TransactionEntity,
  // Resolves an account to its currency code
  currencyOf?: (accountId: string) => string | null,
) {
  const crossCurrency =
    currencyOf?.(fromTransaction.account) !==
    currencyOf?.(toTransaction.account);
  if (
    // not already a transfer
    [fromTransaction, toTransaction].every(tran => tran.transfer_id == null) &&
    fromTransaction.account !== toTransaction.account && // belong to different accounts
    (crossCurrency
      ? fromTransaction.amount * toTransaction.amount < 0 // each leg is its own fact
      : fromTransaction.amount + toTransaction.amount === 0) // amount must zero each other out
  ) {
    return true;
  }
  return false;
}
