import type { Migration } from './migration';

// FROZEN once applied. Adds `cash` (money held in cash, no statements) to the
// values of accounts.bank. Only the CHECK changes; no row is read or rewritten.
export const m0022: Migration = {
  id: '0022-add-cash-bank',
  statements: [
    `ALTER TABLE accounts DROP CONSTRAINT accounts_bank_check`,
    `ALTER TABLE accounts ADD CONSTRAINT accounts_bank_check
  CHECK (bank IN ('seb', 'revolut', 'monobank', 'swedbank', 'privatbank', 'cash'))`,
  ],
};
