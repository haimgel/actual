BEGIN TRANSACTION;

-- Multi-currency (private patch; see MULTI_CURRENCY.md). NULL means the
-- budget's base currency.
ALTER TABLE accounts ADD COLUMN fx_currency TEXT DEFAULT NULL;

-- Units of to_currency per one unit of from_currency on `date` (YYYYMMDD).
-- Ids are deterministic (`USD:CAD:20200812`), so the same day written twice
-- is the same row on every device.
CREATE TABLE IF NOT EXISTS fx_rates
  (id TEXT PRIMARY KEY,
   from_currency TEXT,
   to_currency TEXT,
   date INTEGER,
   rate REAL,
   tombstone INTEGER DEFAULT 0);

CREATE INDEX IF NOT EXISTS fx_rates_pair_date
  ON fx_rates (from_currency, to_currency, date);

COMMIT;
