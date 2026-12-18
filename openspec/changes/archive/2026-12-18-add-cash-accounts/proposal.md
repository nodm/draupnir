## Why

Draupnir only knows money that appears in bank statements. Cash on hand is missing from
balances, because every account needs a bank and an IBAN and only statements add data.

## What Changes

- `/newaccount` offers Cash: currency, name and the amount held now.
- New `/cash` command: an owner types the amount they hold, and the difference is stored
  as a balance adjustment.
- Cash accounts appear in `/accounts`, `list_accounts`, transactions and summaries. They
  are left out of statement upload, `/coverage`, rebuild and backfill.

Deliberately not done:

- Recording individual cash expenses or income: an initial amount and later corrections
  are enough (decided 2026-12-17).
- Backdating or deleting entries: setting the amount again corrects a mistake.
- Matching ATM withdrawals to cash: transfers between own accounts are not matched today.

## Capabilities

### New Capabilities

- `cash-accounts`: setting the amount of a cash account and protecting its entries.

### Modified Capabilities

- `transactions-schema`: `cash` accounts; transactions without a raw row.
- `telegram-account-commands`: create a cash account; list and coverage treatment.
- `telegram-statement-upload`: cash accounts are never offered.
- `data-tools`: `list_accounts` returns a null masked IBAN for cash.

## Impact

Code: `shared` (migration, account functions, `list_accounts`), `bot` (commands, upload,
formatting), `ingestion` (rebuild and backfill guards). No new AWS resources.

Prod: one additive migration that widens the `accounts.bank` check. No row is rewritten and
nothing is replaced. Adding the new check scans `accounts` once, under a lock that blocks
reads and writes of that table while it runs (a few rows here, so it is brief). The change is under `shared/`, so every Lambda
redeploys and the migration runs in the same `infra:up`.
