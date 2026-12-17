import type { CallbackQuery, Document, Message, Update } from '@grammyjs/types';
import type { TelegramClient } from './telegram';

export interface Context {
  update: Update;
  chatId: number;
  telegramUserId: number;
  telegram: TelegramClient;
}

// A user who is linked to a Draupnir identity. Everything past the link check
// acts as `sub`.
export interface LinkedContext extends Context {
  sub: string;
}

export type CommandHandler = (
  ctx: LinkedContext,
  args: string,
) => Promise<void>;

export interface Routes {
  // The linked `sub` for a Telegram user, or null when not linked.
  resolveSub(telegramUserId: number): Promise<string | null>;
  // The only thing an unlinked user can do: link. Receives whatever they sent.
  onUnlinked(ctx: Context): Promise<void>;
  commands: Record<string, CommandHandler>;
  onDocument(
    ctx: LinkedContext,
    message: Message,
    document: Document,
  ): Promise<void>;
  onCallback(
    ctx: LinkedContext,
    query: CallbackQuery,
    data: string,
  ): Promise<void>;
  // Free text. Until the AI chat exists this is the help reply.
  onText(ctx: LinkedContext, text: string): Promise<void>;
}

export const HELP_TEXT = [
  'Send me a CSV statement from your bank and I will import it.',
  '',
  'Commands:',
  '/accounts - your accounts',
  '/newaccount - create an account',
  '/cash - set the amount of a cash account',
  '/coverage - covered periods and gaps',
  '/renameaccount - rename an account',
  '/share - share an account',
  '/unshare - stop sharing an account',
  '/unlink - disconnect this chat',
].join('\n');

// "/cmd@botname args" -> { name: "cmd", args: "args" }
export function parseCommand(
  text: string,
): { name: string; args: string } | null {
  const match = /^\/([A-Za-z0-9_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text);
  return match
    ? {
        name: (match[1] as string).toLowerCase(),
        args: (match[2] ?? '').trim(),
      }
    : null;
}

// Routes one Telegram update. Updates that are not a private-chat message or
// button press from a user are ignored.
export async function dispatch(
  update: Update,
  telegram: TelegramClient,
  routes: Routes,
): Promise<void> {
  const message = update.message;
  const query = update.callback_query;
  const chat = message?.chat ?? query?.message?.chat;
  const from = message?.from ?? query?.from;
  if (!chat || chat.type !== 'private' || !from || from.is_bot) {
    return;
  }

  const base: Context = {
    update,
    chatId: chat.id,
    telegramUserId: from.id,
    telegram,
  };

  const sub = await routes.resolveSub(from.id);
  if (sub === null) {
    // Answered here so the button's spinner stops whatever onUnlinked does.
    if (query) {
      await telegram.answerCallbackQuery(query.id);
    }
    await routes.onUnlinked(base);
    // A statement from a chat that is not linked is refused, and the file
    // must not stay in the chat either. Best effort.
    if (message?.document) {
      await telegram
        .deleteMessage(chat.id, message.message_id)
        .catch(() => undefined);
    }
    return;
  }
  const ctx: LinkedContext = { ...base, sub };

  if (query) {
    await routes.onCallback(ctx, query, query.data ?? '');
    return;
  }
  if (!message) {
    return;
  }
  if (message.document) {
    await routes.onDocument(ctx, message, message.document);
    return;
  }
  if (message.text !== undefined) {
    const command = parseCommand(message.text);
    if (command) {
      // Own properties only: `/__proto__` or `/constructor` must not resolve to
      // something inherited from Object.prototype.
      const handler = Object.prototype.hasOwnProperty.call(
        routes.commands,
        command.name,
      )
        ? routes.commands[command.name]
        : undefined;
      if (typeof handler === 'function') {
        await handler(ctx, command.args);
      } else {
        await telegram.sendMessage(chat.id, HELP_TEXT);
      }
      return;
    }
    await routes.onText(ctx, message.text);
  }
}
