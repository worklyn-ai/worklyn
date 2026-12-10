import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './git.js';

/**
 * Storage cleanup on a worker (D151): each run leaves a small folder (its prompt, MCP config,
 * attachments) that is only needed while it runs; checkouts are reused, but one for a project
 * nobody works on any more stays forever. Removed, a day after start and then daily:
 * - run folders older than RUN_DAYS;
 * - checkouts unused for CHECKOUT_DAYS with nothing unsaved in them (a later task just checks
 *   its branch out again).
 */
export const RUN_DAYS = 7;
export const CHECKOUT_DAYS = 30;

export interface CleanupResult {
  runs: number;
  checkouts: number;
  bytes: number;
}

async function sizeOf(path: string, budget = { files: 20_000 }): Promise<number> {
  let total = 0;
  const walk = async (p: string): Promise<void> => {
    if (budget.files-- <= 0) return;
    const s = await stat(p).catch(() => null);
    if (!s) return;
    if (s.isDirectory()) {
      for (const name of await readdir(p).catch(() => [] as string[])) await walk(join(p, name));
    } else {
      total += s.size;
    }
  };
  await walk(path);
  return total;
}

export async function cleanupWorkerData(
  dataDir: string,
  opts: { now?: number; busy?: Set<string> } = {},
): Promise<CleanupResult> {
  const now = opts.now ?? Date.now();
  const result: CleanupResult = { runs: 0, checkouts: 0, bytes: 0 };
  const old = async (path: string, days: number) => {
    const s = await stat(path).catch(() => null);
    return !!s && now - s.mtimeMs > days * 86_400_000;
  };

  const runs = join(dataDir, 'runs');
  for (const name of await readdir(runs).catch(() => [] as string[])) {
    const path = join(runs, name);
    if (opts.busy?.has(name) || !(await old(path, RUN_DAYS))) continue;
    result.bytes += await sizeOf(path);
    await rm(path, { recursive: true, force: true });
    result.runs += 1;
  }

  const checkouts = join(dataDir, 'checkouts');
  for (const name of await readdir(checkouts).catch(() => [] as string[])) {
    const path = join(checkouts, name);
    if (opts.busy?.has(name) || !(await old(path, CHECKOUT_DAYS))) continue;
    // Each run marks its checkout as used (the folder time), so this is really unused.
    const unsaved = await git(path, ['status', '--porcelain']).catch(() => null);
    if (unsaved === null || unsaved.trim()) continue;
    result.bytes += await sizeOf(path);
    await rm(path, { recursive: true, force: true });
    result.checkouts += 1;
  }
  return result;
}
