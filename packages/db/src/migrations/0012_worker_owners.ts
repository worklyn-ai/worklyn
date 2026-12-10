import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Workers belong to people (D68): a person's own work prefers their own machine, so it runs
// with their Claude Code account.
export const m0012_worker_owners: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('workers').addColumn('owner_user_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('workers').dropColumn('owner_user_id').execute();
  },
};
