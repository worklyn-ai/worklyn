/**
 * One server per data folder (D242). Two on different ports would both hand out the same work and
 * write the same files. The lock is the system's own, on a small database file: it goes with the
 * process, however that ends, so nothing stale is ever left behind.
 */
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SQLITE_BUSY = 5;

export class DataInUseError extends Error {
  constructor(readonly dataDir: string) {
    super(`Another Worklyn is using the data in ${dataDir}`);
    this.name = 'DataInUseError';
  }
}

/** Take the folder, or throw DataInUseError. A server that is just stopping gets a moment. */
export async function lockData(dataDir: string, patienceMs = 3_000): Promise<() => void> {
  const until = Date.now() + patienceMs;
  for (;;) {
    let file: DatabaseSync | undefined;
    try {
      file = new DatabaseSync(join(dataDir, 'server.lock'));
      file.exec('BEGIN EXCLUSIVE');
      const held = file;
      return () => {
        if (held.isOpen) held.close();
      };
    } catch (err) {
      file?.close();
      // A disk that can't lock (some network drives) must not keep Worklyn from starting.
      if (((err as { errcode?: number }).errcode ?? 0) % 256 !== SQLITE_BUSY)
        return () => undefined;
      if (Date.now() >= until) throw new DataInUseError(dataDir);
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
