## MODIFIED Requirements

### Requirement: list_accounts returns the caller's accounts
`list_accounts` SHALL take no input and return every account the caller is a
member of, each with:
- id, display name, bank, currency;
- the IBAN masked to its last 4 characters, or null for a cash account;
- the caller's role;
- the "reconciled up to" date;
- the account's current balance in minor units, the date it is as of, and whether
  it is reconciled.

The tool's description SHALL tell the caller to state the as-of date whenever it
quotes a balance, and to say that the balance is not reconciled when the flag is
false.

#### Scenario: Accounts with roles
- **WHEN** a user who owns one account and views another calls `list_accounts`
- **THEN** both are returned with roles `owner` and `viewer`

#### Scenario: Balance is returned with its date
- **WHEN** a member calls `list_accounts` for an account whose latest imported
  transaction is dated 2026-10-30
- **THEN** the account carries its stored balance, as of 2026-10-30, and its
  reconciled flag

#### Scenario: Viewer sees the balance
- **WHEN** a viewer calls `list_accounts` for a shared account
- **THEN** the same balance, date and flag are returned as for the owner

#### Scenario: Cash account has no IBAN
- **WHEN** a member calls `list_accounts` and one account is a cash account
- **THEN** that account's bank is `cash`, its masked IBAN is null, and it carries its balance
