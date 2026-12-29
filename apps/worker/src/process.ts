import { execFile } from 'node:child_process';

/** Trees being ended now. */
const ending = new Set<Promise<void>>();

/** Kill a process and its children (agents spawn shells, test runners, etc.). */
export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    const done = new Promise<void>((resolve) => {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () =>
        resolve(),
      );
    });
    ending.add(done);
    void done.then(() => ending.delete(done));
    return;
  }
  try {
    // Spawned with detached: true, so -pid addresses the whole process group.
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}

/**
 * Before Worklyn itself ends (D256): Windows ends taskkill together with the program that started
 * it, so what an agent had started, a dev server for example, stayed behind and kept its port.
 */
export async function treesEnded(timeoutMs = 5_000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)));
  await Promise.race([Promise.all(ending), late]);
  clearTimeout(timer);
}
