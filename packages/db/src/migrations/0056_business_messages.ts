import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// The owner decides how many messages Business people may send the AI (D223).
export const m0056_business_messages: Migration = {
  async up(db: Kysely<unknown>) {
    /** Per person in 24 hours; null: no limit. */
    await db.schema.alterTable('organizations').addColumn('business_messages', 'integer').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('organizations').dropColumn('business_messages').execute();
  },
};
