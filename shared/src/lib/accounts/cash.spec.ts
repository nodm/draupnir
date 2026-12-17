// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import type { RDSDataClient } from '@aws-sdk/client-rds-data';
import type { DataApiConfig } from '../dataApi';
import { listAccounts } from '../dataTools';
import { NotAccountOwnerError } from '../membership';
import { applyMigrationsForTest } from '../migrations/applyMigrationsForTest';
import { createPgliteDataApiClient } from '../testing/pgliteDataApiClient';
import { createCashAccount, NotCashAccountError, setCashBalance } from './cash';

const config: DataApiConfig = {
  resourceArn: 'a',
  secretArn: 'a',
  database: 'd',
};

describe('cash accounts', () => {
  let db: PGlite;
  let client: RDSDataClient;

  beforeAll(async () => {
    db = new PGlite();
    await applyMigrationsForTest(db);
    client = createPgliteDataApiClient(db, { role: 'draupnir_app' }).client;
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.exec(
      'TRUNCATE transaction_sources, raw_rows, transactions, statement_file_accounts, statement_files, account_members, accounts CASCADE',
    );
  });

  const create = () =>
    createCashAccount(
      client,
      config,
      'alice',
      { currency: 'eur', displayName: ' Wallet ', balanceMinorUnits: 50000 },
      new Date('2026-12-01T10:00:00Z'),
    );
  const set = (sub: string, accountId: string, amount: number, day = '02') =>
    setCashBalance(
      client,
      config,
      sub,
      { accountId, balanceMinorUnits: amount },
      new Date(`2026-12-${day}T10:00:00Z`),
    );
  const list = () =>
    listAccounts.run({ sub: 'alice', db: { client, config } }, {});
  const amounts = async () =>
    (
      await db.query<{ a: string }>(
        `SELECT amount_minor_units::text AS a FROM transactions ORDER BY occurred_at`,
      )
    ).rows.map((r) => Number(r.a));

  it('opens with the amount held, without an IBAN', async () => {
    await create();

    expect(await list()).toMatchObject([
      {
        bank: 'cash',
        currency: 'EUR',
        displayName: 'Wallet',
        ibanMasked: null,
        role: 'owner',
        balanceMinorUnits: 50000,
        balanceAsOf: '2026-12-01',
        balanceReconciled: true,
        reconciledUpTo: null,
      },
    ]);
  });

  it('stores each change of amount as a difference', async () => {
    const { id } = await create();

    await set('alice', id, 32000, '02');
    await set('alice', id, 40000, '03');
    expect(await set('alice', id, 40000, '04')).toEqual({
      changeMinorUnits: 0,
    });

    expect(await amounts()).toEqual([-18000, 8000]);
    expect(await list()).toMatchObject([
      { balanceMinorUnits: 40000, balanceAsOf: '2026-12-03' },
    ]);
  });

  it('refuses a viewer and a stranger', async () => {
    const { id } = await create();
    await db.exec(
      `INSERT INTO account_members (account_id, user_id, role) VALUES ('${id}', 'bob', 'viewer')`,
    );

    await expect(set('bob', id, 1)).rejects.toThrow(NotAccountOwnerError);
    await expect(set('carol', id, 1)).rejects.toThrow(NotAccountOwnerError);
    expect(await amounts()).toEqual([]);
  });

  it('refuses a bank account', async () => {
    await db.exec(`
      INSERT INTO accounts (id, bank, iban, currency, display_name, opened_on, opening_balance_minor_units)
        VALUES ('bank', 'seb', 'IBAN', 'EUR', 'b', '2026-01-01', 0);
      INSERT INTO account_members (account_id, user_id, role) VALUES ('bank', 'alice', 'owner');
    `);

    await expect(set('alice', 'bank', 1)).rejects.toThrow(NotCashAccountError);
    expect(await amounts()).toEqual([]);
  });

  it('refuses a negative amount', async () => {
    const { id } = await create();

    await expect(set('alice', id, -1)).rejects.toThrow('balanceMinorUnits');
  });
});
