import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  ensureGoalBranch,
  git,
  prepareRepo,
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
        await git(repo, ['config', 'receive.denyNonFastForwards', 'true']);
        await git(repo, ['config', 'receive.denyDeletes', 'true']);
        await git(repo, ['config', 'http.receivepack', 'true']);
        // Check every pushed object (no malformed trees or paths like .git/), and cap a push
        // at 1 GB so one request can't fill the disk.
        await git(repo, ['config', 'receive.fsckObjects', 'true']);
        await git(repo, ['config', 'receive.maxInputSize', String(1024 * 1024 * 1024)]);
        this.configured.add(repo);
      }
      await git(repo, ['checkout', '--quiet', project.defaultBranch]);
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

  async ship(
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
