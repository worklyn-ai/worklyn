import { existsSync } from 'node:fs';
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import type { Assignment, RuntimeEvent } from '@worklyn/shared';
import { git, prepareRepo, withRepoLock } from './git.js';

/*
 * Reference projects (D163): read-only copies of other projects the agent may read while it
 * works, e.g. the legacy system the project replaces. One copy per reference per machine,
 * next to the machine's other checkouts. It reuses the machine's clone of that project (the
 * same one its own tasks use) and is fetched from the server mirror only when the reference's
 * branch moved: when the server says the copy is already at that commit, there's no network
 * call at all. Anything an agent wrote in it is thrown away before the next run.
 */

const short = (id: string) => id.replace(/-/g, '').slice(0, 12);

export interface ReadyReference {
  name: string;
  path: string;
  branch: string;
}

const headOf = async (path: string) =>
  (await git(path, ['rev-parse', 'HEAD']).catch(() => '')).trim();

/** The run's reference projects, ready to read; ones that can't be had are skipped. */
export async function prepareReferences(opts: {
  dataDir: string;
  references: Assignment['references'];
  repoUrlFor: (projectId: string) => string;
  emit: (event: RuntimeEvent) => void;
}): Promise<ReadyReference[]> {
  const ready: ReadyReference[] = [];
  for (const ref of opts.references) {
    const cache = join(opts.dataDir, 'repos', short(ref.id));
    const path = join(opts.dataDir, 'references', short(ref.id));
    try {
      const fetched = await withRepoLock(cache, async () => {
        const copy = existsSync(join(path, '.git'));
        if (copy && ref.head && (await headOf(path)) === ref.head) {
          // Already at that commit: only undo whatever an earlier run may have written.
          await git(path, ['reset', '--hard', '--quiet']);
          await git(path, ['clean', '-fdq']);
          return false;
        }
        await prepareRepo(cache, opts.repoUrlFor(ref.id));
        const target = ref.head ?? `origin/${ref.defaultBranch}`;
        if (copy) {
          await git(path, ['checkout', '--quiet', '--detach', '--force', target]);
          await git(path, ['clean', '-fdq']);
        } else {
          await git(cache, ['worktree', 'add', '--quiet', '--detach', '--force', path, target]);
        }
        return true;
      });
      await utimes(path, new Date(), new Date()).catch(() => undefined);
      ready.push({ name: ref.name, path, branch: ref.defaultBranch });
      opts.emit({
        type: 'log',
        level: 'info',
        text: `Reference ${fetched ? 'updated' : 'ready'} (read only): ${ref.name} at ${path}`,
      });
    } catch (err) {
      opts.emit({
        type: 'log',
        level: 'warn',
        text: `Couldn't get the reference project ${ref.name}: ${err instanceof Error ? err.message : String(err)}. Carrying on without it.`,
      });
    }
  }
  return ready;
}

/** A Claude Code permission rule path for an absolute folder ("//c/work/x" on Windows). */
export function claudeAbsolute(path: string): string {
  const posix = path.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):(\/.*)?$/.exec(posix);
  return drive ? `//${drive[1]!.toLowerCase()}${drive[2] ?? ''}` : `/${posix}`;
}
