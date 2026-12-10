import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Automation, CreatedInvite, TelegramStatus } from '@worklyn/shared';
import { buildApp } from './app.js';
import { TelegramError, type TelegramApi } from './services/telegram.js';
import { OWNER, sessionCookie } from './test-utils.js';

const TOKEN = '123456789:AAEexampleexampleexampleexampleexam';

function createRemoteRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

async function waitFor<T>(fn: () => Promise<T> | T, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 20_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

/** A fake Telegram: updates are queued by the test, and every call is recorded. */
function fakeTelegram() {
  const updates: object[] = [];
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  let next = 1;
  const api: TelegramApi = async (token, method, body) => {
    if (token !== TOKEN) throw new TelegramError('Unauthorized', 401);
    if (method === 'getMe') return { id: 1, is_bot: true, username: 'acme_worklyn_bot' };
    if (method === 'getUpdates') {
      const offset = Number(body.offset ?? 0);
      return updates.filter((u) => (u as { update_id: number }).update_id >= offset);
    }
    calls.push({ method, body });
    return true;
  };
  const chat = (id: number) => ({ id, type: 'private' });
  return {
    api,
    calls,
    sent: (chatId: number) =>
      calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === String(chatId)),
    write: (chatId: number, text: string) =>
      updates.push({
        update_id: next++,
        message: { message_id: next, text, chat: chat(chatId), from: { username: `u${chatId}` } },
      }),
    press: (chatId: number, data: string, messageText: string) =>
      updates.push({
        update_id: next++,
        callback_query: {
          id: `q${next}`,
          data,
          from: { id: chatId },
          message: { message_id: 7, text: messageText, chat: { id: chatId } },
        },
      }),
  };
}

describe('Telegram (D119)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let tg: ReturnType<typeof fakeTelegram>;
  let owner: string;
  let member: string;
  let projectId: string;

  type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  const call = (cookie: string, method: Method, url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(cookie: string, method: Method, url: string, payload?: object) => {
    const res = await call(cookie, method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? undefined : res.json()) as T;
  };
  const get = async (id: string) =>
    (await api<Automation[]>(owner, 'GET', '/api/automations')).find((a) => a.id === id)!;
  /** Links a chat to whoever holds the cookie, the way a person does: open the link, Start. */
  const link = async (cookie: string, chatId: number) => {
    const { url } = await api<{ url: string }>(cookie, 'POST', '/api/telegram/link');
    expect(url).toMatch(/^https:\/\/t\.me\/acme_worklyn_bot\?start=[\w-]+$/);
    tg.write(chatId, `/start ${new URL(url).searchParams.get('start')}`);
    return waitFor(
      () => api<TelegramStatus>(cookie, 'GET', '/api/telegram'),
      (s) => s.me.linked,
    );
  };

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    tg = fakeTelegram();
    app = await buildApp({ db: handle.db, telegramApi: tg.api, telegramIdleMs: 20 });
    await app.ready();
    owner = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    const invite = await api<CreatedInvite>(owner, 'POST', '/api/team/invites', {
      role: 'member',
    });
    member = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    projectId = (
      await api<{ id: string }>(owner, 'POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
  });

  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  it('connects a bot (owners only, token checked) and links each person with a code', async () => {
    // Nothing to link to before an owner connects a bot.
    expect((await call(member, 'POST', '/api/telegram/link')).statusCode).toBe(409);
    expect((await call(member, 'PUT', '/api/telegram/bot', { token: TOKEN })).statusCode).toBe(403);
    const wrong = await call(owner, 'PUT', '/api/telegram/bot', {
      token: '123456789:AAEwrongwrongwrongwrongwrongwrongwr',
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.body).toContain('Unauthorized');
    const status = await api<TelegramStatus>(owner, 'PUT', '/api/telegram/bot', { token: TOKEN });
    expect(status.bot).toEqual({ username: 'acme_worklyn_bot', lastError: null });
    // Kept encrypted.
    const row = await handle.db.selectFrom('telegram_bots').select('token').executeTakeFirst();
    expect(row!.token).not.toContain(TOKEN);

    const linked = await link(member, 501);
    expect(linked.me).toEqual({
      linked: true,
      username: '@u501',
      send: 'important',
      pending: false,
    });
    expect(tg.sent(501).at(-1)!.body.text).toContain('Linked to Worklyn as <b>Dara</b>');
    // A code works once.
    const { url } = await api<{ url: string }>(owner, 'POST', '/api/telegram/link');
    const code = new URL(url).searchParams.get('start');
    tg.write(502, `/start ${code}`);
    await waitFor(
      () => api<TelegramStatus>(owner, 'GET', '/api/telegram'),
      (st) => st.me.linked,
    );
    tg.write(503, `/start ${code}`);
    await waitFor(
      () => tg.sent(503),
      (st) => st.length > 0,
    );
    expect(tg.sent(503)[0]!.body.text).toContain('This link has expired');
    // Strangers are told to link first.
    tg.write(999, 'hello');
    await waitFor(
      () => tg.sent(999),
      (s) => s.length > 0,
    );
    expect(tg.sent(999)[0]!.body.text).toContain('not linked yet');
  });

  it('sends what needs you, and approves a flow with a button', async () => {
    await api(owner, 'PUT', '/api/telegram/bot', { token: TOKEN });
    await link(owner, 601);
    const auto = await api<Automation>(owner, 'POST', '/api/automations', {
      projectId,
      name: 'Ask first',
      schedule: null,
      action: { kind: 'none' },
      flow: [
        { id: 's1', kind: 'notify', title: 'Starting' },
        { id: 's2', kind: 'approval', message: 'Go ahead?' },
        { id: 's3', kind: 'notify', title: 'Went ahead' },
      ],
    });
    await api(owner, 'POST', `/api/automations/${auto.id}/run`);
    const asked = await waitFor(
      () => tg.sent(601).filter((c) => String(c.body.text).includes('your approval is needed')),
      (s) => s.length > 0,
    );
    const runId = (await get(auto.id)).runs[0]!.id;
    expect(asked[0]!.body.reply_markup).toEqual({
      inline_keyboard: [
        [
          { text: 'Approve', callback_data: `a:${runId}` },
          { text: 'Decline', callback_data: `d:${runId}` },
        ],
      ],
    });
    // "Only what needs you": the info message was not sent.
    expect(tg.sent(601).some((c) => String(c.body.text).includes('Starting'))).toBe(false);

    tg.press(601, `a:${runId}`, 'Ask first: your approval is needed');
    const done = await waitFor(
      () => get(auto.id),
      (a) => a.runs[0]!.status !== 'running',
    );
    expect(done.runs[0]!.status).toBe('done');
    expect(tg.calls.find((c) => c.method === 'answerCallbackQuery')!.body.text).toBe('Approved');
    expect(tg.calls.find((c) => c.method === 'editMessageText')!.body.text).toContain(
      '✅ Approved',
    );
    // A second press finds nothing waiting, and says so.
    tg.press(601, `d:${runId}`, 'again');
    await waitFor(
      () => tg.calls.filter((c) => c.method === 'answerCallbackQuery'),
      (c) => c.length === 2,
    );
    expect(tg.calls.filter((c) => c.method === 'answerCallbackQuery')[1]!.body.text).toContain(
      'not waiting',
    );

    // Everything: info messages arrive too; Nothing: none do.
    await api(owner, 'PATCH', '/api/telegram/link', { send: 'all' });
    await api(owner, 'POST', `/api/automations/${auto.id}/run`);
    await waitFor(
      () => tg.sent(601).filter((c) => String(c.body.text).includes('Starting')),
      (s) => s.length > 0,
    );
  });

  it('starts automations that wait for a Telegram message, passing it as data', async () => {
    await api(owner, 'PUT', '/api/telegram/bot', { token: TOKEN });
    await link(member, 701);
    const auto = await api<Automation>(owner, 'POST', '/api/automations', {
      projectId,
      name: 'Deploy on request',
      schedule: null,
      event: { kind: 'telegram', filter: 'deploy' },
      action: { kind: 'none' },
      flow: [{ id: 's1', kind: 'notify', title: 'Asked: {{trigger.label}}' }],
    });
    tg.write(701, 'hello there');
    await waitFor(
      () => tg.sent(701),
      (s) => s.length > 1,
    );
    expect(tg.sent(701).at(-1)!.body.text).toContain('No automation waits for this message');
    tg.write(701, 'Please deploy the docs');
    const ran = await waitFor(
      () => get(auto.id),
      (a) => a.runs.length > 0 && a.runs[0]!.status !== 'running',
    );
    expect(ran.runs[0]!.status).toBe('done');
    expect(tg.sent(701).at(-1)!.body.text).toBe('Started an automation.');
    const run = await handle.db
      .selectFrom('automation_runs')
      .selectAll()
      .where('automation_id', '=', auto.id)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(run)).toContain('A Telegram message from Dara');

    // /stop unlinks; disconnecting the bot forgets every link.
    tg.write(701, '/stop');
    await waitFor(
      () => api<TelegramStatus>(member, 'GET', '/api/telegram'),
      (s) => !s.me.linked,
    );
    await api(owner, 'DELETE', '/api/telegram/bot');
    expect((await api<TelegramStatus>(owner, 'GET', '/api/telegram')).bot).toBeNull();
  });
});
