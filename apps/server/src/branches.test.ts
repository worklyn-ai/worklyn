import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import { branchSlug, newBranch } from './services/branches.js';

describe('branch names (D213)', () => {
  let handle: DbHandle;
  const orgId = randomUUID();

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    const now = new Date().toISOString();
    await handle.db
      .insertInto('organizations')
      .values({ id: orgId, name: 'Acme', created_at: now } as never)
      .execute();
  });
  afterEach(() => handle.destroy());

  const person = async (name: string) => {
    const id = randomUUID();
    await handle.db
      .insertInto('users')
      .values({
        id,
        organization_id: orgId,
        name,
        email: `secret-${id}@example.com`,
        password_hash: 'x',
        role: 'member',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as never)
      .execute();
    return id;
  };

  it('writes a name as one safe part of a branch', () => {
    expect(branchSlug('Dara Sok')).toBe('dara-sok');
    expect(branchSlug('  Zoë  O’Neil ')).toBe('zoe-oneil');
    expect(branchSlug('../../main.lock')).toBe('main-lock');
    expect(branchSlug('Con')).toBe('con-x');
    expect(branchSlug('A very long name that goes on and on')).toHaveLength(24);
    expect(branchSlug('김민준')).toBe('');
  });

  it('names the branch after the person, never with their email', async () => {
    const id = '1a2b3c4d-0000-0000-0000-000000000000';
    expect(await newBranch(handle.db, 'goal', id, await person('Dara Sok'))).toBe(
      'worklyn/dara-sok/goal-1a2b3c4d',
    );
    expect(await newBranch(handle.db, 'task', id, null)).toBe('worklyn/task-1a2b3c4d');
    // Another script: a short code, also when a stray Latin letter is in it.
    for (const name of ['សុខា', '김민준 K']) {
      const other = await person(name);
      expect(await newBranch(handle.db, 'task', id, other)).toBe(
        `worklyn/member-${other.slice(-4)}/task-1a2b3c4d`,
      );
    }
  });
});
