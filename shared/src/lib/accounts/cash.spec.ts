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

  it('applies a retried request once and keeps a newer amount', async () => {
    const { id } = await create();
    const at = (day: string, amount: number, owner: string, req: string) =>
      setCashBalance(
        client,
        config,
        owner,
        { accountId: id, balanceMinorUnits: amount },
        new Date(`2026-12-${day}T10:00:00Z`),
        req,
      );
    await db.exec(
      `INSERT INTO account_members (account_id, user_id, role) VALUES ('${id}', 'bob', 'owner')`,
    );

    expect(await at('02', 32000, 'alice', 'update-1')).toEqual({
      changeMinorUnits: -18000,
    });
    await at('03', 10000, 'bob', 'update-2'); // another owner moves on
    // The first request is delivered again: it must not undo bob's change.
    expect(await at('04', 32000, 'alice', 'update-1')).toEqual({
      changeMinorUnits: -18000,
    });

    expect(await amounts()).toEqual([-18000, -22000]);
    expect(await list()).toMatchObject([{ balanceMinorUnits: 10000 }]);
  });

  it('orders adjustments by when they were applied, whatever the clock says', async () => {
    const { id } = await create();

    await set('alice', id, 100000, '05');
    await set('alice', id, 200000, '02'); // earlier clock reading, applied later
    await set('alice', id, 0, '01');

    const { rows } = await db.query<{ r: string }>(
      `SELECT running_balance_minor_units::text AS r FROM transactions
        ORDER BY occurred_at, source_seq, dedup_key, id`,
    );
    expect(rows.map((x) => Number(x.r))).toEqual([100000, 200000, 0]);
  });

  it('returns the same account when the creation request is repeated', async () => {
    const make = () =>
      createCashAccount(
        client,
        config,
        'alice',
        { currency: 'EUR', displayName: 'Wallet', balanceMinorUnits: 50000 },
        new Date('2026-12-01T10:00:00Z'),
        'confirm-1',
      );

    const first = await make();
    const second = await make();

    expect(second.id).toBe(first.id);
    expect(await list()).toHaveLength(1);
  });

  it('refuses a currency that is not an ISO 4217 code', async () => {
    await expect(
      createCashAccount(client, config, 'alice', {
        currency: 'EUO',
        displayName: 'Wallet',
        balanceMinorUnits: 0,
      }),
    ).rejects.toThrow('currency');
  });
});
