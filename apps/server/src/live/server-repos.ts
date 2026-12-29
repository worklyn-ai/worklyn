import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { BRANCH, type ShipCheck } from '@worklyn/shared';
import { join } from 'node:path';
import {
  ensureGoalBranch,
  git,
  healRepo,
  prepareRepo,
  previewMerge,
  runMerge,
  runPush,
  runShip,
  withRepoLock,
  type MergeOutcome,
} from '@worklyn/worker';
import {
  deliverToFolder,
  ensureFirstCommit,
  saveFolderChanges,
  workingFolderOf,
} from '../services/local-repos.js';

export interface ProjectRef {
  id: string;
  repoUrl: string;
  defaultBranch: string;
}

const short = (id: string) => id.replace(/-/g, '').slice(0, 12);

/**
 * The server-hosted git mirror (D47). One working clone per project, fetched from the real
 * remote. Workers clone from it and push task branches to it; merges, the final ship and
 * pushes to the real remote all happen here, independent of which worker ran a task.
 */
export class ServerRepos {
  readonly base: string;
  private readonly configured = new Set<string>();

  constructor(dataDir: string) {
    this.base = join(dataDir, 'mirror');
  }

  /** Directory served to workers for a project (non-bare; default branch checked out). */
  repoDir(projectId: string): string {
    return join(this.base, 'repos', short(projectId));
  }

  /** When each mirror last fetched from the real remote. */
  private readonly fetchedAt = new Map<string, number>();
  /** A refresh in progress, shared by everyone who asks meanwhile (D105). */
  private readonly refreshing = new Map<string, Promise<void>>();

  /**
   * Bring the mirror up to date with the real remote. With maxAgeMs, a mirror refreshed that
   * recently is used as is: a chat question doesn't wait on the network (D95).
   */
  prepare(project: ProjectRef, options: { maxAgeMs?: number } = {}): Promise<void> {
    const repo = this.repoDir(project.id);
    const last = this.fetchedAt.get(repo);
    if (options.maxAgeMs && last && Date.now() - last < options.maxAgeMs && existsSync(repo)) {
      return Promise.resolve();
    }
    // Tasks that start together wait for one fetch instead of queueing one each.
    const running = this.refreshing.get(repo);
    if (running) return running;
    const refresh = this.refresh(project, repo).finally(() => this.refreshing.delete(repo));
    this.refreshing.set(repo, refresh);
    return refresh;
  }

  /**
   * After a start: put right what a power cut damaged (D256), so also results that are only
   * looked at open again. Returns the projects that needed it.
   */
  async healAll(projects: { id: string; repoUrl: string }[]): Promise<string[]> {
    const healed: string[] = [];
    for (const p of projects) {
      const repo = this.repoDir(p.id);
      const bad = await withRepoLock(repo, () => healRepo(repo, p.repoUrl, git)).catch(() => []);
      if (bad.length) healed.push(p.id);
    }
    return healed;
  }

  private refresh(project: ProjectRef, repo: string): Promise<void> {
    return withRepoLock(repo, async () => {
      // A local folder (D182): a first commit if it has none, and the person's own edits
      // saved when Worklyn tracks the folder for them, so agents start from what is there.
      const folder = await workingFolderOf(project.repoUrl);
      if (folder) {
        await ensureFirstCommit(folder);
        await saveFolderChanges(folder, project.defaultBranch);
      }
      await prepareRepo(repo, project.repoUrl);
      if (!this.configured.has(repo)) {
        // Workers may only add or fast-forward branches. The checked-out default branch
        // cannot be pushed at all (git refuses pushes to it in a non-bare repository).
        const rules = {
          'receive.denynonfastforwards': 'true',
          'receive.denydeletes': 'true',
          'http.receivepack': 'true',
          // Check every pushed object (no malformed trees or paths like .git/), and cap a push
          // at 1 GB so one request can't fill the disk.
          'receive.fsckobjects': 'true',
          'receive.maxinputsize': String(1024 * 1024 * 1024),
        };
        const now = (await git(repo, ['config', '--local', '--list'])).split('\n');
        for (const [key, value] of Object.entries(rules)) {
          if (!now.includes(`${key}=${value}`)) await git(repo, ['config', key, value]);
        }
        this.configured.add(repo);
      }
      // Only when it is on another branch: switching writes HEAD, also to what it already is.
      const on = await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
      if (on.trim() !== project.defaultBranch) {
        await git(repo, ['checkout', '--quiet', project.defaultBranch]);
      }
      await git(repo, ['merge', '--ff-only', '--quiet', `origin/${project.defaultBranch}`]).catch(
        () => undefined,
      );
      this.fetchedAt.set(repo, Date.now());
    });
  }

  /**
   * The project's default branch head after a refresh (at most a minute old), for an
   * automation's "skip if nothing changed" (D110). Null when it can't be read.
   */
  async headOf(project: ProjectRef, maxAgeMs = 60_000): Promise<string | null> {
    try {
      await this.prepare(project, { maxAgeMs });
      const sha = await git(this.repoDir(project.id), [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${project.defaultBranch}`,
      ]);
      return sha.trim() || null;
    } catch {
      return null;
    }
  }

  /**
   * The commits between two points of the mirror's history, newest first, one line each
   * ("abc1234 Fix login"), at most 20: what an automation's "new commits" event reports (D115).
   */
  async commitsBetween(projectId: string, from: string, to: string): Promise<string[]> {
    const sha = /^[0-9a-f]{7,64}$/i;
    if (!sha.test(from) || !sha.test(to)) return [];
    const out = await git(this.repoDir(projectId), [
      'log',
      '--oneline',
      '--no-decorate',
      '-20',
      `${from}..${to}`,
      '--',
    ]);
    return out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.slice(0, 200));
  }

  /** Whether the mirror already has this branch (e.g. a goal branch made for earlier tasks). */
  async hasBranch(projectId: string, branch: string): Promise<boolean> {
    const repo = this.repoDir(projectId);
    if (!existsSync(repo)) return false;
    return git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(
      () => true,
      () => false,
    );
  }

  /** The real remote's branches, the newest work first; not the ones Worklyn makes. */
  async branches(projectId: string): Promise<string[]> {
    const out = await git(this.repoDir(projectId), [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)',
      'refs/remotes/origin/',
    ]);
    return out
      .split('\n')
      .map((l) => l.trim().slice('refs/remotes/origin/'.length))
      .filter((b) => b !== 'HEAD' && !b.startsWith('worklyn/') && BRANCH.test(b));
  }

  /**
   * Another branch than the default that work starts from (D226): on the mirror, where workers
   * read it, and as new as on the real remote. Commits merged here and not pushed yet stay.
   */
  async ensureBase(project: ProjectRef, base: string): Promise<void> {
    const repo = this.repoDir(project.id);
    const remote = `refs/remotes/origin/${base}`;
    await withRepoLock(repo, async () => {
      const has = (ref: string) =>
        git(repo, ['rev-parse', '--verify', '--quiet', ref]).then(
          () => true,
          () => false,
        );
      const [here, there] = [await has(`refs/heads/${base}`), await has(remote)];
      if (!there) {
        if (here) return;
        throw new Error(`the branch “${base}” it starts from is no longer in the project`);
      }
      if (!here) {
        await git(repo, ['branch', '--quiet', '--no-track', base, remote]);
        return;
      }
      const behind = await git(repo, [
        'merge-base',
        '--is-ancestor',
        `refs/heads/${base}`,
        remote,
      ]).then(
        () => true,
        () => false,
      );
      if (!behind) return;
      const on = await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
      if (on.trim() === base) await git(repo, ['merge', '--ff-only', '--quiet', remote]);
      else await git(repo, ['update-ref', `refs/heads/${base}`, remote]);
    });
  }

  /**
   * A new branch from `base` that has the work of `from` in it too (D228), whether that was merged
   * or not. Made in one step, so nobody starts on it half ready; one that is there stays as it is.
   */
  async startWith(project: ProjectRef, branch: string, base: string, from: string): Promise<void> {
    const repo = this.repoDir(project.id);
    await withRepoLock(repo, async () => {
      const shaOf = (ref: string) =>
        git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(
          (sha) => sha.trim(),
          () => null,
        );
      if (await shaOf(`refs/heads/${branch}`)) return;
      // Someone may have added to a pull request on the git host.
      const here = await shaOf(`refs/heads/${from}`);
      const there = await shaOf(`refs/remotes/origin/${from}`);
      const isIn = (a: string, b: string) =>
        git(repo, ['merge-base', '--is-ancestor', a, b]).then(
          () => true,
          () => false,
        );
      const work = here && there && (await isIn(here, there)) ? there : (here ?? there);
      const start = await shaOf(`refs/heads/${base}`);
      // Deleted or merged: what it starts from has it.
      if (!work || !start || (await isIn(work, start))) return;
      const dir = join(this.base, 'worktrees', `start-${randomUUID().slice(0, 8)}`);
      let head = work;
      try {
        // Not on a branch: a branch checked out here could not be pushed to by a worker.
        await git(repo, ['worktree', 'add', '--quiet', '--detach', dir, start]);
        await git(dir, [
          '-c',
          'user.name=Worklyn',
          '-c',
          'user.email=worklyn@worklyn.local',
          'merge',
          '--quiet',
          '--no-edit',
          '-m',
          `Start with ${from}`,
          work,
        ]);
        head = (await git(dir, ['rev-parse', 'HEAD'])).trim();
      } catch {
        // They don't fit together by themselves: it goes on from the earlier work as it is, and
        // what is new in the base comes in when it is merged, like for any branch.
      } finally {
        await git(repo, ['worktree', 'remove', '--force', dir]).catch(() => undefined);
      }
      await git(repo, ['branch', '--quiet', '--no-track', branch, head]);
    });
  }

  /** Create the goal integration branch on the mirror the first time it is needed. */
  async ensureGoalBranch(project: ProjectRef, goalBranch: string): Promise<void> {
    const repo = this.repoDir(project.id);
    // The mirror's local default branch is what workers see as origin/<default>.
    await withRepoLock(repo, () =>
      ensureGoalBranch(repo, goalBranch, project.defaultBranch).catch(async () => {
        await git(repo, ['branch', '--quiet', goalBranch, project.defaultBranch]);
      }),
    );
  }

  /** Files a task branch changes compared with the branch it merges into. */
  async changedFiles(projectId: string, base: string, head: string): Promise<string[]> {
    const out = await git(this.repoDir(projectId), [
      'diff',
      '--name-only',
      '-z',
      `refs/heads/${base}...refs/heads/${head}`,
      '--',
    ]);
    return out.split('\0').filter(Boolean);
  }

  mergeTask(
    project: ProjectRef,
    goalBranch: string,
    taskBranch: string,
    message: string,
  ): Promise<MergeOutcome> {
    return runMerge({ project, goalBranch, taskBranch, message }, { dataDir: this.base });
  }

  /**
   * Whether the goal still merges cleanly into the branch it goes to (D249). It only looks:
   * nothing is merged. The copy here of the branch it goes to is brought up to date.
   */
  async shipCheck(project: ProjectRef, goalBranch: string, maxAgeMs = 0): Promise<ShipCheck> {
    try {
      const repo = this.repoDir(project.id);
      // Another branch than the project's default (D226) is not the one checked out here.
      const head = await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
      const checkedOut = head.trim() || project.defaultBranch;
      await this.prepare({ ...project, defaultBranch: checkedOut }, { maxAgeMs });
      if (checkedOut !== project.defaultBranch) {
        const b = project.defaultBranch;
        // Forward only; refused, and fine, when goals were merged here without pushing.
        await git(repo, [
          'fetch',
          '--quiet',
          '.',
          `refs/remotes/origin/${b}:refs/heads/${b}`,
        ]).catch(() => undefined);
      }
      const into = `refs/heads/${project.defaultBranch}`;
      const from = `refs/heads/${goalBranch}`;
      const [files, behind] = await Promise.all([
        previewMerge(repo, into, from),
        git(repo, ['rev-list', '--count', `${from}..${into}`]),
      ]);
      const state = files === null ? 'unknown' : files.length ? 'conflict' : 'clean';
      return { state, files: files ?? [], behind: Number(behind) || 0 };
    } catch {
      return { state: 'unknown', files: [], behind: 0 };
    }
  }

  async ship(
    project: ProjectRef,
    goalBranch: string,
    message: string,
    push: boolean,
  ): Promise<MergeOutcome> {
    const repo = this.repoDir(project.id);
    const before = await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
    try {
      return await this.shipInto(project, goalBranch, message, push);
    } finally {
      // The mirror keeps the project's default branch checked out, whatever this went into (D226).
      if (before.trim() && before.trim() !== project.defaultBranch) {
        await withRepoLock(repo, () => git(repo, ['checkout', '--quiet', before.trim()])).catch(
          () => undefined,
        );
      }
    }
  }

  private async shipInto(
    project: ProjectRef,
    goalBranch: string,
    message: string,
    push: boolean,
  ): Promise<MergeOutcome> {
    const folder = await workingFolderOf(project.repoUrl);
    if (!folder) return runShip({ project, goalBranch, message, push }, { dataDir: this.base });
    // A local folder (D182): merge here, then bring the result into the folder, then push the
    // folder's branch to its own remote if asked.
    await saveFolderChanges(folder, project.defaultBranch).catch(() => undefined);
    const merged = await runShip(
      { project, goalBranch, message, push: false },
      { dataDir: this.base },
    );
    if (!merged.ok) return merged;
    return this.intoFolder(project, folder, push, merged.headSha);
  }

  async push(project: ProjectRef, branch: string): Promise<MergeOutcome> {
    const folder = await workingFolderOf(project.repoUrl);
    if (folder && branch === project.defaultBranch) {
      const head = (
        await git(this.repoDir(project.id), ['rev-parse', branch]).catch(() => '')
      ).trim();
      return this.intoFolder(project, folder, true, head || null);
    }
    return runPush({ project, branch }, { dataDir: this.base });
  }

  /** The default branch into the local folder, and on to the folder's own origin if asked. */
  private async intoFolder(
    project: ProjectRef,
    folder: string,
    push: boolean,
    headSha: string | null,
  ): Promise<MergeOutcome> {
    const branch = project.defaultBranch;
    const delivered = await deliverToFolder(folder, this.repoDir(project.id), branch);
    if (!delivered.ok) return { ok: false, headSha, conflicts: [], error: delivered.error };
    if (push) {
      const origin = (await git(folder, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
      if (origin) {
        try {
          await git(folder, ['push', '--quiet', 'origin', branch], 10 * 60_000);
        } catch (err) {
          const text = err instanceof Error ? err.message : String(err);
          return { ok: false, headSha, conflicts: [], error: text };
        }
      }
    }
    return { ok: true, headSha, conflicts: [], error: null };
  }

  /**
   * Push a branch to a remote URL as a specific person (D66): their credentials travel in
   * per-command git config, never in arguments or stored config.
   */
  async pushAs(
    project: ProjectRef,
    branch: string,
    remoteUrl: string,
    extraConfig: [string, string][],
  ): Promise<MergeOutcome> {
    const repo = this.repoDir(project.id);
    try {
      return await withRepoLock(repo, async () => {
        await git(
          repo,
          ['push', '--quiet', remoteUrl, `refs/heads/${branch}:refs/heads/${branch}`],
          10 * 60_000,
          extraConfig,
        );
        const headSha = (await git(repo, ['rev-parse', branch])).trim();
        return { ok: true, headSha, conflicts: [], error: null };
      });
    } catch (err) {
      return {
        ok: false,
        headSha: null,
        conflicts: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
