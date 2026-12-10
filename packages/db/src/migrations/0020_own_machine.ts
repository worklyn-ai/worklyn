import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A machine that only runs its owner's work (D82), and attempts pinned to one person's
// machines (D83: "continue on my machine" after a usage limit).
export const m0020_own_machine: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('workers')
      .addColumn('only_owner', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.alterTable('executions').addColumn('pinned_user_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('executions').dropColumn('pinned_user_id').execute();
    await db.schema.alterTable('workers').dropColumn('only_owner').execute();
  },
};
