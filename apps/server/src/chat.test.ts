import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type {
  CreatedInvite,
  LiveEvent,
  Attachment,
  Conversation,
  ConversationDetail,
  ExecutionEvent,
  Goal,
  Task,
} from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { extractProposal } from './services/chat.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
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

const PROPOSAL_ANSWER = [
  'Here is how.',
  '',
  '```worklyn-proposal',
  '{"kind":"tasks","tasks":[{"role":"backend","title":"Add export","description":"CSV export"}]}',
  '```',
].join('\n');

describe('chat (D69)', () => {
  it('splits an answer into text and a proposal block', () => {
    const text = [
      'Add a CSV export.',
      '',
      '```worklyn-proposal',
      '{"kind":"goal","title":"CSV export","prompt":"Export rewards as CSV"}',
      '```',
    ].join('\n');
    expect(extractProposal(text)).toEqual({
      content: 'Add a CSV export.',
      proposal: { kind: 'goal', title: 'CSV export', prompt: 'Export rewards as CSV', brief: '' },
    });
    // Invalid proposals stay as text.
    const bad = ['Hm', '```worklyn-proposal', '{"kind":"nope"}', '```'].join('\n');
    expect(extractProposal(bad)).toEqual({ content: bad, proposal: null });
  });
});

describe('automation drafts (D110)', () => {
  it('reads an automation draft from an answer, with defaults filled in', () => {
    const text = [
      'A nightly test run that fixes failures.',
      '',
      '```worklyn-proposal',
      JSON.stringify({
        kind: 'automation',
        automation: {
          name: 'Nightly tests',
          schedule: { frequency: 'daily', time: '02:00' },
          check: { command: 'pnpm test' },
          action: { kind: 'task', role: 'backend', title: 'Fix tests', prompt: 'Fix them' },
          notify: 'problems',
        },
      }),
      '```',
    ].join('\n');
    expect(extractProposal(text)).toEqual({
      content: 'A nightly test run that fixes failures.',
      proposal: {
        kind: 'automation',
        automation: {
          name: 'Nightly tests',
          schedule: { frequency: 'daily', time: '02:00', weekday: 1 },
          check: { command: 'pnpm test', timeoutMinutes: 15 },
          action: {
            kind: 'task',
            role: 'backend',
            agentId: null,
            title: 'Fix tests',
            prompt: 'Fix them',
            saveTo: null,
            postTo: null,
          },
          notify: 'problems',
          event: null,
          flow: null,
        },
      },
    });
  });

  it('reads a drafted flow, leaving the service for the form (D118)', () => {
    const draft = (flow: unknown) =>
      extractProposal(
        [
          'Drafted.',
          '```worklyn-proposal',
          JSON.stringify({
            kind: 'automation',
            automation: {
              name: 'Issue to PR',
              schedule: null,
              check: null,
              action: { kind: 'none' },
              notify: 'always',
              event: { kind: 'service_item', serviceId: '', tool: '', args: {} },
              flow,
            },
          }),
          '```',
        ].join('\n'),
      ).proposal;
    const ok = draft([
      {
        id: 's1',
        kind: 'agent',
        mode: 'job',
        role: 'backend',
        prompt: 'Build {{trigger.item.key}}',
      },
      { id: 's2', kind: 'review', criteria: 'It works' },
      { id: 's3', kind: 'ship' },
    ]);
    expect(ok).toMatchObject({
      kind: 'automation',
      automation: {
        event: { kind: 'service_item', serviceId: '' },
        flow: [{ id: 's1' }, { id: 's2', maxRounds: 2 }, { id: 's3', how: 'pull_request' }],
      },
    });
    // A flow that does not hold together is left out; the rest of the draft stays.
    const broken = draft([{ id: 's1', kind: 'ship', target: 's9' }]);
    expect(broken).toMatchObject({
      kind: 'automation',
      automation: { name: 'Issue to PR', flow: null },
    });
  });
});

describe('chat with agents on workers (D69)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const conversation = (id: string) => api<ConversationDetail>('GET', `/api/conversations/${id}`);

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
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
  });

  afterEach(async () => {
    delete process.env.FAKE_RESULT_TEXT;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('keeps "Changes from chat" per workspace: auto by default, owners change it (D169)', async () => {
    expect(await api('GET', '/api/settings/chat-changes')).toEqual({ chatChanges: 'auto' });
    await api('PUT', '/api/settings/chat-changes', { chatChanges: 'suggest' });
    expect(await api('GET', '/api/settings/chat-changes')).toEqual({ chatChanges: 'suggest' });
    await api('PUT', '/api/settings/chat-changes', { chatChanges: 'auto' });
  });

  it('starts a goal with the plan and decisions agreed in chat, without a Manager run (D183)', async () => {
    const plan = {
      summary: 'Settings screen on the new API',
      tasks: [
        {
          key: 'api-1',
          title: 'Settings API',
          role: 'backend',
          description: 'GET and PUT /api/settings',
          acceptanceCriteria: ['Saves the theme'],
          dependsOn: [],
        },
        {
          key: 'ui-1',
          title: 'Settings screen',
          role: 'frontend',
          description: 'A form on /settings using the API',
          acceptanceCriteria: ['Shows the saved theme'],
          dependsOn: ['api-1'],
        },
      ],
    };
    process.env.FAKE_RESULT_TEXT = [
      'Agreed.',
      '```worklyn-proposal',
      JSON.stringify({
        kind: 'goal',
        title: 'Settings screen',
        prompt: 'A settings screen on the settings API',
        brief: '## Decisions\n- PUT /api/settings takes { theme }',
        plan,
      }),
      '```',
    ].join('\n');
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'Build it' });
    const done = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    const answer = done.messages[1]!;
    expect(answer.proposal).toMatchObject({
      kind: 'goal',
      plan: { tasks: [{ key: 'api-1' }, {}] },
    });

    const accepted = await api<ConversationDetail>(
      'POST',
      `/api/conversations/${conv.id}/messages/${answer.id}/accept`,
      { proposal: answer.proposal },
    );
    const goalId = accepted.messages[1]!.proposalResult!.goalId!;
    const goal = await api<Goal>('GET', `/api/goals/${goalId}`);
    // Running at once: no planning task, the agreed plan approved, merging by itself.
    expect(goal).toMatchObject({
      status: 'running',
      planTaskId: null,
      autoMerge: true,
      brief: '## Decisions\n- PUT /api/settings takes { theme }',
      plan: { status: 'approved' },
    });
    expect(goal.tasks.map((t) => [t.key, t.status])).toEqual(
      expect.arrayContaining([
        ['api-1', expect.stringMatching(/ready|running|review|merged/)],
        ['ui-1', 'pending'],
      ]),
    );

    // Asked to, the Manager plans it instead, with the decisions in its prompt.
    process.env.FAKE_RESULT_TEXT = [
      'Again.',
      '```worklyn-proposal',
      JSON.stringify({ kind: 'goal', title: 'Again', prompt: 'p', brief: 'Use { theme }', plan }),
      '```',
    ].join('\n');
    const conv2 = await api<Conversation>('POST', '/api/conversations', { projectId });
    await api('POST', `/api/conversations/${conv2.id}/messages`, { content: 'Once more' });
    const second = await waitFor(
      () => conversation(conv2.id),
      (c) => c.messages[1]?.status === 'done',
    );
    const res = await api<ConversationDetail>(
      'POST',
      `/api/conversations/${conv2.id}/messages/${second.messages[1]!.id}/accept`,
      { proposal: second.messages[1]!.proposal, managerPlans: true },
    );
    const planned = await api<Goal>('GET', `/api/goals/${res.messages[1]!.proposalResult!.goalId}`);
    expect(planned.planTaskId).toBeTruthy();
    const planTask = await api<Task>('GET', `/api/tasks/${planned.planTaskId}`);
    expect(planTask.description).toContain('## Decisions already made');
    expect(planTask.description).toContain('Use { theme }');
  });

  it('answers on a worker, offers a proposal, and turns it into tasks', async () => {
    process.env.FAKE_RESULT_TEXT = PROPOSAL_ANSWER;
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    const sent = await api<ConversationDetail>('POST', `/api/conversations/${conv.id}/messages`, {
      content: 'How do I add a CSV export?',
    });
    expect(sent.messages.map((m) => [m.role, m.status])).toEqual([
      ['user', 'done'],
      ['assistant', 'pending'],
    ]);
    expect(sent.conversation.title).toBe('How do I add a CSV export?');

    const done = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    const answer = done.messages[1]!;
    expect(answer.content).toBe('Here is how.');
    expect(answer.proposal).toMatchObject({ kind: 'tasks' });
    expect(answer.run?.workerName).toBe('This machine');

    // Chat replies are not tasks people manage.
    const before = await api<Task[]>('GET', '/api/tasks');
    expect(before.some((t) => t.kind === 'chat')).toBe(false);

    // "Not now" folds it away and creates nothing; "Show it" brings it back (D166).
    const aside = `/api/conversations/${conv.id}/messages/${answer.id}/aside`;
    const folded = await api<ConversationDetail>('POST', aside, { aside: true });
    expect(folded.messages[1]!.proposalResult).toMatchObject({ dismissed: true, taskIds: [] });
    expect((await api<Task[]>('GET', '/api/tasks')).length).toBe(before.length);
    const back = await api<ConversationDetail>('POST', aside, { aside: false });
    expect(back.messages[1]!.proposalResult).toBeNull();
    // Set aside again, it can still be created later.
    await api('POST', aside, { aside: true });

    // The task can be done by one of the team's own agents (D169), by its key.
    const own = await api<{ id: string; slug: string | null }>('POST', '/api/agents', {
      role: 'qa',
      name: 'Flow Assistant',
      instructions: 'Post in Flow exactly what the task says.',
    });
    const proposal = answer.proposal as { kind: 'tasks'; tasks: Record<string, unknown>[] };
    const accepted = await api<ConversationDetail>(
      'POST',
      `/api/conversations/${conv.id}/messages/${answer.id}/accept`,
      { proposal: { ...proposal, tasks: proposal.tasks.map((t) => ({ ...t, agent: own.slug })) } },
    );
    expect(accepted.messages[1]!.proposalResult?.taskIds).toHaveLength(1);
    const tasks = await api<Task[]>('GET', '/api/tasks');
    const made = tasks.find((t) => t.title === 'Add export')!;
    expect(made).toMatchObject({ agentId: own.id, role: 'qa' });
    // Once used, it can't be set aside.
    const late = await app.inject({
      method: 'POST',
      url: aside,
      headers: { cookie },
      payload: { aside: true },
    });
    expect(late.statusCode).toBe(409);
  });

  it('asks a question with options to click, and carries on from the answer (D174)', async () => {
    process.env.FAKE_RESULT_TEXT = [
      'Two ways to do it.',
      '',
      '```worklyn-proposal',
      JSON.stringify({
        kind: 'choices',
        question: 'Which way should the export work?',
        options: [
          { label: 'Build it in the browser', description: 'Simpler' },
          { label: 'Stream from the server', description: 'Big reports', recommended: true },
        ],
      }),
      '```',
    ].join('\n');
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'Add CSV export?' });
    const asked = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    const q = asked.messages[1]!;
    expect(q.content).toBe('Two ways to do it.');
    expect(q.proposal).toMatchObject({
      kind: 'choices',
      question: 'Which way should the export work?',
    });
    // A question is answered, never "created".
    const create = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages/${q.id}/accept`,
      headers: { cookie },
      payload: { proposal: q.proposal },
    });
    expect(create.statusCode).toBe(400);

    delete process.env.FAKE_RESULT_TEXT;
    const choose = `/api/conversations/${conv.id}/messages/${q.id}/choose`;
    const answered = await api<ConversationDetail>('POST', choose, {
      choice: 'Stream from the server',
    });
    // The pick is kept on the question, and sent as the person's next message.
    expect(answered.messages[1]!.proposalResult?.choice).toBe('Stream from the server');
    expect(answered.messages[2]).toMatchObject({ role: 'user', content: 'Stream from the server' });
    await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[3]?.status === 'done',
    );
    // Only once.
    const twice = await app.inject({
      method: 'POST',
      url: choose,
      headers: { cookie },
      payload: { choice: 'Build it in the browser' },
    });
    expect(twice.statusCode).toBe(409);
  });

  it('continues the earlier AI session for a follow-up, sending only the new message (D137)', async () => {
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'What does it do?' });
    await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'And the tests?' });
    const done = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[3]?.status === 'done',
    );
    // Same machine, same agent, same AI: the session from the first answer went on.
    const follow = done.messages[3]!.content;
    expect(follow).toContain('Continued sess-1');
    expect(follow).toContain('Sent: ## New message from');
    expect(follow).not.toContain('Conversation so far');
    expect(follow).not.toContain('[with attached files]');

    // An image sent in a follow-up reaches the AI too, not only the first message's.
    const image = await api<Attachment>('POST', '/api/attachments', {
      name: 'screen.png',
      mime: 'image/png',
      data: Buffer.from('fake png').toString('base64'),
    });
    await api('POST', `/api/conversations/${conv.id}/messages`, {
      content: 'What is wrong on this screen?',
      attachmentIds: [image.id],
    });
    const withImage = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[5]?.status === 'done',
    );
    expect(withImage.messages[5]!.content).toContain('Continued sess-1');
    expect(withImage.messages[5]!.content).toContain('[with attached files]');
  });

  it('streams the answer while it is written, only to the person who asked (D95)', async () => {
    const address = app.server.address();
    const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    /** Reads the live event stream a browser would get. */
    const listen = (as: string) => {
      const controller = new AbortController();
      const events: LiveEvent[] = [];
      void (async () => {
        const res = await fetch(`${base}/api/events`, {
          headers: { cookie: as },
          signal: controller.signal,
        });
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buffer += decoder.decode(value, { stream: true });
          let end;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const data = buffer
              .slice(0, end)
              .split('\n')
              .find((l) => l.startsWith('data: '));
            buffer = buffer.slice(end + 2);
            if (data) events.push(JSON.parse(data.slice(6)) as LiveEvent);
          }
        }
      })().catch(() => undefined);
      return { events, stop: () => controller.abort() };
    };

    const invite = await api<CreatedInvite>('POST', '/api/team/invites', { role: 'member' });
    const teammate = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    const mine = listen(cookie);
    const theirs = listen(teammate);
    await new Promise((r) => setTimeout(r, 200));

    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    await api('POST', `/api/conversations/${conv.id}/messages`, { content: 'What does it do?' });
    await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    mine.stop();
    theirs.stop();

    const live = mine.events.flatMap((e) => (e.type === 'execution.partial' ? [e.text] : []));
    // It arrived a piece at a time, ending with the whole answer, and only the answer.
    expect(live.length).toBeGreaterThan(1);
    expect(live.at(-1)).toBe('The answer streams live.');
    expect(live.every((t) => 'The answer streams live.'.startsWith(t))).toBe(true);
    expect(live.join(' ')).not.toContain('SUBAGENT');
    // A teammate's browser gets nothing from someone else's private chat.
    expect(
      theirs.events.some((e) => e.type === 'execution.partial' || e.type === 'execution.event'),
    ).toBe(false);
  });

  it('reports work started here back in the chat, and the next answer knows it (D205)', async () => {
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    const say = `/api/conversations/${conv.id}/messages`;
    await api('POST', say, { content: 'What does it do?' });
    await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    process.env.FAKE_RESULT_TEXT = 'Added the export. Tests pass. Open: no limit on rows.';
    await api('POST', say, { content: 'Add a CSV export', mode: 'change', role: 'backend' });
    const told = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages.some((m) => m.kind === 'task_result'),
    );
    const made = told.messages.find((m) => m.kind === 'task_created')!;
    const results = told.messages.filter((m) => m.kind === 'task_result');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ taskId: made.taskId, status: 'done', error: null });
    expect(results[0]!.content).toContain('**Add a CSV export** is ready for your review.');
    expect(results[0]!.content).toContain('Open: no limit on rows.');
    delete process.env.FAKE_RESULT_TEXT;

    // The continued AI session (D137) is told what happened since.
    await api('POST', say, { content: 'What is left?' });
    const next = await waitFor(
      () => conversation(conv.id),
      (c) => c.messages.at(-1)!.kind === 'text' && c.messages.at(-1)!.status === 'done',
    );
    expect(next.messages.at(-1)!.content).toContain('Continued sess-1');
    expect(next.messages.at(-1)!.content).toContain('Results since your last answer');
  });

  it('lets the Manager plan a change as a goal (the default), and renames chats', async () => {
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    const sent = await api<ConversationDetail>('POST', `/api/conversations/${conv.id}/messages`, {
      content: 'Add CSV export to the rewards list',
      mode: 'change',
    });
    const reply = sent.messages[1]!;
    expect(reply).toMatchObject({ kind: 'goal_created', status: 'done' });
    const goal = await api<{ id: string; title: string; status: string }>(
      'GET',
      `/api/goals/${reply.taskId}`,
    );
    expect(goal).toMatchObject({ title: 'Add CSV export to the rewards list' });
    expect(['planning', 'awaiting_approval']).toContain(goal.status);

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/conversations/${conv.id}`,
      headers: { cookie },
      payload: { title: 'CSV export' },
    });
    expect(renamed.json()).toMatchObject({ title: 'CSV export' });
  });

  it('turns "make changes" into a task, or into a new attempt in a task chat', async () => {
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    const made = await api<ConversationDetail>('POST', `/api/conversations/${conv.id}/messages`, {
      content: 'Add a health check endpoint',
      mode: 'change',
      role: 'backend',
    });
    expect(made.messages[1]).toMatchObject({ kind: 'task_created', status: 'done' });
    const task = await waitFor(
      () => api<Task>('GET', `/api/tasks/${made.messages[1]!.taskId}`),
      (t) => t.status === 'review',
    );

    const taskChat = await api<Conversation>('POST', '/api/conversations', {
      projectId,
      taskId: task.id,
    });
    // One conversation per task.
    const again = await api<Conversation>('POST', '/api/conversations', {
      projectId,
      taskId: task.id,
    });
    expect(again.id).toBe(taskChat.id);
    const rework = await api<ConversationDetail>(
      'POST',
      `/api/conversations/${taskChat.id}/messages`,
      { content: 'Return JSON instead of text', mode: 'change' },
    );
    expect(rework.messages[1]).toMatchObject({
      kind: 'rework',
      content: 'Sent to the agent as attempt 2.',
    });
    const second = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.latestExecution?.attempt === 2,
    );
    expect(second.latestExecution?.feedback).toBe('Return JSON instead of text');
  });

  it('hands attached files to the agent, and serves them back to the team', async () => {
    const file = await api<Attachment>('POST', '/api/attachments', {
      name: 'error log.txt',
      mime: 'text/plain',
      data: Buffer.from('NullPointerException at Main.java:42').toString('base64'),
    });
    expect(file).toMatchObject({ name: 'error log.txt', size: 36 });
    const back = await app.inject({
      method: 'GET',
      url: `/api/attachments/${file.id}`,
      headers: { cookie },
    });
    expect(back.body).toBe('NullPointerException at Main.java:42');
    expect(back.headers['content-type']).toBe('application/octet-stream');

    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    // A message can be only an attachment.
    const sent = await api<ConversationDetail>('POST', `/api/conversations/${conv.id}/messages`, {
      attachmentIds: [file.id],
    });
    expect(sent.messages[0]!.attachments).toEqual([file]);
    expect(sent.conversation.title).toBe('error log.txt');
    await waitFor(
      () => conversation(conv.id),
      (c) => c.messages[1]?.status === 'done',
    );
    const taskId = (await conversation(conv.id)).messages[1]!.taskId!;
    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${taskId}/events`,
    );
    expect(events.map((e) => e.event)).toContainEqual({
      type: 'message',
      text: 'Attached: NullPointerException at Main.java:42',
    });

    // Unknown attachments are refused; empty messages too.
    const bad = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages`,
      headers: { cookie },
      payload: { content: 'x', attachmentIds: ['nope'] },
    });
    expect(bad.statusCode).toBe(404);
    const empty = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages`,
      headers: { cookie },
      payload: { content: '' },
    });
    expect(empty.statusCode).toBe(400);
  });

  it("answers questions in a task's chat from the task's branch", async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    process.env.FAKE_RESULT_TEXT = 'It writes hello.txt.';
    const chat = await api<Conversation>('POST', '/api/conversations', {
      projectId,
      taskId: task.id,
    });
    await api('POST', `/api/conversations/${chat.id}/messages`, {
      content: 'What did you change?',
    });
    const answered = await waitFor(
      () => conversation(chat.id),
      (c) => c.messages[1]?.status !== 'pending',
    );
    expect(answered.messages[1]).toMatchObject({ status: 'done', content: 'It writes hello.txt.' });
  });
});
