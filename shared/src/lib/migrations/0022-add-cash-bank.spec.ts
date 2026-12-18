// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { applyMigrationsForTest } from './applyMigrationsForTest';
import { MIGRATIONS } from './migrations';
import { m0022 } from './0022-add-cash-bank';

const insertAccount = (db: PGlite, id: string, bank: string) =>
  db.query(
    `INSERT INTO accounts (id, bank, iban, currency, display_name, opened_on, opening_balance_minor_units)
     VALUES ($1, $2, $1, 'UAH', $1, '2024-01-01', 0)`,
    [id, bank],
  );

describe('0022-add-cash-bank on existing data', () => {
  it('leaves accounts and transactions of every bank unchanged', async () => {
    const old = new PGlite();
    try {
      await old.exec(
        `DO $$ BEGIN CREATE ROLE draupnir_app LOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
      for (const migration of MIGRATIONS.slice(0, MIGRATIONS.indexOf(m0022))) {
        for (const statement of migration.statements) await old.exec(statement);
      }
      await old.exec(`
        INSERT INTO accounts (id, bank, iban, currency, display_name, opened_on, opening_balance_minor_units) VALUES
          ('a1', 'seb', 'LT100000000000000001', 'EUR', 'SEB', '2026-01-01', 100),
          ('a2', 'privatbank', 'UA100000000000000002', 'UAH', 'Privat', '2026-01-01', 0);
        INSERT INTO transactions (id, account_id, posted_date, amount_minor_units, currency, description, dedup_key)
          VALUES ('t1', 'a1', '2026-01-02', -250, 'EUR', 'coffee', 'k1');
      `);
      const snapshot = async () => ({
        accounts: (await old.query('SELECT * FROM accounts ORDER BY id')).rows,
        transactions: (
          await old.query('SELECT * FROM transactions ORDER BY id')
        ).rows,
      });
      const before = await snapshot();

      for (const statement of m0022.statements) await old.exec(statement);

      expect(await snapshot()).toEqual(before);
      await old.exec(
        `INSERT INTO accounts (id, bank, iban, currency, display_name, opened_on, opening_balance_minor_units)
         VALUES ('c1', 'cash', 'CASH-1', 'EUR', 'Wallet', '2026-01-01', 0)`,
      );
    } finally {
      await old.close();
    }
  }, 60_000);
});

describe('0022-add-cash-bank', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await applyMigrationsForTest(db);
  }, 60_000);
  afterAll(async () => {
    await db.close();
  });

  it('is registered last', () => {
    expect(MIGRATIONS[MIGRATIONS.length - 1]).toBe(m0022);
  });

  it('accepts every supported bank', async () => {
    for (const bank of [
      'seb',
      'revolut',
      'monobank',
      'swedbank',
      'privatbank',
      'cash',
    ]) {
      await insertAccount(db, `ok-${bank}`, bank);
    }
    const { rows } = await db.query<{ bank: string }>(
      `SELECT bank FROM accounts WHERE id LIKE 'ok-%' ORDER BY id`,
    );
    expect(rows.map((r) => r.bank)).toEqual([
      'cash',
      'monobank',
      'privatbank',
      'revolut',
      'seb',
      'swedbank',
    ]);
  });

  it('rejects an unknown bank', async () => {
    await expect(insertAccount(db, 'bad', 'nordea')).rejects.toThrow();
  });
});
