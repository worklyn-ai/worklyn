import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Review the goal, not every task (D85): finished tasks merge into the goal branch by themselves.
export const m0022_goal_auto_merge: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('goals')
      .addColumn('auto_merge', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('goals').dropColumn('auto_merge').execute();
  },
};
