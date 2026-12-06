# MULTI_CURRENCY.md — why this fork exists

**Purpose:** one Actual budget with accounts in several currencies, for a household whose money
lives in more than one country.

- **Transactions stay in their account's currency.**
- **The budget is in one base currency**, Actual's own currency setting, and anything foreign is
  converted into it.
- **The base can change** (CAD → USD after a move) from Settings, converting the budget with it.

## Why a fork, and why this one

- **Upstream has no multi-currency.** Its maintainers will take per-account currencies and
  display, but not stored rates or automatic conversion, which are the core of this. So that part
  is ours to carry whichever way it is built.
- **Not the community PRs (#9356, #9424).** They touch ~140 upstream files; carrying them through
  every upstream release costs more than the feature is worth.
- **The patch is kept small on purpose:** everything possible lives in new `fx` files, upstream
  files get one-line hunks, and anything that can live outside Actual (fetching rates, auditing)
  does, in scripts using the API. Small hunks are what keep rebases cheap.

## Rules that must not be broken

Break one and the data stops being recoverable.

- **A transaction's amount is a fact in its account's currency.** Never converted on write, and
  never moved to an account in another currency, which would relabel it.
- **A cross-currency transfer is two facts, one per leg.** The rate is implied by the two amounts;
  it is never an input. So a counterpart starts at 0 and an edit never mirrors an amount across
  currencies: mirroring would fabricate one.
- **Published rates value; they never record.** They express a foreign amount in the base and
  nothing else.
- **Every client and API consumer runs the fork.** A stock one treats a cross-currency transfer as
  one amount and overwrites a real leg.

## Decisions and their reasons

**Conversion happens in one place.** Two derived columns on the transactions view, nothing stored
per transaction:

- `amount_base` — the rate **strictly before** the transaction's date. Budgets and reports use it.
  A rate arriving on the day changes nothing, so as long as the feed stores each day's rate before
  that day's transactions arrive, a converted value never moves. A late, backfilled or corrected
  rate does move it. Weekends and missed days fall back to the last rate on their own.
- `amount_now` — the latest rate. Balances across accounts and net worth use it: they value what is
  held today. It is rounded once per sum, not per row, so an account netting to 0 stays 0.
- A transaction older than its pair's first rate uses the earliest rate rather than none: an
  unconverted amount would silently drop out of the budget.

**Rates are pairs, stored one way, never deleted.** Actual does not know where rates come from or
derive crosses: the feed stores every pair needed (EUR→USD for a EUR account under a USD base). One
direction per pair, so a day cannot have two answers. Rates are corrected by overwriting, never
deleted, so a currency that converts once always converts.

**Large rate moves are never rejected.** Currencies do move 10–20% in a day, and a feed that
refuses them goes stale exactly when it matters. Only what cannot be a rate is refused; a large
move is reported for a human to check.

**Any rate or currency change recomputes the whole budget.** Upstream's cached cells do not depend
on rates. Targeted recomputes were more code than they were worth; a full one costs a few seconds
a day, in the background.

**Each account shows its own currency.** A React context read by `useFormat` wraps each account's
figures, so components need no changes. Lists mixing accounts wrap each row the same way
(schedules), and transaction registers print every amount with its currency's symbol, so a USD 50
never reads as CAD 50.

- **An amount in no one currency carries no symbol.** A rule's or a filter's amount compares each
  transaction in its own currency, so the base's symbol would mislabel it. The shared `AmountInput`
  works this way everywhere.
- **An upcoming transfer's other leg is shown at the latest rate.** It is a projection, so a rate
  may value it; once posted, the leg starts at 0 like any other.

**Switching the base converts each month's budgets at that month's end-of-month rate.**

- Spending converts at each day's rate regardless, so budgets must convert at a rate close to their
  own month's, or rollover carries the difference into today's balances. One rate for all months
  would move a few percent of everything ever budgeted.
- Month averages track spending a little more closely, but are not worth the extra code. Precision
  in old months is not a goal.
- Money still shifts between To Budget and category balances, about 0.1% of everything ever
  budgeted. Nothing is lost — the total is fixed by the transactions — so rebalance once, right
  after switching.
- Nothing records the switch as a special event: the budget simply reads in the new base.
- Accounts without a currency get the old base written in, so their history keeps its meaning.
- Automation amounts are base-currency figures, so they convert too.

**Envelopes and cash will not tie exactly.** Foreign balances revalue daily while envelopes do not,
so To Budget plus categories drifts from the account total. No transaction can close that gap, since
it moves an account and an envelope alike. It is expected, not an error.

## Guardrails for future changes

- **Budget math, balances and reports read `amount_base` or `amount_now`.** A new upstream query
  that sums `amount` is a silent mismatch; check for them after every rebase.
  Only transactions have these columns: a query on the budget tables keeps `amount`, which is
  already in the base.
- **A wrong number shown without a warning is a defect, used today or not.** After a rebase, also
  check new uses of `useFormat()` and of an account's balance: a foreign one reads as the base.
- **The base changes only through `fx-base-switch`.** Setting `defaultCurrencyCode` any other way
  re-reads every converted figure while budgets stay in the old currency.
- **Additive changes only:** `fx_`-prefixed tables and columns, never an altered upstream one.
- **Keep the patch a short series of commits, one per concern**, rebased onto upstream releases.
