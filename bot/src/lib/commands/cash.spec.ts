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

function user(sub: string) {
  const sendMessage = vi.fn().mockResolvedValue({});
  const ctx: LinkedContext = {
    update: {} as never,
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

    expect(u.lastText()).toContain('Cash · EUR');
    expect(u.lastText()).not.toMatch(/…|[Rr]econciled/);
  });

  it('has no coverage for a cash account', async () => {
    const u = user('alice');
    await u.createCash('Wallet', '500');

    await createCoverageHandler(deps)(u.ctx, '');

    expect(u.lastText()).toContain('Cash accounts have no statements');
  });
});
