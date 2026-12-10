import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { connect, migrateToLatest } from '@worklyn/db';
import { Backups, BACKUPS_KEPT } from './services/backups.js';

describe('daily database backups (D94)', () => {
  it('makes one copy a day that opens on its own, and keeps the last week', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklyn-backup-'));
    const handle = connect({ type: 'sqlite', file: join(dir, 'worklyn.db') });
    await migrateToLatest(handle.db);
    const backups = new Backups(handle.db, join(dir, 'backups'));

    const first = await backups.run(new Date('2026-12-01T10:00:00Z'));
    expect(first && existsSync(first)).toBe(true);
    // Same day again: nothing new.
    expect(await backups.run(new Date('2026-12-01T18:00:00Z'))).toBeNull();

    // The copy is a complete database.
    const copy = connect({ type: 'sqlite', file: first! });
    expect(await copy.db.selectFrom('users').selectAll().execute()).toEqual([]);
    await copy.destroy();

    for (let day = 2; day <= 10; day++) {
      await backups.run(new Date(`2026-12-${String(day).padStart(2, '0')}T10:00:00Z`));
    }
    const kept = readdirSync(join(dir, 'backups')).sort();
    expect(kept).toHaveLength(BACKUPS_KEPT);
    expect(kept[0]).toBe('worklyn-2026-12-04.db');
    expect(kept.at(-1)).toBe('worklyn-2026-12-10.db');
    await handle.destroy();
  });
});
