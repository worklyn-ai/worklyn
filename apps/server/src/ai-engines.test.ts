import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type {
  Agent,
  AiOverview,
  Conversation,
  ConversationDetail,
  EngineId,
  ExecutionEvent,
  Task,
  Worker,
} from '@worklyn/shared';
import { buildApp } from './app.js';
import { isUsageLimit, usageResetAt } from './live/worker-hub.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const fixture = (name: string) => [
  process.execPath,
  fileURLToPath(new URL(`../../worker/src/test-fixtures/${name}`, import.meta.url)),
];

function createRemoteRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 60_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('usage limits in each AI’s words (D83, D96)', () => {
  it('recognises them and when they reset', () => {
    expect(isUsageLimit("You've hit your usage limit. Try again at 3:52 PM.")).toBe(true);
    expect(isUsageLimit('429 RESOURCE_EXHAUSTED: Quota exceeded')).toBe(true);
    expect(isUsageLimit('Claude AI usage limit reached|4102444800')).toBe(true);
    expect(isUsageLimit('Tests failed')).toBe(false);
    const now = new Date(2026, 11, 5, 10, 0).getTime();
    expect(new Date(usageResetAt('Try again at 3:52 PM.', now)).getHours()).toBe(15);
    expect(new Date(usageResetAt('Try again at 3:52 PM.', now)).getMinutes()).toBe(52);
    // A 24-hour clock says no am or pm.
    expect(new Date(usageResetAt('Try again at 15:52.', now)).getHours()).toBe(15);
  });
});

describe('coding AIs beyond Claude Code (D96)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    url: string,
    payload?: object,
  ) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const settled = (id: string) =>
    waitFor(
      () => api<Task>('GET', `/api/tasks/${id}`),
      (t) => ['review', 'failed'].includes(t.status),
    );
  const newTask = (extra: object = {}) =>
    api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Make a file',
      description: 'Add a file',
      ...extra,
    });

  async function start(engines: EngineId[]) {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: fixture('fake-claude.mjs'),
      engineCommands: {
        codex: fixture('fake-codex.mjs'),
        gemini: fixture('fake-gemini.mjs'),
        opencode: fixture('fake-opencode.mjs'),
        antigravity: fixture('fake-antigravity.mjs'),
        copilot: fixture('fake-copilot.mjs'),
      },
      engines,
    });
    app = await buildApp({ db: handle.db, localWorker: worker });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
    // The worker has said which AIs it has.
    await waitFor(
      () => api<AiOverview>('GET', '/api/ai'),
      (o) => o.engines.filter((e) => e.online).length === engines.length,
    );
  }

  afterEach(async () => {
    delete process.env.FAKE_FAIL_REASON;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  describe('with Claude Code, Codex and Gemini CLI installed', () => {
    beforeEach(() => start(['claude', 'codex', 'gemini']));

    it('shows what the machine has and uses Claude Code automatically', async () => {
      const overview = await api<AiOverview>('GET', '/api/ai');
      expect(overview.choice).toEqual({ engine: null, model: null });
      expect(overview.automatic).toBe('claude');
      expect(overview.engines.map((e) => [e.id, e.online, e.versions[0]])).toEqual([
        ['claude', 1, '9.9.9'],
        ['codex', 1, '0.99.0'],
        ['gemini', 1, '0.40.0'],
        ['opencode', 0, undefined],
        ['antigravity', 0, undefined],
        ['copilot', 0, undefined],
      ]);
      const [machine] = await api<Worker[]>('GET', '/api/workers');
      expect(machine!.engines.map((e) => e.id)).toEqual(['claude', 'codex', 'gemini']);

      const task = await settled((await newTask()).id);
      expect(task.status).toBe('review');
      expect(task.latestExecution).toMatchObject({ engine: 'claude', model: null });
    });

    it("shows who each AI is signed in as only to the machine's owner (D97)", async () => {
      const account = {
        method: 'subscription',
        email: 'dev@example.test',
        organization: null,
        plan: 'Max',
        defaultModel: 'opus',
      };
      const me = (await api<{ user: { id: string } }>('GET', '/api/auth/me')).user.id;
      const own = (owner: string | null) =>
        handle.db
          .updateTable('workers')
          .set({
            owner_user_id: owner,
            engines: JSON.stringify([{ id: 'claude', version: '9.9.9', account }]),
          })
          .execute();

      await own(me);
      const mine = (await api<AiOverview>('GET', '/api/ai')).engines[0]!.mine;
      expect(mine).toEqual([{ worker: expect.any(String), online: true, account }]);
      // The machines list, which every member sees, never carries it.
      const res = await app.inject({ method: 'GET', url: '/api/workers', headers: { cookie } });
      expect(res.body).not.toContain('dev@example.test');

      await own(null);
      expect((await api<AiOverview>('GET', '/api/ai')).engines[0]!.mine).toEqual([]);
    });

    it('runs work with the AI the workspace, agent or task picked, in that order', async () => {
      // Workspace: Gemini Flash.
      await api('PUT', '/api/ai', { engine: 'gemini', model: 'flash' });
      const g = await settled((await newTask()).id);
      expect(g.status).toBe('review');
      expect(g.latestExecution).toMatchObject({ engine: 'gemini', model: 'flash' });
      expect(g.latestExecution?.changes.map((c) => c.path)).toEqual(['gemini.txt']);
      const { events } = await api<{ events: ExecutionEvent[] }>(
        'GET',
        `/api/tasks/${g.id}/events`,
      );
      expect(events.map((e) => e.event)).toContainEqual({
        type: 'log',
        level: 'info',
        text: 'Agent: Gemini CLI · flash',
      });

      // The backend agent's own choice beats the workspace's.
      const agents = await api<Agent[]>('GET', '/api/agents');
      const backend = agents.find((a) => a.role === 'backend' && !a.custom)!;
      await api('PATCH', `/api/agents/${backend.id}`, { engine: 'codex', model: 'gpt-6.2-sol' });
      const c = await settled((await newTask()).id);
      expect(c.latestExecution).toMatchObject({ engine: 'codex', model: 'gpt-6.2-sol' });
      expect(c.latestExecution?.summary).toContain('sandbox=workspace-write model=gpt-6.2-sol');
      expect(c.latestExecution?.changes.map((x) => x.path)).toEqual(['codex.txt']);

      // And the task's own choice beats both; it can be changed for the next run.
      const t = await newTask({ ai: { engine: 'claude', model: 'haiku' } });
      expect(t.ai).toEqual({ engine: 'claude', model: 'haiku' });
      const done = await settled(t.id);
      expect(done.latestExecution).toMatchObject({ engine: 'claude', model: 'haiku' });
      const changed = await api<Task>('PUT', `/api/tasks/${t.id}/ai`, {
        ai: { engine: 'gemini', model: null },
      });
      expect(changed.ai).toEqual({ engine: 'gemini', model: null });
      const bad = await app.inject({
        method: 'PUT',
        url: `/api/tasks/${t.id}/ai`,
        headers: { cookie },
        payload: { ai: { engine: null, model: 'opus' } },
      });
      expect(bad.statusCode).toBe(400);
    });

    it('answers a chat with the AI picked for it, and remembers the pick', async () => {
      const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
      expect(conv.ai).toEqual({ engine: null, model: null });
      const sent = await api<ConversationDetail>('POST', `/api/conversations/${conv.id}/messages`, {
        content: 'What is in this repo?',
        ai: { engine: 'codex', model: 'gpt-6-luna' },
      });
      expect(sent.conversation.ai).toEqual({ engine: 'codex', model: 'gpt-6-luna' });
      const answered = await waitFor(
        () => api<ConversationDetail>('GET', `/api/conversations/${conv.id}`),
        (d) => d.messages.at(-1)?.status === 'done',
      );
      const reply = answered.messages.at(-1)!;
      // Answers can only read: Codex's read-only sandbox.
      expect(reply.content).toContain('sandbox=read-only ask=never model=gpt-6-luna');
      expect(reply.run).toMatchObject({ engine: 'codex', model: 'gpt-6-luna' });

      // The next question uses the same AI without saying so again.
      await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'And now?' });
      const second = await waitFor(
        () => api<ConversationDetail>('GET', `/api/conversations/${conv.id}`),
        (d) => d.messages.length === 4 && d.messages.at(-1)?.status === 'done',
      );
      expect(second.messages.at(-1)!.run).toMatchObject({ engine: 'codex' });

      // Gemini's answers stream and can't change anything either.
      await api('PATCH', `/api/conversations/${conv.id}`, {
        ai: { engine: 'gemini', model: null },
      });
      await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'Once more' });
      const third = await waitFor(
        () => api<ConversationDetail>('GET', `/api/conversations/${conv.id}`),
        (d) => d.messages.length === 6 && d.messages.at(-1)?.status === 'done',
      );
      expect(third.messages.at(-1)!.content).toContain(
        'approval=default model=default trusted=no hooks=off excluded=shell',
      );
    });

    it('pauses only the AI that hit its usage limit; others keep working', async () => {
      process.env.FAKE_FAIL_REASON = "You've hit your usage limit. Try again at 3:52 PM.";
      const first = await newTask({ ai: { engine: 'codex', model: null } });
      // It carries on by itself (D108): the next attempt waits for Codex to be free again.
      const limited = await waitFor(
        () => api<Task>('GET', `/api/tasks/${first.id}`),
        (t) => t.latestExecution?.attempt === 2 && !!t.latestExecution.waitReason,
      );
      expect(limited.status).toBe('ready');
      expect(limited.latestExecution?.feedback).toContain('Codex hit its usage limit');
      expect(limited.latestExecution?.waitReason).toContain('Codex usage limit');
      delete process.env.FAKE_FAIL_REASON;

      const [machine] = await api<Worker[]>('GET', '/api/workers');
      expect(machine!.engines.find((e) => e.id === 'codex')?.pausedUntil).not.toBeNull();
      expect(machine!.engines.find((e) => e.id === 'claude')?.pausedUntil).toBeNull();
      // Not paused as a whole: it still has other AIs.
      expect(machine!.pausedUntil).toBeNull();

      const other = await settled((await newTask()).id);
      expect(other.status).toBe('review');
      expect(other.latestExecution?.engine).toBe('claude');

      // Work that must use Codex waits for it.
      const waiting = await newTask({ ai: { engine: 'codex', model: null } });
      const queued = await waitFor(
        () => api<Task>('GET', `/api/tasks/${waiting.id}`),
        (t) => !!t.latestExecution?.waitReason,
      );
      expect(queued.latestExecution?.waitReason).toContain('Codex usage limit');
    });
  });

  describe('with only Claude Code installed', () => {
    beforeEach(() => start(['claude']));

    it('waits for a machine that has the AI a task needs', async () => {
      const task = await newTask({ ai: { engine: 'gemini', model: 'pro' } });
      const queued = await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => !!t.latestExecution?.waitReason,
      );
      expect(queued.status).not.toBe('review');
      expect(queued.latestExecution?.waitReason).toBe('Waiting for a machine with Gemini CLI');
      // Members see the overview; only owners change it.
      const overview = await api<AiOverview>('GET', '/api/ai');
      expect(overview.engines.find((e) => e.id === 'gemini')).toMatchObject({
        online: 0,
        machines: 0,
      });
    });
  });

  describe('with Antigravity and Copilot installed (D196)', () => {
    beforeEach(() => start(['antigravity', 'copilot']));

    it('runs them only when picked: work changes files, chats do not', async () => {
      const overview = await api<AiOverview>('GET', '/api/ai');
      expect(overview.automatic).toBeNull();
      const task = await newTask();
      const queued = await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => !!t.latestExecution?.waitReason,
      );
      expect(queued.latestExecution?.waitReason).toContain(
        'Antigravity CLI or GitHub Copilot CLI is never picked automatically',
      );

      for (const engine of ['antigravity', 'copilot'] as const) {
        const done = await settled((await newTask({ ai: { engine, model: null } })).id);
        expect(done.status).toBe('review');
        expect(done.latestExecution?.engine).toBe(engine);
        expect(done.latestExecution?.changes.map((c) => c.path)).toEqual([`${engine}.txt`]);

        const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
        for (const count of [2, 4]) {
          await api('POST', `/api/conversations/${conv.id}/messages`, {
            content: 'What is here?',
            ai: { engine, model: null },
          });
          const detail = await waitFor(
            () => api<ConversationDetail>('GET', `/api/conversations/${conv.id}`),
            (d) => d.messages.length === count && d.messages.at(-1)?.status === 'done',
          );
          expect(detail.messages.at(-1)!.content).toContain(
            engine === 'copilot' ? 'deny=shell,write,memory' : 'commands=false',
          );
        }
      }
    });
  });

  describe('with Codex reporting its models (D197)', () => {
    beforeEach(() => start(['codex']));

    it('offers what it reported, and still runs a model typed in', async () => {
      const overview = await api<AiOverview>('GET', '/api/ai');
      expect(overview.engines.find((e) => e.id === 'codex')).toMatchObject({
        models: ['gpt-9-astra', 'o9-mini'],
        modelNames: { 'o9-mini': 'O9 Mini' },
      });
      const typed = { engine: 'codex', model: 'gpt-reserve' } as const;
      const task = await settled((await newTask({ ai: typed })).id);
      expect(task.status).toBe('review');
      expect(task.latestExecution).toMatchObject(typed);
    });
  });

  describe('with OpenCode installed (D195)', () => {
    beforeEach(() => start(['opencode']));

    it('is never picked automatically, and says so', async () => {
      const overview = await api<AiOverview>('GET', '/api/ai');
      expect(overview.automatic).toBeNull();
      expect(overview.engines.find((e) => e.id === 'opencode')).toMatchObject({
        online: 1,
        versions: ['2.6.7'],
        models: ['huggingface/zai-org/GLM-5.3', 'ollama/qwen3:8b'],
      });
      const task = await newTask();
      const queued = await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => !!t.latestExecution?.waitReason,
      );
      expect(queued.latestExecution?.waitReason).toContain('never picked automatically');
    });

    it('runs the model a task picked, and waits when no machine has it', async () => {
      const task = await settled(
        (await newTask({ ai: { engine: 'opencode', model: 'ollama/qwen3:8b' } })).id,
      );
      expect(task.status).toBe('review');
      expect(task.latestExecution).toMatchObject({ engine: 'opencode', model: 'ollama/qwen3:8b' });
      expect(task.latestExecution?.changes.map((c) => c.path)).toEqual(['opencode.txt']);

      const other = await newTask({ ai: { engine: 'opencode', model: 'openai/gpt-6-luna' } });
      const queued = await waitFor(
        () => api<Task>('GET', `/api/tasks/${other.id}`),
        (t) => !!t.latestExecution?.waitReason,
      );
      expect(queued.latestExecution?.waitReason).toContain('has the model openai/gpt-6-luna');
    });

    it('answers chats without changing anything, each time with the whole conversation', async () => {
      const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
      const ask = async (content: string, count: number) => {
        await api('POST', `/api/conversations/${conv.id}/messages`, {
          content,
          ai: { engine: 'opencode', model: null },
        });
        return waitFor(
          () => api<ConversationDetail>('GET', `/api/conversations/${conv.id}`),
          (d) => d.messages.length === count && d.messages.at(-1)?.status === 'done',
        );
      };
      for (const [question, count] of [
        ['What is here?', 2],
        ['And now?', 4],
      ] as const) {
        const detail = await ask(question, count);
        expect(detail.messages.at(-1)!.content).toContain('agent=worklyn model=default auto=false');
      }
    });

    it("keeps a teammate's own machine's models to that person", async () => {
      const other = 'someone-else';
      const now = new Date().toISOString();
      await handle.db
        .insertInto('users')
        .values({
          id: other,
          organization_id: (
            await handle.db.selectFrom('organizations').select('id').executeTakeFirstOrThrow()
          ).id,
          role: 'member',
          avatar_id: null,
          updated_at: now,
          email: 'other@example.test',
          name: 'Other',
          password_hash: 'x',
          created_at: now,
        })
        .execute();
      await handle.db.updateTable('workers').set({ owner_user_id: other }).execute();
      const overview = await api<AiOverview>('GET', '/api/ai');
      expect(overview.engines.find((e) => e.id === 'opencode')).toMatchObject({
        machines: 1,
        models: [],
      });
    });
  });
});
