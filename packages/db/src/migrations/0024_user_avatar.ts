import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Profile photos (D93): the current picture's file id, or null for initials.
export const m0024_user_avatar: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('users').addColumn('avatar_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('users').dropColumn('avatar_id').execute();
  },
};
