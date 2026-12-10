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
  Conversation,
  ConversationDetail,
  CreatedInvite,
  ExecutionEvent,
} from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { agentDesignerInstructions, chatInstructions, extractProposal } from './services/chat.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

const draftAnswer = (name: string, tools: unknown[]) =>
  [
    `I drafted ${name}.`,
    '',
    '```worklyn-proposal',
    JSON.stringify({
      kind: 'agent',
      agent: {
        name,
        role: 'qa',
        description: 'Finds security issues in pull requests.',
        instructions: 'You are a security reviewer. Read the change, list risks, suggest fixes.',
        allowedTools: tools,
        thinking: 'deep',
        color: '#f87171',
      },
    }),
    '```',
  ].join('\n');

describe('agent drafts in answers (D100)', () => {
  it('keeps a usable draft when a tool or field is off, and refuses one without instructions', () => {
    const { content, proposal } = extractProposal(
      draftAnswer('Security Reviewer', ['Read', 'Grep', 'rm -rf /', 42, 'Bash(npm test:*)']),
    );
    expect(content).toBe('I drafted Security Reviewer.');
    expect(proposal).toMatchObject({
      kind: 'agent',
      agent: {
        name: 'Security Reviewer',
        role: 'qa',
        allowedTools: ['Read', 'Grep', 'Bash(npm test:*)'],
        thinking: 'deep',
      },
    });
    const odd = extractProposal(
      '```worklyn-proposal\n{"kind":"agent","agent":{"name":"X","role":"boss","instructions":"Do it","color":"red"}}\n```',
    ).proposal;
    expect(odd).toMatchObject({
      agent: { role: 'backend', allowedTools: ['Read', 'Glob', 'Grep'] },
    });
    expect(odd?.kind === 'agent' && odd.agent.color).toBeUndefined();
    expect(
      extractProposal('```worklyn-proposal\n{"kind":"agent","agent":{"name":"X"}}\n```').proposal,
    ).toBeNull();
  });

  it('asks for least privilege, and offers agents only in project chats', () => {
    const designer = agentDesignerInstructions('Demo');
    expect(designer).toContain('least privilege');
    expect(designer).toContain('never plain Bash');
    expect(designer).toContain('read-only');
    expect(chatInstructions('Demo', null)).toContain('"kind":"agent"');
    expect(chatInstructions('Demo', { title: 'Fix login' })).not.toContain('"kind":"agent"');
  });
});

describe('designing an agent with the AI (D100)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const call = (method: 'GET' | 'POST', url: string, payload?: object, as = cookie) =>
    app.inject({ method, url, headers: { cookie: as }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await call(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const settledReply = (id: string, count: number) =>
    waitFor(
      () => api<ConversationDetail>('GET', `/api/conversations/${id}`),
      (c) => c.messages.length === count && c.messages.at(-1)!.status !== 'pending',
    );

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({ db: handle.db, localWorker: worker });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', { name: 'Demo', repoUrl: createRepo() })
    ).id;
  });

  afterEach(async () => {
    delete process.env.FAKE_RESULT_TEXT;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('drafts, refines with the draft in view, and creates only after review', async () => {
    const conv = await api<Conversation>('POST', '/api/conversations', {
      projectId,
      purpose: 'agent',
    });
    expect(conv).toMatchObject({ purpose: 'agent', title: 'New agent' });
    // Designer chats are kept in your Recents, so a draft can be picked up later.
    expect(await api<Conversation[]>('GET', '/api/conversations')).toMatchObject([
      { id: conv.id, purpose: 'agent' },
    ]);

    process.env.FAKE_RESULT_TEXT = draftAnswer('Security Reviewer', ['Read', 'Grep']);
    await api('POST', `/api/conversations/${conv.id}/messages`, {
      content: 'An agent that reviews PRs for security',
      // A designer chat never turns into work, whatever the client asks.
      mode: 'change',
    });
    let detail = await settledReply(conv.id, 2);
    const first = detail.messages[1]!;
    expect(first.kind).toBe('text');
    expect(first.proposal).toMatchObject({ kind: 'agent', agent: { name: 'Security Reviewer' } });
    expect(await events(first.taskId!)).toContain('Designer: maxTurns=12 currentDraft=no');

    process.env.FAKE_RESULT_TEXT = draftAnswer('Strict Security Reviewer', ['Read']);
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'Make it stricter' });
    detail = await settledReply(conv.id, 4);
    const second = detail.messages[3]!;
    expect(await events(second.taskId!)).toContain('Designer: maxTurns=12 currentDraft=yes');

    // The draft is not created by accepting it in chat: it goes through the agent form.
    const accept = await call(
      'POST',
      `/api/conversations/${conv.id}/messages/${second.id}/accept`,
      {
        proposal: second.proposal,
      },
    );
    expect(accept.statusCode).toBe(400);

    const agent = await api<Agent>('POST', '/api/agents', {
      name: 'Strict Security Reviewer',
      role: 'qa',
      instructions: 'You are a strict security reviewer.',
      allowedTools: ['Read'],
      fromMessageId: second.id,
    });
    detail = await api<ConversationDetail>('GET', `/api/conversations/${conv.id}`);
    expect(detail.messages[3]!.proposalResult).toMatchObject({ agentId: agent.id });

    // A draft is used once, and only one with an agent draft counts.
    const again = await call('POST', '/api/agents', {
      name: 'Copy',
      role: 'qa',
      instructions: 'x',
      fromMessageId: second.id,
    });
    expect(again.statusCode).toBe(409);
    const notADraft = await call('POST', '/api/agents', {
      name: 'Copy',
      role: 'qa',
      instructions: 'x',
      fromMessageId: detail.messages[0]!.id,
    });
    expect(notADraft.statusCode).toBe(400);
    expect((await api<Agent[]>('GET', '/api/agents')).filter((a) => a.custom)).toHaveLength(1);
  });

  it("is for owners, and a teammate can't use someone else's draft", async () => {
    const conv = await api<Conversation>('POST', '/api/conversations', {
      projectId,
      purpose: 'agent',
    });
    process.env.FAKE_RESULT_TEXT = draftAnswer('Reviewer', ['Read']);
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'A reviewer' });
    const draft = (await settledReply(conv.id, 2)).messages[1]!;

    const invite = await api<CreatedInvite>('POST', '/api/team/invites', { role: 'member' });
    const member = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    const start = await call('POST', '/api/conversations', { projectId, purpose: 'agent' }, member);
    expect(start.statusCode).toBe(403);
    const peek = await call('GET', `/api/conversations/${conv.id}`, undefined, member);
    expect(peek.statusCode).toBe(404);
    const create = await call(
      'POST',
      '/api/agents',
      { name: 'R', role: 'qa', instructions: 'x', fromMessageId: draft.id },
      member,
    );
    expect(create.statusCode).toBe(403);
  });

  async function events(taskId: string): Promise<string[]> {
    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${taskId}/events`,
    );
    return events.flatMap((e) => ('text' in e.event ? [e.event.text] : []));
  }
});

function createRepo(): string {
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
