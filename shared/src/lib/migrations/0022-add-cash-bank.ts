import type { Migration } from './migration';

// FROZEN once applied. Adds `cash` (money held in cash, no statements) to the
// values of accounts.bank. Only the CHECK changes and no row is rewritten, but
// adding the new CHECK scans `accounts` once to validate it, under a lock that
// blocks reads and writes of the table for that moment (a few rows here).
export const m0022: Migration = {
  id: '0022-add-cash-bank',
  statements: [
    `ALTER TABLE accounts DROP CONSTRAINT accounts_bank_check`,
    `ALTER TABLE accounts ADD CONSTRAINT accounts_bank_check
  CHECK (bank IN ('seb', 'revolut', 'monobank', 'swedbank', 'privatbank', 'cash'))`,
  ],
};
