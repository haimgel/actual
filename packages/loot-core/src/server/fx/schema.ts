// Schema and view SQL for multi-currency. See MULTI_CURRENCY.md.

export const fxSchema = {
  fx_rates: {
    id: { type: 'id' },
    from_currency: { type: 'string', required: true },
    to_currency: { type: 'string', required: true },
    date: { type: 'date', required: true },
    rate: { type: 'float', required: true },
    tombstone: { type: 'boolean' },
  },
};

// Read-only fields: computed by the transactions views, dropped on write.
export const fxTransactionFields = {
  amount_base: { type: 'integer', derived: true },
  amount_now: { type: 'integer', derived: true },
};

// Strips the computed columns, for upstream tests that compare whole rows
export function withoutFxFields<T extends object>(row: T): T {
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => !(key in fxTransactionFields)),
  ) as T;
}

const BASE = `(SELECT value FROM preferences WHERE id = 'defaultCurrencyCode')`;

// Joined once into the transactions view, so each row reads its account's
// currency once rather than in every subquery.
export const FX_ACCOUNT_JOIN = 'LEFT JOIN accounts fxa ON fxa.id = _.acct';
const CURRENCY = 'fxa.fx_currency';

// Units of `to` per one `from`: the pair's latest rate strictly before
// `before` when given, else its earliest, so an amount older than the first
// stored rate still converts. A pair is stored in one direction; the other is
// inverted. NULL only when the pair has no rate. Arguments are SQL.
export function rateSql(from: string, to: string, before: string | null) {
  const pick = (
    a: string,
    b: string,
    value: string,
    where: string,
    order: string,
  ) =>
    `(SELECT ${value} FROM fx_rates r
      WHERE r.from_currency = ${a} AND r.to_currency = ${b}
        AND r.tombstone = 0 ${where}
      ORDER BY r.date ${order} LIMIT 1)`;
  const latest = before ? `AND r.date < ${before}` : '';
  const picks = [
    pick(from, to, 'r.rate', latest, 'DESC'),
    pick(to, from, '1.0 / r.rate', latest, 'DESC'),
  ];
  if (before) {
    picks.push(
      pick(from, to, 'r.rate', '', 'ASC'),
      pick(to, from, '1.0 / r.rate', '', 'ASC'),
    );
  }
  return `COALESCE(${picks.join(', ')})`;
}

// An account without a currency, in the base currency, or in a budget with no
// base keeps its amount. A pair without any rate gives NULL, never 1:1.
function converted(before: string | null, round: boolean) {
  const value = `IFNULL(_.amount, 0) * ${rateSql(CURRENCY, BASE, before)}`;
  return `CASE
    WHEN IFNULL(${CURRENCY}, '') = '' OR IFNULL(${BASE}, '') = ''
      OR ${CURRENCY} = ${BASE}
    THEN IFNULL(_.amount, 0)
    ELSE ${round ? `CAST(ROUND(${value}) AS INTEGER)` : value}
  END`;
}

// The view's converted columns, over the raw `transactions` table aliased `_`:
// - amount_base, at the rate strictly before the transaction's date, so a rate
//   arriving on the day changes nothing;
// - amount_now, at the latest rate and unrounded, so a balance is converted
//   once rather than summed from rounded rows. AQL rounds integer outputs.
export const fxViewFields = {
  amount_base: converted('_.date', true),
  amount_now: converted(null, false),
};
