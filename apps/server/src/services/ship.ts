import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Goal, Task } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { audit, nowIso, type Scope } from './context.js';
import { gitAccessFor } from './connections.js';
import {
  newRequestLink,
  openRequestWithToken,
  parseRemote,
  sameHost,
  tokenPushConfig,
  type TokenProvider,
} from './git-hosts.js';
import type { GithubFetch } from './github.js';
import { getGoal, type GoalEffects } from './goals.js';
import { upstreamOf } from './local-repos.js';
import { pullRequestBody, type PullRequestOpener } from './pull-requests.js';
import type { SecretBox } from './secrets.js';
import { assertNotPlan, getTask } from './tasks.js';
import { harvestMemories } from './memory.js';

/*
 * Shipping work as a pull request (D64, D66, D77, D80, D113), for the review buttons and for
 * flows (D118): pushed and opened as the person it is for, with their own accounts.
 */

export interface ShipDeps {
  db: Kysely<Database>;
  bus: LiveBus;
  fx: GoalEffects;
  repos: ServerRepos;
  openPullRequest: PullRequestOpener;
  secrets: SecretBox;
  githubFetch?: GithubFetch;
  hub: Pick<WorkerHub, 'publishFrom' | 'ownWorkerOnline' | 'ownComputerCanPush'>;
  /** Automations waiting for a delivered goal (D115). */
  onGoalDelivered?: (goalId: string, how: string) => void;
}

/** `base`: the branch the work goes back into when it isn't the project's default (D226). */
export async function projectRef(
  db: Kysely<Database>,
  projectId: string,
  base: string | null = null,
) {
  const p = await db
    .selectFrom('projects')
    .select(['id', 'repo_url', 'default_branch', 'push_policy'])
    .where('id', '=', projectId)
    .executeTakeFirstOrThrow();
  return {
    id: p.id,
    repoUrl: p.repo_url,
    defaultBranch: base ?? p.default_branch,
    pushPolicy: p.push_policy,
  };
}

/**
 * Push a branch and open a pull/merge request into the default branch (D64, D66, D80), as
 * the person who asks:
 * - "my computer's git": their own worker pushes with that machine's git login;
 * - a token for the project's host (GitHub, GitLab, Gitea/Forgejo): pushed and opened here;
 * - nothing saved, but their own computer is signed in to that host (D113): it pushes;
 * - otherwise owners fall back to this machine's git and GitHub CLI logins.
 */
export async function pushAndOpenPr(
  deps: ShipDeps,
  scope: Scope,
  isOwner: boolean,
  project: Awaited<ReturnType<typeof projectRef>>,
  prInput: { base: string; head: string; title: string; body: string },
) {
  const { db, repos, secrets, hub, openPullRequest, githubFetch } = deps;
  // Local folder projects (D67): PRs go to the folder's own origin remote.
  const local = project.repoUrl.startsWith('file://');
  const upstream = await upstreamOf(project.repoUrl);
  const remote = parseRemote(upstream);
  const mine = await gitAccessFor(db, secrets, scope.actor.id);
  // The branch also lands in the local folder, so it shows up in the IDE.
  if (local) await repos.push(project, prInput.head);

  const tokenForHost =
    !!remote && !!mine?.token && !!mine.host && sameHost(mine.host, remote.origin);
  // Their own computer pushes: chosen, or (with nothing saved for this host) found signed in.
  const fromComputer =
    !!remote &&
    (mine?.provider === 'local' ||
      (!tokenForHost && hub.ownComputerCanPush(scope.actor.id!, remote.origin)));
  if (remote && fromComputer) {
    if (!hub.ownWorkerOnline(scope.actor.id!)) {
      throw new HttpError(
        409,
        'worker_offline',
        'Start Worklyn on your computer (worklyn worker) to push with your own git, or save a git account in Your accounts.',
      );
    }
    // Make sure the branch is in the mirror the worker fetches from.
    await repos.push(project, prInput.head).catch(() => undefined);
    const result = await hub.publishFrom(scope.actor.id!, {
      projectId: project.id,
      branch: prInput.head,
      upstreamUrl: upstream,
      remote,
      ...prInput,
    });
    if (!result?.ok) {
      throw new HttpError(
        502,
        'push_failed',
        `Your computer could not push: ${result?.error ?? 'no worker answered'}`,
      );
    }
    return {
      pushed: { ok: true, headSha: result.headSha, conflicts: [], error: null },
      pr: result.url
        ? { url: result.url, via: 'gh' as const }
        : {
            url: newRequestLink(null, remote, prInput.base, prInput.head),
            via: 'link' as const,
          },
    };
  }

  if (remote && tokenForHost && mine?.token) {
    const provider = mine.provider as TokenProvider;
    const pushed = await repos.pushAs(
      project,
      prInput.head,
      `${remote.origin}/${remote.path}.git`,
      tokenPushConfig(provider, remote.origin, mine.login ?? '', mine.token),
    );
    if (!pushed.ok) {
      throw new HttpError(
        502,
        'push_failed',
        `Could not push as ${mine.login ?? 'you'}: ${pushed.error ?? 'unknown error'}`,
      );
    }
    const pr = await openRequestWithToken(
      provider,
      mine.token,
      { remote, ...prInput },
      githubFetch,
    );
    return { pushed, pr };
  }

  // No account for this host: members connect one; owners use this machine's logins.
  if (remote && !isOwner) {
    throw new HttpError(
      409,
      'git_not_connected',
      mine
        ? `Your git account is for ${mine.host ?? 'another host'}, but this project is on ${remote.origin}. Sign in to ${remote.origin} on your computer, or save an account for it in Your accounts.`
        : `Open it as you: sign in to ${remote.origin} on your computer (with Worklyn running there), or save a git account in Your accounts.`,
    );
  }
  const pushed =
    local && upstream !== project.repoUrl
      ? await repos.pushAs(project, prInput.head, upstream, [])
      : await repos.push(project, prInput.head);
  if (!pushed.ok) {
    throw new HttpError(502, 'push_failed', pushed.error ?? 'Could not push the branch');
  }
  const pr = await openPullRequest({ repoUrl: upstream, ...prInput });
  // Not GitHub (or gh not signed in): a link to finish it on the host.
  if (!pr.url && remote) {
    return {
      pushed,
      pr: {
        url: newRequestLink(null, remote, prInput.base, prInput.head),
        via: 'link' as const,
      },
    };
  }
  return { pushed, pr };
}

/** Ship a completed goal as a pull request into the default branch (D64). */
export async function openGoalPullRequest(
  deps: ShipDeps,
  scope: Scope,
  isOwner: boolean,
  goalId: string,
): Promise<Goal> {
  const { db, fx, onGoalDelivered } = deps;
  const goal = await getGoal(scope, goalId);
  if (goal.status !== 'completed') {
    throw new HttpError(409, 'invalid_state', 'Merge every task into the goal branch first');
  }
  if (goal.pushPolicy === 'never') {
    throw new HttpError(
      403,
      'push_disabled',
      'This project never pushes. Set its push policy to "Ask" to open pull requests.',
    );
  }
  const project = await projectRef(db, goal.projectId, goal.baseBranch);
  const { pushed, pr } = await pushAndOpenPr(deps, scope, isOwner, project, {
    base: goal.defaultBranch,
    head: goal.branch,
    title: goal.title,
    body: pullRequestBody(goal),
  });
  const now = nowIso();
  await db
    .updateTable('goals')
    .set({
      status: 'shipped',
      shipped_at: now,
      ship_sha: pushed.headSha,
      pushed_at: now,
      pushed_ref: goal.branch,
      pr_url: pr.url,
      updated_at: now,
    })
    .where('id', '=', goal.id)
    .execute();
  await audit(
    scope,
    'goal.pull_request',
    { type: 'goal', id: goal.id },
    { branch: goal.branch, into: goal.defaultBranch, url: pr.url, via: pr.via },
  );
  fx.publish(scope.orgId, goal.id);
  onGoalDelivered?.(
    goal.id,
    pr.url ? `opened as a pull request: ${pr.url}` : 'pushed for a pull request',
  );
  return getGoal(scope, goal.id);
}

/** A task outside a goal, done and reviewed, as its own pull request (D77); it is accepted. */
export async function openTaskPullRequest(
  deps: ShipDeps,
  scope: Scope,
  isOwner: boolean,
  taskId: string,
): Promise<Task> {
  const { db, bus } = deps;
  const task = await getTask(scope, taskId);
  if (task.kind !== 'work') throw new HttpError(404, 'not_found', 'Task not found');
  if (task.goalId) {
    throw new HttpError(409, 'invalid_state', 'Tasks in a goal ship with their goal');
  }
  if (task.status !== 'review' && task.status !== 'accepted') {
    throw new HttpError(409, 'invalid_state', 'Open a pull request once the agent has finished');
  }
  assertNotPlan(task);
  // A job that only worked in other services (Jira, Flow, a reply) has no code to ship (D160).
  if (!task.latestExecution?.changes.length) {
    throw new HttpError(
      409,
      'nothing_to_ship',
      'This task changed no files, so there is nothing to open a pull request for',
    );
  }
  const project = await projectRef(db, task.projectId, task.baseBranch);
  if (project.pushPolicy === 'never') {
    throw new HttpError(
      403,
      'push_disabled',
      'This project never pushes. Set its push policy to "Ask" to open pull requests.',
    );
  }
  const { pr } = await pushAndOpenPr(deps, scope, isOwner, project, {
    base: project.defaultBranch,
    head: task.branch,
    title: task.title,
    body: [
      task.description.trim(),
      `---\nBuilt by a Worklyn agent on \`${task.branch}\` and reviewed in Worklyn.`,
    ].join('\n\n'),
  });
  // Opening the PR is the reviewer's go-ahead: the task is accepted here.
  await db
    .updateTable('tasks')
    .set({ pr_url: pr.url, status: 'accepted', updated_at: nowIso() })
    .where('id', '=', task.id)
    .execute();
  // Accepted by opening its pull request: it may suggest one memory note (D165).
  await harvestMemories(db, task.id).catch(() => 0);
  await audit(
    scope,
    'task.pull_request',
    { type: 'task', id: task.id },
    { branch: task.branch, into: project.defaultBranch, url: pr.url, via: pr.via },
  );
  bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
  return getTask(scope, task.id);
}
