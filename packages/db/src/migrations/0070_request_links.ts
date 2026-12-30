import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

export const m0070_request_links: Migration = {
  async up(db: Kysely<unknown>) {
    /** Web addresses that go with a request (D267): JSON array of strings; null: none. */
    await db.schema.alterTable('requests').addColumn('links', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('requests').dropColumn('links').execute();
  },
};
