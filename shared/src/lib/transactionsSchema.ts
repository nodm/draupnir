export const BANKS = [
  'seb',
  'revolut',
  'monobank',
  'swedbank',
  'privatbank',
] as const;

export type Bank = (typeof BANKS)[number];

// The `bank` of an account holding cash. Deliberately not in BANKS: it has no
// statements, so no parser, upload or coverage.
export const CASH_BANK = 'cash';
