import { z } from 'zod';

/** What reaches a person's Telegram (D119): everything in their Inbox, what needs them, or nothing. */
export const telegramSendSchema = z.enum(['all', 'important', 'none']);
export type TelegramSend = z.infer<typeof telegramSendSchema>;

/** An owner connects the workspace's bot with the token @BotFather gave them. */
export const telegramBotInputSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, 'Paste the whole token @BotFather gave you'),
});

export const telegramLinkInputSchema = z.object({ send: telegramSendSchema });

export interface TelegramStatus {
  /** The workspace's bot, if an owner connected one. */
  bot: { username: string; lastError: string | null } | null;
  /** The person asking. */
  me: {
    linked: boolean;
    /** Their Telegram name, once linked. */
    username: string | null;
    send: TelegramSend;
    /** A link was made and is waiting for them to press Start in Telegram. */
    pending: boolean;
  };
}
