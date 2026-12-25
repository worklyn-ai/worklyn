import { scopeOf } from './access.js';
import { randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { TelegramSend, TelegramStatus } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { Logger } from '@worklyn/shared/log';
import { nowIso, type Scope } from './context.js';
import type { SecretBox } from './secrets.js';

/**
 * Calls the Telegram Bot API: returns `result`, or throws with Telegram's description. Tests
 * pass a fake.
 */
export type TelegramApi = (
  token: string,
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown>;

export class TelegramError extends Error {
  constructor(
    message: string,
    /** Telegram's error code: 401 and 404 mean the token no longer works. */
    readonly code: number,
  ) {
    super(message);
  }
}

export const telegramApi: TelegramApi = async (token, method, body, signal) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(40_000),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: unknown;
    description?: string;
    error_code?: number;
  } | null;
  if (!data?.ok) {
    throw new TelegramError(data?.description ?? `Telegram answered ${res.status}`, res.status);
  }
  return data.result;
};

/** What the bot needs from automations: approvals, and messages that start them. */
export interface TelegramEngine {
  decide(scope: Scope, runId: string, approve: boolean): Promise<unknown>;
  telegramMessage(orgId: string, from: { id: string; name: string; text: string }): Promise<number>;
}

/** What the bot needs from tasks and goals (D159): the buttons under their Inbox messages. */
export interface TelegramWork {
  acceptTask(scope: Scope, taskId: string): Promise<unknown>;
  approveTaskPlan(scope: Scope, taskId: string): Promise<unknown>;
  approveGoalPlan(scope: Scope, goalId: string): Promise<unknown>;
}

/** A button's action, from the callback data it carries. */
type Press =
  | { kind: 'run'; approve: boolean; id: string }
  | { kind: 'task' | 'taskPlan' | 'goalPlan'; id: string };

function readPress(data: string | undefined): Press | null {
  const m = /^(a|d|ta|tp|ga):([\w-]+)$/.exec(data ?? '');
  if (!m) return null;
  const id = m[2]!;
  switch (m[1]) {
    case 'a':
      return { kind: 'run', approve: true, id };
    case 'd':
      return { kind: 'run', approve: false, id };
    case 'ta':
      return { kind: 'task', id };
    case 'tp':
      return { kind: 'taskPlan', id };
    default:
      return { kind: 'goalPlan', id };
  }
}

interface Update {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: { id: number; type: string };
    from?: { username?: string; first_name?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number };
    message?: { message_id: number; text?: string; chat: { id: number } };
  };
}

/** A link code is good for this long. */
const CODE_MS = 15 * 60_000;
/** Long polling: Telegram holds the request until something arrives, at most this long. */
const POLL_SECONDS = 25;
const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const RUN_LINK = /^\/automations\?run=([\w-]+)$/;
const TASK_LINK = /^\/tasks\/([\w-]+)$/;
const GOAL_LINK = /^\/goals\/([\w-]+)$/;

/**
 * Telegram (D119): a workspace bot, connected by an owner with the token from @BotFather
 * (kept encrypted). People link their own chat with a one-time code, then get their Inbox
 * there, approve or decline flows with a button, and can start automations by writing to it.
 * It reads with long polling, so it works behind a firewall with no public address.
 */
export class TelegramBridge {
  private readonly loops = new Map<string, AbortController>();
  private unsubscribe: (() => void) | null = null;
  private readonly api: TelegramApi;
  private readonly idleMs: number;

  constructor(
    private readonly deps: {
      db: Kysely<Database>;
      bus: LiveBus;
      secrets: SecretBox;
      engine: TelegramEngine;
      /** Accept and approve buttons for tasks and goals (D159). */
      work?: TelegramWork;
      log: Logger;
      api?: TelegramApi;
      /** The address people open Worklyn at, for "Open in Worklyn" buttons. */
      publicUrl?: string;
      /** Wait between polls that came back empty or failed (tests use a short one). */
      idleMs?: number;
    },
  ) {
    this.api = deps.api ?? telegramApi;
    this.idleMs = deps.idleMs ?? 1000;
  }

  async start(): Promise<void> {
    this.unsubscribe = this.deps.bus.onAny((orgId, event) => {
      if (event.type === 'inbox.updated' && event.itemId) {
        void this.sendItem(orgId, event.userId, event.itemId);
      }
    });
    const bots = await this.deps.db.selectFrom('telegram_bots').select('organization_id').execute();
    for (const b of bots) this.run(b.organization_id);
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const c of this.loops.values()) c.abort();
    this.loops.clear();
  }

  /* ---------- Settings ---------- */

  async status(scope: Scope): Promise<TelegramStatus> {
    const [bot, link] = await Promise.all([
      scope.db
        .selectFrom('telegram_bots')
        .select(['username', 'last_error'])
        .where('organization_id', '=', scope.orgId)
        .executeTakeFirst(),
      scope.db
        .selectFrom('telegram_links')
        .selectAll()
        .where('user_id', '=', scope.actor.id ?? '')
        .where('organization_id', '=', scope.orgId)
        .executeTakeFirst(),
    ]);
    return {
      bot: bot ? { username: bot.username, lastError: bot.last_error } : null,
      me: {
        linked: !!link?.chat_id,
        username: link?.chat_id ? link.username : null,
        send: (link?.send as TelegramSend | undefined) ?? 'important',
        pending: !!link?.code && (link.code_expires_at ?? '') > nowIso(),
      },
    };
  }

  /** An owner connects the bot: the token is checked with Telegram before it is kept. */
  async connect(scope: Scope, token: string): Promise<TelegramStatus> {
    let username: string;
    try {
      const me = (await this.api(token, 'getMe', {})) as { username?: string };
      if (!me.username) throw new Error('That token is not a bot');
      username = me.username;
    } catch (err) {
      throw new HttpError(
        400,
        'connection_failed',
        `Telegram did not accept it: ${err instanceof Error ? err.message : String(err)}`,
        [{ path: 'token', message: 'Check the token from @BotFather' }],
      );
    }
    const row = {
      token: this.deps.secrets.seal(token),
      username,
      update_offset: 0,
      last_error: null,
      connected_by: scope.actor.id,
      created_at: nowIso(),
    };
    await scope.db
      .insertInto('telegram_bots')
      .values({ organization_id: scope.orgId, ...row })
      .onConflict((oc) => oc.column('organization_id').doUpdateSet(row))
      .execute();
    this.run(scope.orgId);
    return this.status(scope);
  }

  /** Disconnecting forgets the bot and every linked chat: a new bot needs new links. */
  async disconnect(scope: Scope): Promise<void> {
    this.loops.get(scope.orgId)?.abort();
    this.loops.delete(scope.orgId);
    await scope.db
      .deleteFrom('telegram_links')
      .where('organization_id', '=', scope.orgId)
      .execute();
    await scope.db.deleteFrom('telegram_bots').where('organization_id', '=', scope.orgId).execute();
  }

  /** A t.me link that, opened and started, links the chat to the person who asked. */
  async startLink(scope: Scope): Promise<{ url: string }> {
    const bot = await scope.db
      .selectFrom('telegram_bots')
      .select('username')
      .where('organization_id', '=', scope.orgId)
      .executeTakeFirst();
    if (!bot) throw new HttpError(409, 'invalid_state', 'An owner has not connected a bot yet');
    const code = randomBytes(12).toString('base64url');
    const values = {
      code,
      code_expires_at: new Date(Date.now() + CODE_MS).toISOString(),
    };
    await scope.db
      .insertInto('telegram_links')
      .values({ user_id: scope.actor.id!, organization_id: scope.orgId, ...values })
      .onConflict((oc) => oc.column('user_id').doUpdateSet(values))
      .execute();
    return { url: `https://t.me/${bot.username}?start=${code}` };
  }

  async setSend(scope: Scope, send: TelegramSend): Promise<TelegramStatus> {
    const res = await scope.db
      .updateTable('telegram_links')
      .set({ send })
      .where('user_id', '=', scope.actor.id ?? '')
      .where('organization_id', '=', scope.orgId)
      .where('chat_id', 'is not', null)
      .executeTakeFirst();
    if (!Number(res.numUpdatedRows))
      throw new HttpError(409, 'invalid_state', 'Link Telegram first');
    return this.status(scope);
  }

  async unlink(scope: Scope): Promise<void> {
    await scope.db
      .deleteFrom('telegram_links')
      .where('user_id', '=', scope.actor.id ?? '')
      .where('organization_id', '=', scope.orgId)
      .execute();
  }

  /* ---------- Reading updates ---------- */

  /** One loop per workspace bot; starting again replaces the old one (a new token). */
  private run(orgId: string): void {
    this.loops.get(orgId)?.abort();
    const stop = new AbortController();
    this.loops.set(orgId, stop);
    void (async () => {
      let backoff = this.idleMs;
      while (!stop.signal.aborted) {
        let wait = 0;
        try {
          const got = await this.poll(orgId, stop.signal);
          if (got === 'gone') break;
          backoff = this.idleMs;
          if (got === 0) wait = this.idleMs;
        } catch (err) {
          if (stop.signal.aborted) break;
          const message = err instanceof Error ? err.message : String(err);
          // A revoked token will not come back by itself: look again only now and then.
          const dead = err instanceof TelegramError && (err.code === 401 || err.code === 404);
          await this.deps.db
            .updateTable('telegram_bots')
            .set({ last_error: clip(message, 300) })
            .where('organization_id', '=', orgId)
            .execute()
            .catch(() => undefined);
          wait = dead ? Math.max(60_000, this.idleMs) : backoff;
          backoff = Math.min(backoff * 2, 60_000);
        }
        if (wait) await sleep(wait, stop.signal);
      }
    })();
  }

  /** Reads what arrived since last time; returns how many updates, or 'gone'. */
  private async poll(orgId: string, signal: AbortSignal): Promise<number | 'gone'> {
    const bot = await this.deps.db
      .selectFrom('telegram_bots')
      .selectAll()
      .where('organization_id', '=', orgId)
      .executeTakeFirst();
    if (!bot) return 'gone';
    const token = this.deps.secrets.open(bot.token);
    const updates = (await this.api(
      token,
      'getUpdates',
      {
        offset: bot.update_offset,
        timeout: POLL_SECONDS,
        allowed_updates: ['message', 'callback_query'],
      },
      AbortSignal.any([signal, AbortSignal.timeout((POLL_SECONDS + 15) * 1000)]),
    )) as Update[];
    for (const u of updates) {
      if (signal.aborted) return updates.length;
      try {
        await this.handle(orgId, token, u);
      } catch (err) {
        this.deps.log.warn('A Telegram update could not be handled', {
          reason: err instanceof Error ? err.message : String(err),
        });
      }
      // Remembered one by one: a restart never handles an update twice.
      await this.deps.db
        .updateTable('telegram_bots')
        .set({ update_offset: u.update_id + 1, last_error: null })
        .where('organization_id', '=', orgId)
        .execute();
    }
    if (!updates.length && bot.last_error) {
      await this.deps.db
        .updateTable('telegram_bots')
        .set({ last_error: null })
        .where('organization_id', '=', orgId)
        .execute();
    }
    return updates.length;
  }

  private async handle(orgId: string, token: string, u: Update): Promise<void> {
    if (u.callback_query) return this.answer(orgId, token, u.callback_query);
    const m = u.message;
    // Private chats only: a group would show everyone's Inbox to the whole group.
    if (!m?.text || m.chat.type !== 'private') return;
    const chatId = String(m.chat.id);
    const say = (text: string) => this.send(token, chatId, text);
    const start = /^\/start(?:@\w+)?\s+(\S+)/.exec(m.text);
    if (start) {
      const now = nowIso();
      const link = await this.deps.db
        .selectFrom('telegram_links')
        .innerJoin('users', 'users.id', 'telegram_links.user_id')
        .select(['telegram_links.user_id', 'telegram_links.code_expires_at', 'users.name'])
        .where('telegram_links.organization_id', '=', orgId)
        .where('telegram_links.code', '=', start[1]!)
        .executeTakeFirst();
      if (!link || (link.code_expires_at ?? '') < now) {
        return say('This link has expired. In Worklyn, open Settings and link Telegram again.');
      }
      // One chat belongs to one person in a workspace.
      await this.deps.db
        .deleteFrom('telegram_links')
        .where('organization_id', '=', orgId)
        .where('chat_id', '=', chatId)
        .where('user_id', '!=', link.user_id)
        .execute();
      await this.deps.db
        .updateTable('telegram_links')
        .set({
          chat_id: chatId,
          username: m.from?.username ? `@${m.from.username}` : (m.from?.first_name ?? null),
          code: null,
          code_expires_at: null,
          linked_at: now,
        })
        .where('user_id', '=', link.user_id)
        .execute();
      this.deps.bus.publish(orgId, { type: 'inbox.updated', userId: link.user_id });
      return say(
        `Linked to Worklyn as <b>${escape(link.name)}</b>. What needs you arrives here, with buttons for approvals.\n\nWrite a message to start an automation that waits for Telegram. Send /stop to unlink.`,
      );
    }
    const person = await this.linked(orgId, chatId);
    if (!person) {
      return say('This chat is not linked yet. In Worklyn, open Settings and link Telegram.');
    }
    if (/^\/stop\b/.test(m.text)) {
      await this.deps.db.deleteFrom('telegram_links').where('user_id', '=', person.id).execute();
      this.deps.bus.publish(orgId, { type: 'inbox.updated', userId: person.id });
      return say('Unlinked. Nothing more is sent here.');
    }
    if (/^\/start\b/.test(m.text)) return say(`Linked as <b>${escape(person.name)}</b>.`);
    const started = await this.deps.engine.telegramMessage(orgId, {
      id: person.id,
      name: person.name,
      text: m.text,
    });
    return say(
      started
        ? `Started ${started === 1 ? 'an automation' : `${started} automations`}.`
        : 'No automation waits for this message. In Worklyn, make one that starts “When someone writes to the Telegram bot”.',
    );
  }

  /**
   * A button pressed under an Inbox message: Approve or Decline a flow, or (D159) Accept a
   * task's result, or approve a task's or a goal's plan. It acts as the linked person.
   */
  private async answer(
    orgId: string,
    token: string,
    q: NonNullable<Update['callback_query']>,
  ): Promise<void> {
    const reply = (text: string) =>
      this.api(token, 'answerCallbackQuery', { callback_query_id: q.id, text });
    const press = readPress(q.data);
    const person = await this.linked(orgId, String(q.from.id));
    if (!press || !person) {
      await reply('This chat is not linked to Worklyn');
      return;
    }
    const scope = await scopeOf(this.deps.db, orgId, person.id);
    const work = this.deps.work;
    const approve = press.kind !== 'run' || press.approve;
    let note: string;
    try {
      switch (press.kind) {
        case 'run':
          await this.deps.engine.decide(scope, press.id, press.approve);
          note = press.approve ? 'Approved' : 'Declined';
          break;
        case 'task':
          if (!work) throw new Error('Open Worklyn to accept it');
          await work.acceptTask(scope, press.id);
          note = 'Accepted';
          break;
        case 'taskPlan':
          if (!work) throw new Error('Open Worklyn to approve it');
          await work.approveTaskPlan(scope, press.id);
          note = 'Plan approved: the agent is on it';
          break;
        case 'goalPlan':
          if (!work) throw new Error('Open Worklyn to approve it');
          await work.approveGoalPlan(scope, press.id);
          note = 'Plan approved: the agents are on it';
          break;
      }
    } catch (err) {
      note = err instanceof Error ? err.message : 'It could not be done';
    }
    await reply(clip(note, 190));
    if (q.message) {
      // The buttons go away, and the message says what happened.
      await this.api(token, 'editMessageText', {
        chat_id: q.message.chat.id,
        message_id: q.message.message_id,
        text: clip(`${q.message.text ?? ''}\n\n${approve ? '✅' : '✖️'} ${note}`, 4000),
      }).catch(() => undefined);
    }
  }

  private async linked(orgId: string, chatId: string) {
    return this.deps.db
      .selectFrom('telegram_links')
      .innerJoin('users', 'users.id', 'telegram_links.user_id')
      .select(['users.id', 'users.name'])
      .where('telegram_links.organization_id', '=', orgId)
      .where('telegram_links.chat_id', '=', chatId)
      .executeTakeFirst();
  }

  /* ---------- Sending the Inbox ---------- */

  private async sendItem(orgId: string, userId: string, itemId: string): Promise<void> {
    try {
      const { db } = this.deps;
      const link = await db
        .selectFrom('telegram_links')
        .select(['chat_id', 'send'])
        .where('user_id', '=', userId)
        .where('organization_id', '=', orgId)
        .executeTakeFirst();
      if (!link?.chat_id || link.send === 'none') return;
      const item = await db
        .selectFrom('notifications')
        .selectAll()
        .where('id', '=', itemId)
        .executeTakeFirst();
      if (!item) return;
      const runId = item.link ? RUN_LINK.exec(item.link)?.[1] : undefined;
      const approval = runId ? await this.waitsForApproval(runId) : false;
      // "What needs you": approvals, warnings and failures.
      if (link.send === 'important' && item.tone !== 'warning' && item.tone !== 'danger') return;
      const bot = await db
        .selectFrom('telegram_bots')
        .select('token')
        .where('organization_id', '=', orgId)
        .executeTakeFirst();
      if (!bot) return;
      const buttons: { text: string; callback_data?: string; url?: string }[][] = [];
      if (approval) {
        buttons.push([
          { text: 'Approve', callback_data: `a:${runId}` },
          { text: 'Decline', callback_data: `d:${runId}` },
        ]);
      } else if (this.deps.work) {
        const action = await this.workAction(orgId, item.link);
        if (action) buttons.push([action]);
      }
      const open = this.openUrl(item.link);
      if (open) buttons.push([{ text: 'Open in Worklyn', url: open }]);
      const icon = { success: '✅', info: 'ℹ️', warning: '⚠️', danger: '⛔' }[item.tone] ?? '';
      await this.send(
        this.deps.secrets.open(bot.token),
        link.chat_id,
        `${icon} <b>${escape(item.title)}</b>${item.body ? `\n\n${escape(clip(item.body, 3000))}` : ''}`,
        buttons,
      );
    } catch (err) {
      this.deps.log.warn('An Inbox item could not be sent to Telegram', {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * The one-tap answer for a task or goal waiting on a person (D159): Accept a result, or
   * approve a plan. Anything else (a conflict, a failure) is answered in Worklyn.
   */
  private async workAction(
    orgId: string,
    link: string | null,
  ): Promise<{ text: string; callback_data: string } | null> {
    if (!link) return null;
    const { db } = this.deps;
    const taskId = TASK_LINK.exec(link)?.[1];
    if (taskId) {
      const task = await db
        .selectFrom('tasks')
        .select(['status', 'kind'])
        .where('id', '=', taskId)
        .where('organization_id', '=', orgId)
        .executeTakeFirst();
      if (task?.kind !== 'work' || task.status !== 'review') return null;
      const e = await db
        .selectFrom('executions')
        .select('plan_only')
        .where('task_id', '=', taskId)
        .orderBy('attempt', 'desc')
        .executeTakeFirst();
      return Number(e?.plan_only) === 1
        ? { text: 'Approve plan', callback_data: `tp:${taskId}` }
        : { text: 'Accept', callback_data: `ta:${taskId}` };
    }
    const goalId = GOAL_LINK.exec(link)?.[1];
    if (goalId) {
      const goal = await db
        .selectFrom('goals')
        .select('status')
        .where('id', '=', goalId)
        .where('organization_id', '=', orgId)
        .executeTakeFirst();
      if (goal?.status === 'awaiting_approval') {
        return { text: 'Approve plan', callback_data: `ga:${goalId}` };
      }
    }
    return null;
  }

  private async waitsForApproval(runId: string): Promise<boolean> {
    const run = await this.deps.db
      .selectFrom('automation_runs')
      .select('flow_state')
      .where('id', '=', runId)
      .executeTakeFirst();
    try {
      const state = JSON.parse(run?.flow_state ?? 'null') as { wait?: { on?: string } } | null;
      return state?.wait?.on === 'approval';
    } catch {
      return false;
    }
  }

  /** Telegram only opens public http(s) links: none when Worklyn runs on this computer. */
  private openUrl(link: string | null): string | null {
    const base = this.deps.publicUrl;
    if (!link || !base) return null;
    try {
      const url = new URL(link, base);
      if (!/^https?:$/.test(url.protocol)) return null;
      if (/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(url.hostname)) return null;
      return url.toString();
    } catch {
      return null;
    }
  }

  private async send(
    token: string,
    chatId: string,
    text: string,
    buttons: { text: string; callback_data?: string; url?: string }[][] = [],
  ): Promise<void> {
    await this.api(token, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(buttons.length && { reply_markup: { inline_keyboard: buttons } }),
    });
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });
}
