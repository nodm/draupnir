// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import type { CallbackQuery } from '@grammyjs/types';
import {
  applyMigrationsForTest,
  createPgliteDataApiClient,
  type DataApiConfig,
} from 'shared';
import type { LinkedContext } from '../dispatcher';
import type { TelegramClient } from '../telegram';
import { createAccountsHandler, createCoverageHandler } from './accounts';
import { createCashHandler, handleCashCallback, handleCashText } from './cash';
import {
  createNewAccountHandler,
  handleNewAccountCallback,
  handleNewAccountText,
} from './newAccount';

const config: DataApiConfig = {
  resourceArn: 'a',
  secretArn: 'b',
  database: 'c',
};
const query = { id: 'q', message: { message_id: 7 } } as CallbackQuery;

let db: PGlite;
let deps: {
  client: ReturnType<typeof createPgliteDataApiClient>['client'];
  config: DataApiConfig;
  now: () => Date;
};

beforeAll(async () => {
  db = new PGlite();
  await applyMigrationsForTest(db);
  deps = {
    client: createPgliteDataApiClient(db, { role: 'draupnir_app' }).client,
    config,
    now: () => new Date('2026-12-17T10:00:00Z'),
  };
}, 60_000);

beforeEach(async () => {
  await db.exec(
    'TRUNCATE transactions, accounts, account_members, bot_conversations CASCADE',
  );
});

afterAll(async () => {
  await db.close();
});

function user(sub: string, updateId?: number) {
  const sendMessage = vi.fn().mockResolvedValue({});
  const ctx: LinkedContext = {
    update: (updateId === undefined ? {} : { update_id: updateId }) as never,
    chatId: 1,
    telegramUserId: 1,
    telegram: {
      sendMessage,
      editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
    } as unknown as TelegramClient,
    sub,
  };
  const lastText = () => sendMessage.mock.calls.at(-1)?.[1] as string;
  const button = (needle: string): string => {
    const found = sendMessage.mock.calls
      .at(-1)?.[2]
      ?.replyMarkup.inline_keyboard.flat()
      .find((b: { text: string }) => b.text.includes(needle));
    if (!found) throw new Error(`no button ${needle}`);
    return found.callback_data;
  };
  const createCash = async (name: string, amount: string) => {
    await createNewAccountHandler(deps)(ctx, '');
    await handleNewAccountCallback(ctx, query, button('Cash'), deps);
    await handleNewAccountText(ctx, 'eur', deps);
    await handleNewAccountText(ctx, name, deps);
    await handleNewAccountText(ctx, amount, deps);
    await handleNewAccountCallback(ctx, query, button('Create account'), deps);
  };
  return {
    ctx,
    sendMessage,
    lastText,
    button,
    createCash,
    cash: () => createCashHandler(deps)(ctx, ''),
    say: (text: string) => handleCashText(ctx, text, deps),
    press: (data: string) => handleCashCallback(ctx, query, data, deps),
  };
}

const balances = async () =>
  (
    await db.query<{ n: string; b: number }>(
      `SELECT display_name AS n, balance_minor_units AS b FROM accounts ORDER BY display_name`,
    )
  ).rows.map((r) => [r.n, Number(r.b)]);

describe('/newaccount with Cash', () => {
  it('asks only currency, name and amount', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '500');

    const prompts = u.sendMessage.mock.calls.map((c) => c[1] as string);
    expect(prompts.join()).not.toMatch(/IBAN|On what date/);
    expect(u.lastText()).toContain('Created Wallet with 500.00 EUR');
    expect(await balances()).toEqual([['Wallet', 50000]]);
  });

  it('asks again for a negative amount', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '-5').catch(() => undefined);

    expect(u.lastText()).toContain('Cash cannot be negative');
    expect(await balances()).toEqual([]);
  });
});

describe('/cash', () => {
  it('sets the new amount of the only cash account', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '500');

    await u.cash();
    expect(u.lastText()).toContain('Wallet holds 500.00 EUR');
    expect(await u.say('nonsense')).toBe(true);
    expect(u.lastText()).toContain('0 or more');
    await u.say('320');

    expect(u.lastText()).toContain('Wallet now holds 320.00 EUR (-180.00 EUR)');
    expect(await balances()).toEqual([['Wallet', 32000]]);
    expect(await u.say('10')).toBe(false); // the dialogue is closed
  });

  it('asks which account when there are several', async () => {
    const u = user('alice');
    await u.createCash('Home', '100');
    await u.createCash('Wallet', '50');

    await u.cash();
    await u.press(u.button('Wallet'));
    await u.say('75');

    expect(await balances()).toEqual([
      ['Home', 10000],
      ['Wallet', 7500],
    ]);
  });

  it('does not apply a redelivered update again', async () => {
    const alice = user('alice', 77);
    await alice.createCash('Wallet', '500');
    await alice.cash();
    await alice.say('300');
    const { id } = (await db.query<{ id: string }>(`SELECT id FROM accounts`))
      .rows[0] as { id: string };
    await db.exec(
      `INSERT INTO account_members (account_id, user_id, role) VALUES ('${id}', 'bob', 'owner')`,
    );
    const bob = user('bob', 78);
    await bob.cash();
    await bob.say('50');

    // The worker stopped before clearing alice's dialogue: update 77 comes again.
    await alice.cash();
    await alice.say('300');

    expect(await balances()).toEqual([['Wallet', 5000]]);
  });

  it('tells two accounts of the same name apart', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '100');
    await u.createCash('Wallet', '200');

    await u.cash();

    const labels = u.sendMessage.mock.calls
      .at(-1)?.[2]
      ?.replyMarkup.inline_keyboard.flat()
      .map((b: { text: string }) => b.text);
    expect(new Set(labels).size).toBe(2);
    await createAccountsHandler(deps)(u.ctx, '');
    expect(u.lastText().match(/<code>…\w{4}<\/code>/g)).toHaveLength(2);
  });

  it('asks the amount again when the same account is chosen again', async () => {
    const u = user('alice');
    await u.createCash('Home', '100');
    await u.createCash('Wallet', '50');
    await u.cash();
    const data = u.button('Wallet');
    const other = u.button('Home');

    await u.press(data);
    await u.press(data); // the first prompt never arrived

    expect(u.lastText()).toContain('Wallet holds 50.00 EUR');
    await u.press(other); // a different account once one is chosen
    expect(u.lastText()).toContain('expired');
  });

  it('clears the dialogue when the chosen account is no longer owned', async () => {
    const u = user('alice');
    await u.createCash('Home', '100');
    await u.createCash('Wallet', '50');
    await u.cash();
    const data = u.button('Wallet');
    await db.exec(
      `INSERT INTO account_members (account_id, user_id, role) SELECT id, 'bob', 'owner' FROM accounts`,
    );
    await db.exec(`DELETE FROM account_members WHERE user_id = 'alice'`);

    await u.press(data);

    expect(u.lastText()).toContain('Send /cash to start again');
    expect(await u.say('10')).toBe(false);
  });

  it('refuses a currency code that does not exist', async () => {
    const u = user('alice');
    await createNewAccountHandler(deps)(u.ctx, '');
    await handleNewAccountCallback(u.ctx, query, u.button('Cash'), deps);
    await handleNewAccountText(u.ctx, 'EUO', deps);

    expect(u.lastText()).toContain('not a currency code');
  });

  it('points a user without a cash account at /newaccount', async () => {
    const u = user('nobody');
    await u.cash();
    expect(u.lastText()).toContain('/newaccount');
  });
});

describe('other commands', () => {
  it('lists a cash account without IBAN or reconciliation', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '500');

    await createAccountsHandler(deps)(u.ctx, '');

    expect(u.lastText()).toMatch(/Cash · <code>…\w{4}<\/code> · EUR/);
    expect(u.lastText()).not.toMatch(/[Rr]econciled/);
  });

  it('has no coverage for a cash account', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '500');

    await createCoverageHandler(deps)(u.ctx, '');

    expect(u.lastText()).toContain('Cash accounts have no statements');
  });
});
