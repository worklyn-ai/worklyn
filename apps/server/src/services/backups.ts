import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { silentLogger, type Logger } from '@worklyn/shared/log';

/** How many daily copies to keep. */
export const BACKUPS_KEPT = 7;
const NAME = /^worklyn-(\d{4}-\d{2}-\d{2})\.db$/;

/**
 * A daily copy of the database in <data>/backups (D94), so a broken disk write, a bad
 * update or a mistake can be undone. SQLite only (Postgres has its own backup tools).
 * The copy is consistent even while Worklyn runs (VACUUM INTO), and the last
 * {@link BACKUPS_KEPT} days are kept.
 */
export class Backups {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly dir: string,
    private readonly log: Logger = silentLogger,
  ) {}

  start() {
    void this.run();
    // Check a few times a day, so a computer that stays on still gets one every day.
    this.timer = setInterval(() => void this.run(), 6 * 60 * 60_000);
  }

  stop() {
    clearInterval(this.timer);
  }

  /** Makes today's copy if there isn't one yet, then drops the oldest. */
  async run(today = new Date()): Promise<string | null> {
    try {
      await mkdir(this.dir, { recursive: true });
      const day = today.toISOString().slice(0, 10);
      const names = (await readdir(this.dir)).filter((n) => NAME.test(n)).sort();
      let made: string | null = null;
      if (!names.includes(`worklyn-${day}.db`)) {
        const file = join(this.dir, `worklyn-${day}.db`);
        await sql`VACUUM INTO ${file}`.execute(this.db);
        names.push(`worklyn-${day}.db`);
        names.sort();
        made = file;
        this.log.debug(`Saved a backup of the database: ${file}`);
      }
      for (const old of names.slice(0, Math.max(0, names.length - BACKUPS_KEPT))) {
        await rm(join(this.dir, old), { force: true });
      }
      return made;
    } catch (err) {
      this.log.warn('Could not back up the database', {
        reason: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }
}
