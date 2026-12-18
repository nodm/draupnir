import { randomBytes, randomUUID } from 'node:crypto';
import type { RDSDataClient } from '@aws-sdk/client-rds-data';
import type { CallbackQuery } from '@grammyjs/types';
import {
  formatMinorUnits,
  NotAccountOwnerError,
  parseMinorUnits,
  setCashBalance,
  type DataApiConfig,
} from 'shared';
import { accountLabel, isCash } from '../accounts/format';
import { createConversationStore } from '../conversations';
import type { CommandHandler, LinkedContext } from '../dispatcher';
import { listMemberAccounts, type MemberAccount } from '../memberAccounts';

export const CASH_KIND = 'cash';
export const CASH_ACCOUNT_PREFIX = 'ca';

export interface CashDeps {
  client: RDSDataClient;
  config: DataApiConfig;
  now?: () => Date;
}

// `nonce` ties buttons to this dialogue; buttons of an earlier one are refused.
interface CashState {
  nonce: string;
  step: 'account' | 'amount';
  accountId?: string;
}

const store = (deps: CashDeps, sub: string) =>
  createConversationStore(deps.client, deps.config, sub);

const CANCEL_HINT = 'Send /cancel to stop.';
const EXPIRED = 'That request has expired. Send /cash to start again.';
const UNAVAILABLE =
  'That cash account is not available to you as an owner, so nothing changed.';

async function ownedCashAccounts(
  ctx: LinkedContext,
  deps: CashDeps,
): Promise<MemberAccount[]> {
  return (await listMemberAccounts(deps.client, deps.config, ctx.sub)).filter(
    (a) => a.role === 'owner' && isCash(a),
  );
}

const money = (minor: number, currency: string) =>
  `${formatMinorUnits(minor, currency)} ${currency}`;

const askAmount = (ctx: LinkedContext, account: MemberAccount) =>
  ctx.telegram.sendMessage(
    ctx.chatId,
    `${account.displayName} holds ${money(account.balanceMinorUnits, account.currency)}. How much is there now? ${CANCEL_HINT}`,
  );

export function createCashHandler(deps: CashDeps): CommandHandler {
  return async (ctx) => {
    const accounts = await ownedCashAccounts(ctx, deps);
    if (accounts.length === 0) {
      await ctx.telegram.sendMessage(
        ctx.chatId,
        'You do not own a cash account. Create one with /newaccount and choose Cash.',
      );
      return;
    }
    const nonce = randomBytes(4).toString('hex');
    const only = accounts.length === 1 ? accounts[0] : undefined;
    await store(deps, ctx.sub).set<CashState>(CASH_KIND, {
      nonce,
      step: only ? 'amount' : 'account',
      accountId: only?.id,
    });
    if (only) {
      await askAmount(ctx, only);
      return;
    }
    await ctx.telegram.sendMessage(ctx.chatId, 'Which cash account?', {
      replyMarkup: {
        inline_keyboard: accounts.map((a) => [
          {
            text: `${accountLabel(a)} ${a.currency}`,
            callback_data: `${CASH_ACCOUNT_PREFIX}:${nonce}:${a.id}`,
          },
        ]),
      },
    });
  };
}

// Free text while /cash is open. False when there is no such dialogue, so the
// caller can fall back.
export async function handleCashText(
  ctx: LinkedContext,
  text: string,
  deps: CashDeps,
): Promise<boolean> {
  const conversation = await store(deps, ctx.sub).get<CashState>();
  if (conversation?.kind !== CASH_KIND) return false;
  const { state } = conversation;
  // Every attempt is activity: writing the state back restarts the expiry.
  const keep = () => store(deps, ctx.sub).set<CashState>(CASH_KIND, state);

  if (state.step === 'account') {
    await keep();
    await ctx.telegram.sendMessage(
      ctx.chatId,
      `Please use the buttons above. ${CANCEL_HINT}`,
    );
    return true;
  }

  const account = (await ownedCashAccounts(ctx, deps)).find(
    (a) => a.id === state.accountId,
  );
  if (!account) {
    await store(deps, ctx.sub).clear();
    await ctx.telegram.sendMessage(ctx.chatId, UNAVAILABLE);
    return true;
  }

  const amount = parseMinorUnits(text, account.currency);
  if (amount === null || amount < 0) {
    await keep();
    await ctx.telegram.sendMessage(
      ctx.chatId,
      `Send the amount in ${account.currency} as a number of 0 or more, for example 1250.50. ${CANCEL_HINT}`,
    );
    return true;
  }

  try {
    const { changeMinorUnits } = await setCashBalance(
      deps.client,
      deps.config,
      ctx.sub,
      { accountId: account.id, balanceMinorUnits: amount },
      (deps.now ?? (() => new Date()))(),
      // Telegram redelivers the same update id, so a retry changes nothing.
      `tg-${ctx.update.update_id ?? randomUUID()}`,
    );
    await store(deps, ctx.sub).clear();
    await ctx.telegram.sendMessage(
      ctx.chatId,
      changeMinorUnits === 0
        ? `${account.displayName} already holds ${money(amount, account.currency)}. Nothing changed.`
        : `${account.displayName} now holds ${money(amount, account.currency)} (${changeMinorUnits > 0 ? '+' : ''}${money(changeMinorUnits, account.currency)}).`,
    );
  } catch (error) {
    if (!(error instanceof NotAccountOwnerError)) throw error;
    await store(deps, ctx.sub).clear();
    await ctx.telegram.sendMessage(ctx.chatId, UNAVAILABLE);
  }
  return true;
}

export async function handleCashCallback(
  ctx: LinkedContext,
  query: CallbackQuery,
  data: string,
  deps: CashDeps,
): Promise<void> {
  const { telegram, chatId } = ctx;
  const [, nonce, value] = data.split(':');
  // Whatever happens, these buttons are spent.
  if (query.message) {
    await telegram
      .editMessageReplyMarkup(chatId, query.message.message_id)
      .catch(() => undefined);
  }
  const conversation = await store(deps, ctx.sub).get<CashState>();
  if (
    conversation?.kind !== CASH_KIND ||
    conversation.state.nonce !== nonce ||
    !['account', 'amount'].includes(conversation.state.step) ||
    // Once an account is chosen, only that same choice may come again.
    (conversation.state.step === 'amount' &&
      conversation.state.accountId !== value)
  ) {
    await telegram.sendMessage(chatId, EXPIRED);
    return;
  }
  const account = (await ownedCashAccounts(ctx, deps)).find(
    (a) => a.id === value,
  );
  if (!account) {
    // Nothing is left to press, so do not wait for an answer.
    await store(deps, ctx.sub).clear();
    await telegram.sendMessage(
      chatId,
      `${UNAVAILABLE} Send /cash to start again.`,
    );
    return;
  }
  // The same press again (a retry after the prompt failed to send) asks again.
  await store(deps, ctx.sub).set<CashState>(CASH_KIND, {
    nonce,
    step: 'amount',
    accountId: account.id,
  });
  await askAmount(ctx, account);
}
