import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import { postGoalResult, postTaskResult, resultsBetween } from './services/chat-results.js';

describe('results in the chat that started the work (D205)', () => {
  let handle: DbHandle;
  const now = '2026-01-01T00:00:00.000Z';
  const insert = (table: string, values: Record<string, unknown>) =>
    handle.db
      .insertInto(table as never)
      .values(values as never)
      .execute();

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    const at = { created_at: now, updated_at: now };
    await insert('organizations', { id: 'org', name: 'Acme', created_at: now });
    await insert('projects', {
      id: 'p',
      organization_id: 'org',
      name: 'Demo',
      description: '',
      repo_url: 'https://x/y.git',
      default_branch: 'main',
      push_policy: 'ask',
      ...at,
    });
    await insert('conversations', {
      id: 'chat',
      organization_id: 'org',
      project_id: 'p',
      title: 'Chat',
      ...at,
    });
    await insert('goals', {
      id: 'g1',
      organization_id: 'org',
      project_id: 'p',
      title: 'Settings',
      branch: 'goal/settings',
      prompt: '',
      status: 'running',
      ...at,
    });
    // The goal was started from the chat's suggestion.
    await insert('messages', {
      id: 'm1',
      conversation_id: 'chat',
      role: 'assistant',
      kind: 'text',
      content: 'Plan',
      status: 'done',
      proposal_result: JSON.stringify({ goalId: 'g1', taskIds: [] }),
      created_at: now,
    });
  });
  afterEach(() => handle.destroy());

  const task = async (
    id: string,
    status: string,
    run: { summary?: string; exit_reason?: string },
    goal: string | null = 'g1',
  ) => {
    await insert('tasks', {
      id,
      organization_id: 'org',
      project_id: 'p',
      goal_id: goal,
      role: 'backend',
      title: id,
      description: '',
      status,
      branch: id,
      kind: 'work',
      created_at: now,
      updated_at: now,
    });
    await insert('executions', {
      id: `e-${id}`,
      organization_id: 'org',
      task_id: id,
      attempt: 1,
      status: run.exit_reason ? 'failed' : 'succeeded',
      changes: '[]',
      agent_state: 'done',
      created_at: now,
      ...run,
    });
  };
  const posted = () =>
    handle.db
      .selectFrom('messages')
      .select(['kind', 'task_id', 'content', 'error', 'status'])
      .where('kind', 'in', ['task_result', 'goal_result'])
      .execute();

  it('a goal reports once with what each task did, not every finished task', async () => {
    await task('API', 'review', { summary: 'Added the API.\nREMEMBER: [fact] x' });
    await task('Screen', 'merged', { summary: 'Added the screen.' });
    expect(await postTaskResult(handle.db, 'API')).toBeNull();
    expect(await postGoalResult(handle.db, 'g1')).toBe('chat');
    const [result, ...more] = await posted();
    expect(more).toEqual([]);
    expect(result).toMatchObject({ kind: 'goal_result', task_id: 'g1', error: null });
    expect(result!.content).toContain('**API**\n\nAdded the API.');
    expect(result!.content).toContain('**Screen**\n\nAdded the screen.');
    expect(result!.content).not.toContain('REMEMBER');
  });

  it("tells about a goal's failed task, and keeps it for the next answer", async () => {
    await task('API', 'failed', { exit_reason: 'Tests do not pass' });
    expect(await postTaskResult(handle.db, 'API')).toBe('chat');
    expect((await posted())[0]).toMatchObject({
      kind: 'task_result',
      status: 'done',
      error: 'Tests do not pass',
    });
    expect(await resultsBetween(handle.db, 'chat', now, '2999')).toContain('**API** failed.');
    expect(await resultsBetween(handle.db, 'chat', '2999', '3000')).toBe('');
  });

  it('says nothing for work that no chat started', async () => {
    await task('Alone', 'review', { summary: 'Done' }, null);
    expect(await postTaskResult(handle.db, 'Alone')).toBeNull();
    expect(await posted()).toEqual([]);
  });
});
