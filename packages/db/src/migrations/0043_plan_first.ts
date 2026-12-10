import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Plan first (D155): an attempt that only reads and proposes a plan for a person to approve.
export const m0043_plan_first: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('executions')
      .addColumn('plan_only', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('executions').dropColumn('plan_only').execute();
  },
};
