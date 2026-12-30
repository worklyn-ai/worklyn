import type { Attempt } from '@worklyn/shared';
import { git } from '@worklyn/worker';
import { HttpError } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { getProject } from './projects.js';
import { getTask } from './tasks.js';

/**
 * Checkpoints (D156): every attempt's result is a commit on the task branch, so a task can go
 * back to an earlier attempt's result. Going back adds a commit whose files equal that
 * attempt's (history only moves forward), so machines holding the newer commits never take
 * them for unsaved work, and nothing is lost: a later attempt can be restored again.
 */
export async function listAttempts(scope: Scope, taskId: string): Promise<Attempt[]> {
  const task = await getTask(scope, taskId);
  const rows = await scope.db
    .selectFrom('executions')
    .select(['attempt', 'status', 'ended_at', 'summary', 'changes', 'head_sha', 'plan_only'])
    .where('task_id', '=', taskId)
    .where('organization_id', '=', scope.orgId)
    .orderBy('attempt', 'desc')
    .execute();
  const current = task.latestExecution?.headSha ?? null;
  return rows.map((r) => ({
    attempt: r.attempt,
    status: r.status,
    endedAt: r.ended_at,
    summary: r.summary ? r.summary.slice(0, 400) : null,
    files: (JSON.parse(r.changes) as unknown[]).length,
    planOnly: Number(r.plan_only) === 1,
    restorable: !!r.head_sha && Number(r.plan_only) !== 1,
    current: !!r.head_sha && r.head_sha === current,
  }));
}

export async function restoreAttempt(
  scope: Scope,
  repos: ServerRepos,
  taskId: string,
  attempt: number,
): Promise<void> {
  const task = await getTask(scope, taskId);
  if (task.kind !== 'work' || !['review', 'failed'].includes(task.status)) {
    throw new HttpError(
      409,
      'invalid_state',
      'Only a task waiting for review, or one that failed, can go back to an earlier attempt',
    );
  }
  const target = await scope.db
    .selectFrom('executions')
    .selectAll()
    .where('task_id', '=', taskId)
    .where('organization_id', '=', scope.orgId)
    .where('attempt', '=', attempt)
    .executeTakeFirst();
  if (!target?.head_sha || Number(target.plan_only) === 1) {
    throw new HttpError(400, 'not_restorable', 'That attempt has no code to go back to');
  }
  const project = await getProject(scope, task.projectId);
  const repo = repos.repoDir(project.id);
  const ref = `refs/heads/${task.branch}`;
  let head: string;
  try {
    head = (await git(repo, ['rev-parse', '--verify', ref])).trim();
    await git(repo, ['cat-file', '-e', `${target.head_sha}^{commit}`]);
  } catch {
    throw new HttpError(409, 'missing', "The task's code is no longer on the server");
  }
  const tree = (await git(repo, ['rev-parse', `${target.head_sha}^{tree}`])).trim();
  // Same files already (also after going back to it before).
  if ((await git(repo, ['rev-parse', `${head}^{tree}`])).trim() === tree) {
    throw new HttpError(409, 'already', "The task already holds that attempt's result");
  }
  const commit = (
    await git(repo, [
      '-c',
      'user.name=Worklyn',
      '-c',
      'user.email=worklyn@localhost',
      'commit-tree',
      tree,
      '-p',
      head,
      '-m',
      `Back to attempt ${attempt}'s result`,
    ])
  ).trim();
  // Only if nobody moved the branch meanwhile.
  await git(repo, ['update-ref', ref, commit, head]);

  const last = await scope.db
    .selectFrom('executions')
    .select((eb) => eb.fn.max('attempt').as('a'))
    .where('task_id', '=', taskId)
    .executeTakeFirst();
  const now = nowIso();
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('executions')
      .values({
        id: newId(),
        organization_id: scope.orgId,
        task_id: taskId,
        attempt: Number(last?.a ?? 0) + 1,
        status: 'succeeded',
        worker_id: null,
        lease_expires_at: null,
        started_at: now,
        ended_at: now,
        exit_reason: null,
        summary: `Went back to attempt ${attempt}'s result.\n\n${target.summary ?? ''}`.trim(),
        cost_usd: null,
        tokens_in: null,
        tokens_out: null,
        head_sha: commit,
        changes: target.changes,
        agent_state: 'waiting_review',
        created_at: now,
        feedback: null,
        sync_branch: null,
        wait_reason: null,
        pinned_user_id: null,
        engine: target.engine,
        model: target.model,
        plan_only: 0,
        tests: target.tests,
      })
      .execute();
    await trx
      .updateTable('tasks')
      .set({ status: 'review', updated_at: now })
      .where('id', '=', taskId)
      .execute();
  });
  await audit(scope, 'task.restored', { type: 'task', id: taskId }, { attempt });
}
