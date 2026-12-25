import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// People can correct or take back what they wrote in a request's conversation (D225).
export const m0058_request_edits: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('request_events').addColumn('edited_at', 'text').execute();
    /** Its words and files are gone; that something was said stays. */
    await db.schema.alterTable('request_events').addColumn('removed_at', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('request_events').dropColumn('removed_at').execute();
    await db.schema.alterTable('request_events').dropColumn('edited_at').execute();
  },
};
