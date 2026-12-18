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
- **Entries have `dedup_key = 'manual:<request id>'`** and `source_seq = 0`. The request
  id is the Telegram update id, so a redelivered update finds its own row and changes
  nothing, even if another owner set a newer amount in between. (A repeat of an entry that
  changed nothing leaves no row; it can only set the amount the user asked for.)
- **`occurred_at` is assigned under the lock**: never earlier than the account's latest
  entry plus 1 ms, so the order of entries is the order they were applied.
- **The placeholder IBAN is `CASH-<sub>-<dialogue nonce>`.** A retried confirmation hits
  the unique IBAN and returns the account the first attempt created.
- **Currencies are checked against the ISO 4217 list** before a cash account is created.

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
- **Rollback must keep migration 0022 registered** (the runner refuses an applied migration
  it does not know) **and keep the rebuild guard**: code without it erases a cash account's
  entries if rebuild is invoked for it. If the guard has to go, do not invoke
  `rebuild-account` or the backfill for cash accounts until it is back.
