# cash-accounts Specification

## Purpose
Lets a user record the cash they hold, per currency, and correct the amount when it changes.

## Requirements

### Requirement: An owner can set a cash account's amount
`/cash` SHALL let a user pick a cash account they own (skipping the pick when they own
exactly one) and type the amount held now. The amount SHALL be validated against the
currency's decimals and SHALL NOT be negative. The reply SHALL state the new balance.
`/cancel` and the 1 hour dialogue expiry SHALL apply.

#### Scenario: Amount goes down
- **WHEN** a cash account holds 500.00 EUR and its owner enters 320
- **THEN** its balance is 320.00 EUR as of today, and one transaction of -180.00 EUR
  described as a balance adjustment is stored

#### Scenario: Amount goes up
- **WHEN** a cash account holds 320.00 EUR and its owner enters 400
- **THEN** its balance is 400.00 EUR and a transaction of +80.00 EUR is stored

#### Scenario: Same amount again
- **WHEN** the owner enters the amount the account already holds
- **THEN** no transaction is stored and the balance is unchanged

#### Scenario: Invalid amount is asked again
- **WHEN** the owner enters a negative number or text
- **THEN** the bot explains and asks again

### Requirement: A repeated request changes nothing
A request to set an amount or to create a cash account that is delivered again SHALL
NOT apply twice: it SHALL report the original result, and SHALL NOT overwrite an amount
another owner set in between.

#### Scenario: Update delivered again after another owner's change
- **WHEN** an owner's amount is applied, another owner then sets a new amount, and the
  first request is delivered again
- **THEN** the amount stays what the other owner set

#### Scenario: Confirmation delivered again
- **WHEN** the confirmation of a new cash account is delivered twice
- **THEN** one account exists

### Requirement: Entries are ordered as they were applied
The entries of a cash account SHALL be ordered by when they were applied, so a running
balance never shows an amount the account did not hold.

#### Scenario: Clock readings out of order
- **WHEN** amounts 1000, 2000 and 0 are set in turn, with clock readings that go backwards
- **THEN** the running balances are 1000, 2000 and 0

### Requirement: A cash currency must be an ISO 4217 code
Creating a cash account SHALL refuse a currency that is not an ISO 4217 code, and the
dialogue SHALL ask again.

#### Scenario: Mistyped currency
- **WHEN** a user answers EUO
- **THEN** the bot says it is not a currency code and asks again

### Requirement: Only an owner can change a cash amount
The system SHALL refuse to change the amount for a viewer, for a non-member, and for
a bank account.

#### Scenario: Viewer is refused
- **WHEN** a viewer of a cash account tries to set its amount
- **THEN** nothing is stored

#### Scenario: Bank account is refused
- **WHEN** setting an amount is attempted on a bank account
- **THEN** nothing is stored

### Requirement: Cash entries are never re-derived
Operations that rebuild or backfill an account from statement rows SHALL refuse a cash
account and leave its transactions unchanged.

#### Scenario: Rebuild of a cash account
- **WHEN** a rebuild is requested for a cash account
- **THEN** it fails and every transaction of the account remains
