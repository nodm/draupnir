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
import { isIsoCurrency } from '../money';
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
// validation and so never matches a statement. The placeholder is derived from
// the caller and `requestId`, so repeating the same request (a retried queue
// message) returns the account the first attempt created instead of a second one.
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
  requestId: string = randomUUID(),
): Promise<{ id: string; currency: string; displayName: string }> {
  const currency = input.currency.trim().toUpperCase();
  if (!isIsoCurrency(currency)) {
    throw new InvalidAccountInputError('currency');
  }
  const displayName = normalizeDisplayName(input.displayName);
  if (displayName === null) throw new InvalidAccountInputError('displayName');
  if (!isAmount(input.balanceMinorUnits)) {
    throw new InvalidAccountInputError('balanceMinorUnits');
  }

  const iban = `CASH-${sub}-${requestId}`;
  try {
    const id = await withCaller(client, config, sub, async (transactionId) => {
      const { rows } = await executeStatement(
        client,
        config,
        `SELECT draupnir.create_account(:bank, :iban, :currency, :displayName, CAST(:openedOn AS date), CAST(:openingBalance AS bigint)) AS id`,
        {
          bank: CASH_BANK,
          iban,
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
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('duplicate key'))) {
      throw error;
    }
    // The same request ran before: report that account (only a member sees it).
    const existing = await withCaller(
      client,
      config,
      sub,
      async (transactionId) =>
        (
          await executeStatement(
            client,
            config,
            `SELECT a.id, a.currency, a.display_name FROM accounts a
              WHERE a.iban = :iban AND ${memberPredicate('a', 'id')}`,
            { iban, sub },
            transactionId,
          )
        ).rows[0] as
          | { id: string; currency: string; display_name: string }
          | undefined,
    );
    if (!existing) throw error;
    return {
      id: existing.id,
      currency: existing.currency,
      displayName: existing.display_name,
    };
  }
}

// Records the amount held now as the difference from the stored balance, so the
// history stays. Setting the same amount again stores nothing. A request that
// was already applied (same `requestId`, e.g. a retried queue message) changes
// nothing and reports the original change, so it cannot overwrite a newer
// amount another owner set in between.
export async function setCashBalance(
  client: RDSDataClient,
  config: DataApiConfig,
  sub: string,
  input: { accountId: string; balanceMinorUnits: number },
  now: Date = new Date(),
  requestId: string = randomUUID(),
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

    const dedupKey = `manual:${requestId}`;
    const { rows: applied } = await executeStatement(
      client,
      config,
      `SELECT amount_minor_units FROM transactions
        WHERE account_id = :accountId AND dedup_key = :dedupKey`,
      { accountId, dedupKey },
      transactionId,
    );
    if (applied[0]) {
      return {
        changeMinorUnits: Number(
          (applied[0] as { amount_minor_units: number }).amount_minor_units,
        ),
      };
    }

    const change = input.balanceMinorUnits - account.balance_minor_units;
    if (change === 0) return { changeMinorUnits: 0 };

    await executeStatement(
      client,
      config,
      `INSERT INTO transactions (account_id, posted_date, amount_minor_units, currency,
                                 description, dedup_key, occurred_at, source_seq)
       VALUES (:accountId, CAST(:postedDate AS date), CAST(:amount AS bigint), :currency,
               'balance adjustment', :dedupKey,
               GREATEST(CAST(:occurredAt AS timestamptz),
                        COALESCE((SELECT max(occurred_at) FROM transactions
                                   WHERE account_id = :accountId), '-infinity'::timestamptz)
                          + interval '1 millisecond'),
               0)`,
      {
        accountId,
        postedDate: dateParameter(isoDay(now)),
        amount: change,
        currency: account.currency,
        dedupKey,
        occurredAt: now.toISOString(),
      },
      transactionId,
    );
    await recomputeAccountBalance(client, config, transactionId, accountId);
    return { changeMinorUnits: change };
  });
}
