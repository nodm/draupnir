## MODIFIED Requirements

### Requirement: Accounts are owned rows scoped to one user
Every `accounts` row SHALL record:
- a bank identifier restricted to the supported-bank list (`seb`, `revolut`,
  `monobank`, `swedbank`, `privatbank` at the time of writing; adding a bank is a
  migration plus a parser), or `cash` for money held in cash, which has no parser;
- an `iban` and a currency;
- a human-readable display name;
- the date the account was opened (`opened_on`);
- the opening balance in minor units (`opening_balance_minor_units`).

A cash account SHALL carry a generated placeholder instead of an IBAN, which no
statement can name. `iban` SHALL be unique across all accounts, since it identifies exactly one
account; users share an account through membership (see
`row-level-authorization`), never by creating a second account row for the
same IBAN. `accounts` SHALL NOT carry an owner column.

#### Scenario: Duplicate IBAN is rejected
- **WHEN** an insert into `accounts` uses an `iban` already present on another row
- **THEN** the database rejects the insert

#### Scenario: Account created for an upload targets a known bank
- **WHEN** a row is inserted into `accounts` with `bank = 'seb'`
- **THEN** the insert succeeds and the row's `bank` column reads `seb`

#### Scenario: PrivatBank account is accepted
- **WHEN** a row is inserted into `accounts` with `bank = 'privatbank'`
- **THEN** the insert succeeds and the row's `bank` column reads `privatbank`

#### Scenario: Swedbank account is accepted
- **WHEN** a row is inserted into `accounts` with `bank = 'swedbank'`
- **THEN** the insert succeeds and the row's `bank` column reads `swedbank`

#### Scenario: Existing accounts survive the new bank
- **WHEN** the migration adding `privatbank` is applied to a database holding
  `seb`, `revolut`, `monobank` and `swedbank` accounts
- **THEN** all existing accounts and their transactions are unchanged

#### Scenario: Unknown bank value is rejected
- **WHEN** an insert into `accounts` sets `bank` to a value outside the
  supported-bank list
- **THEN** the database rejects the insert

#### Scenario: Opening balance is recorded
- **WHEN** an account is created with `opened_on = 2024-01-15` and an opening
  balance of 0
- **THEN** the row's `opened_on` and `opening_balance_minor_units` read those
  values

#### Scenario: Cash account is accepted
- **WHEN** a row is inserted into `accounts` with `bank = 'cash'`
- **THEN** the insert succeeds and existing accounts are unchanged

### Requirement: Transactions are owned rows linked to an account
Every `transactions` row SHALL record:
- a foreign key to `accounts`;
- `posted_date`, `amount_minor_units`, and `currency`;
- a normalized `description`;
- `fee_minor_units` (0 when the bank reports no fee);
- `balance_after_minor_units` (null when the bank's format has no per-row
  balance);
- a `dedup_key`.

A transaction's visibility SHALL derive from its account's membership; the row
SHALL NOT carry its own owner column. Every transaction of a bank account SHALL be
linked through `transaction_sources` to at least one raw row it was derived from. A
cash account's transactions are entered by an owner and have no raw row.

#### Scenario: Transaction references its account's owner
- **WHEN** a transaction row is inserted referencing an existing account
- **THEN** the insert succeeds and the transaction is visible to exactly the
  users who are members of that account

#### Scenario: Transaction from two overlapping files has two sources
- **WHEN** the same transaction appears in two approved files for one account
- **THEN** one `transactions` row exists for it, linked to two raw rows

#### Scenario: Balance-after is null for formats without balances
- **WHEN** a transaction is derived from a SEB row (no per-row balance in the
  format)
- **THEN** its `balance_after_minor_units` is null

#### Scenario: Cash adjustment has no source
- **WHEN** an owner changes a cash account's amount
- **THEN** the stored transaction has no `transaction_sources` row
