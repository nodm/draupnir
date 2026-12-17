import { randomUUID } from 'node:crypto';
import type { RDSDataClient } from '@aws-sdk/client-rds-data';
import {
  dateParameter,
  executeStatement,
  withCaller,
  type DataApiConfig,
} from '../dataApi';
import { memberPredicate, NotAccountOwnerError } from '../membership';
import { CASH_BANK } from '../transactionsSchema';
import { recomputeAccountBalance } from './balances';
import { InvalidAccountInputError } from './createAccount';
import { normalizeDisplayName } from './renameAccount';

export class NotCashAccountError extends Error {
  constructor() {
    super('The amount can only be set on a cash account');
    this.name = 'NotCashAccountError';
  }
}

const isAmount = (value: number) => Number.isSafeInteger(value) && value >= 0;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

// A cash account opens today with the amount held now. It has no IBAN; the
// column is unique and required, so it gets a placeholder that fails IBAN
// validation and so never matches a statement.
export async function createCashAccount(
  client: RDSDataClient,
  config: DataApiConfig,
  sub: string,
  input: {
    currency: string;
    displayName: string;
    balanceMinorUnits: number;
  },
  now: Date = new Date(),
): Promise<{ id: string; currency: string; displayName: string }> {
  const currency = input.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new InvalidAccountInputError('currency');
  }
  const displayName = normalizeDisplayName(input.displayName);
  if (displayName === null) throw new InvalidAccountInputError('displayName');
  if (!isAmount(input.balanceMinorUnits)) {
    throw new InvalidAccountInputError('balanceMinorUnits');
  }

  const id = await withCaller(client, config, sub, async (transactionId) => {
    const { rows } = await executeStatement(
      client,
      config,
      `SELECT draupnir.create_account(:bank, :iban, :currency, :displayName, CAST(:openedOn AS date), CAST(:openingBalance AS bigint)) AS id`,
      {
        bank: CASH_BANK,
        iban: `CASH-${randomUUID()}`,
        currency,
        displayName,
        openedOn: dateParameter(isoDay(now)),
        openingBalance: input.balanceMinorUnits,
      },
      transactionId,
    );
    return (rows[0] as { id: string }).id;
  });
  return { id, currency, displayName };
}

// Records the amount held now as the difference from the stored balance, so the
// history stays. Setting the same amount again stores nothing, which makes a
// repeated request harmless.
export async function setCashBalance(
  client: RDSDataClient,
  config: DataApiConfig,
  sub: string,
  input: { accountId: string; balanceMinorUnits: number },
  now: Date = new Date(),
): Promise<{ changeMinorUnits: number }> {
  if (!isAmount(input.balanceMinorUnits)) {
    throw new InvalidAccountInputError('balanceMinorUnits');
  }
  const { accountId } = input;

  return withCaller(client, config, sub, async (transactionId) => {
    // FOR UPDATE applies the owner-only update policy: anyone else gets no row.
    const { rows } = await executeStatement(
      client,
      config,
      `SELECT a.bank, a.currency, a.balance_minor_units FROM accounts a
        WHERE a.id = :accountId AND ${memberPredicate('a', 'id', 'owner')}
          FOR UPDATE`,
      { accountId, sub },
      transactionId,
    );
    const account = rows[0] as
      | { bank: string; currency: string; balance_minor_units: number }
      | undefined;
    if (!account) throw new NotAccountOwnerError();
    if (account.bank !== CASH_BANK) throw new NotCashAccountError();

    const change = input.balanceMinorUnits - account.balance_minor_units;
    if (change === 0) return { changeMinorUnits: 0 };

    await executeStatement(
      client,
      config,
      `INSERT INTO transactions (account_id, posted_date, amount_minor_units, currency,
                                 description, dedup_key, occurred_at, source_seq)
       VALUES (:accountId, CAST(:postedDate AS date), CAST(:amount AS bigint), :currency,
               'balance adjustment', :dedupKey, CAST(:occurredAt AS timestamptz), 0)`,
      {
        accountId,
        postedDate: dateParameter(isoDay(now)),
        amount: change,
        currency: account.currency,
        dedupKey: `manual:${randomUUID()}`,
        occurredAt: now.toISOString(),
      },
      transactionId,
    );
    await recomputeAccountBalance(client, config, transactionId, accountId);
    return { changeMinorUnits: change };
  });
}
