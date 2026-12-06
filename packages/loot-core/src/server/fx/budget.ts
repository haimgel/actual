// Keeps cached budget figures in step with rates, account currencies and the
// base currency, which no upstream cell depends on. Runs on every device that
// applies the change, local or synced.
import * as sheet from '#server/sheet';

type DataMap = Map<string, Map<string, Record<string, unknown>>>;

export function triggerFxChanges(oldValues: DataMap, newValues: DataMap) {
  const changed = (table: string, field: string, id?: string) =>
    [...(newValues.get(table)?.values() ?? [])].some(
      row =>
        (id == null || row.id === id) &&
        (row[field] ?? null) !==
          (oldValues.get(table)?.get(row.id as string)?.[field] ?? null),
    );
  if (
    changed('fx_rates', 'rate') ||
    changed('accounts', 'fx_currency') ||
    changed('preferences', 'value', 'defaultCurrencyCode')
  ) {
    // Dirties query cells too, so balances follow
    sheet.get().recomputeAll();
  }
}
