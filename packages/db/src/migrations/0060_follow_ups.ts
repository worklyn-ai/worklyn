import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Something to fix or change after a request is done: a new one that follows it (D227).
export const m0060_follow_ups: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('requests').addColumn('follows_id', 'text').execute();
    await db.schema
      .createIndex('requests_follows_id')
      .on('requests')
      .column('follows_id')
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropIndex('requests_follows_id').execute();
    await db.schema.alterTable('requests').dropColumn('follows_id').execute();
  },
};
