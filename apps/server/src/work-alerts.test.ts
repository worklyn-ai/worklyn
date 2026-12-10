import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Goal, Inbox, Task, TelegramStatus } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { TelegramError, type TelegramApi } from './services/telegram.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];
const TOKEN = '123456789:AAEexampleexampleexampleexampleexam';
const CHAT = 701;

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-alerts-'));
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
    if (Date.now() - start > 30_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 40));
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
  return {
    api,
    calls,
    sent: () => calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === String(CHAT)),
    write: (text: string) =>
      updates.push({
        update_id: next++,
        message: {
          message_id: next,
          text,
          chat: { id: CHAT, type: 'private' },
          from: { username: 'me' },
        },
      }),
    press: (data: string, messageText: string) =>
      updates.push({
        update_id: next++,
        callback_query: {
          id: `q${next}`,
          data,
          from: { id: CHAT },
          message: { message_id: 7, text: messageText, chat: { id: CHAT } },
        },
      }),
  };
}

type Markup = { inline_keyboard: { text: string; callback_data?: string }[][] };
const buttonsOf = (c: { body: Record<string, unknown> }) =>
  ((c.body.reply_markup as Markup | undefined)?.inline_keyboard ?? []).flat();

describe('task and goal approvals reach the Inbox and Telegram (D159)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;
  let tg: ReturnType<typeof fakeTelegram>;

  const api = async <T>(method: string, url: string, payload?: object) => {
    const res = await app.inject({
      method: method as 'GET',
      url,
      headers: { cookie },
      ...(payload && { payload }),
    });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? null : res.json()) as T;
  };
  /** The first message to the chat whose text contains this, once it arrives. */
  const message = async (text: string) =>
    (
      await waitFor(
        () => tg.sent().filter((c) => String(c.body.text).includes(text)),
        (s) => s.length > 0,
      )
    )[0]!;

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    tg = fakeTelegram();
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({
      db: handle.db,
      localWorker: worker,
      telegramApi: tg.api,
      telegramIdleMs: 20,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', { name: 'Demo', repoUrl: createRepo() })
    ).id;
    await api('PUT', '/api/telegram/bot', { token: TOKEN });
    const { url } = await api<{ url: string }>('POST', '/api/telegram/link');
    tg.write(`/start ${new URL(url).searchParams.get('start')}`);
    await waitFor(
      () => api<TelegramStatus>('GET', '/api/telegram'),
      (s) => s.me.linked,
    );
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('a task: its plan is approved, then its result accepted, from Telegram', async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
      planFirst: true,
    });
    const plan = await message('A plan needs your approval: Add hello');
    expect(buttonsOf(plan)).toContainEqual({
      text: 'Approve plan',
      callback_data: `tp:${task.id}`,
    });
    // It's in the Inbox too.
    const inbox = await api<Inbox>('GET', '/api/inbox');
    expect(inbox.items[0]).toMatchObject({
      tone: 'warning',
      title: 'A plan needs your approval: Add hello',
      link: `/tasks/${task.id}`,
    });

    tg.press(`tp:${task.id}`, String(plan.body.text));
    const review = await message('Ready for review: Add hello');
    expect(buttonsOf(review)).toContainEqual({ text: 'Accept', callback_data: `ta:${task.id}` });
    const worked = await api<Task>('GET', `/api/tasks/${task.id}`);
    expect(worked.latestExecution).toMatchObject({ attempt: 2, planOnly: false });

    tg.press(`ta:${task.id}`, String(review.body.text));
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'accepted',
    );
    // The message says what happened, and its button is gone.
    const edited = await waitFor(
      () => tg.calls.filter((c) => c.method === 'editMessageText'),
      (s) => s.length >= 2,
    );
    expect(edited.at(-1)!.body.text).toContain('✅ Accepted');
    // Pressing again is answered, not acted on twice.
    tg.press(`ta:${task.id}`, String(review.body.text));
    const answers = await waitFor(
      () => tg.calls.filter((c) => c.method === 'answerCallbackQuery'),
      (s) => s.length >= 3,
    );
    expect(answers.at(-1)!.body.text).toContain('Only a task waiting for review');
  });

  it('a goal: its plan is approved from Telegram', async () => {
    const goal = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Greeting',
      prompt: 'Add a greeting',
    });
    const plan = await message('A plan needs your approval: Greeting');
    expect(String(plan.body.text)).toContain('2 tasks');
    expect(buttonsOf(plan)).toContainEqual({
      text: 'Approve plan',
      callback_data: `ga:${goal.id}`,
    });
    tg.press(`ga:${goal.id}`, String(plan.body.text));
    await waitFor(
      () => api<Goal>('GET', `/api/goals/${goal.id}`),
      (g) => g.status !== 'awaiting_approval',
    );
    // Each of its tasks then asks for a review.
    await message('Ready for review:');
  });

  it('a failed task is sent too, without a button', async () => {
    process.env.FAKE_CLAUDE_MODE = 'fail';
    await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Break it',
      description: 'Fail',
    });
    const failed = await message('Failed: Break it');
    expect(buttonsOf(failed).filter((b) => b.callback_data)).toEqual([]);
  });

  it('sends nothing when the person chose Nothing for now', async () => {
    await api('PATCH', '/api/telegram/link', { send: 'none' });
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Quiet',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    await waitFor(
      () => api<Inbox>('GET', '/api/inbox'),
      (i) => i.items.some((n) => n.title === 'Ready for review: Quiet'),
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(tg.sent().filter((c) => String(c.body.text).includes('Quiet'))).toEqual([]);
  });
});
