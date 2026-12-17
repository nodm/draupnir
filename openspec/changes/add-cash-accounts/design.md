## Context

See proposal.md. Balances are recomputed from stored transactions
(`recomputeAccountBalance`), and owners may already insert transactions under RLS.

## Goals / Non-Goals

**Goals:** store cash using the existing account, membership and balance model.

**Non-Goals:** itemised cash bookkeeping.

## Decisions

- **A cash account is an `accounts` row with `bank = 'cash'`.** Sharing, listing and
  balances work unchanged. A separate table would need its own policies and tools.
- **The amount changes only through transactions.** Setting an amount inserts
  `new - current` under the account's `FOR UPDATE` lock, then recomputes. Overwriting
  `opening_balance_minor_units` would lose history and break running balances.
- **`iban` holds `CASH-<uuid>`.** It keeps `NOT NULL UNIQUE` as it is, so the migration
  only widens a check. It fails IBAN validation, so no statement can match it.
- **`cash` is not in `BANKS`.** That list drives parsers and `Record<Bank, ...>` maps.
- **Entries have `dedup_key = 'manual:<uuid>'`**, `occurred_at = now()`, `source_seq = 0`.
  A redelivered Telegram update finds a zero difference and stores nothing.

Backward compatibility: deployed code never writes `cash`, and the widened check accepts
every value it does write.

`infra:preview` must show Lambda code updates and the `migrate-database` invocation only.
No resource is replaced.

## Risks / Trade-offs

- A rebuild would delete cash entries, which have no raw rows → rebuild and backfill
  refuse cash accounts.
- A lowered amount shows as outgoing in summaries. That is unitemised cash spending.
- An ATM withdrawal counts as outgoing on the bank and incoming on cash in totals.
- Rolling back the code leaves cash rows that old code lists with the raw bank value.
  The migration stays.
