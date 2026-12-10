import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Quick tasks (D107): a task can be marked small, and the workspace can run small tasks on the
// AI's fastest model when nobody picked a model. On by default.
export const m0028_quick_tasks: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('tasks')
      .addColumn('quick', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .alterTable('organizations')
      .addColumn('quick_fast', 'integer', (c) => c.notNull().defaultTo(sql`1`))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('quick').execute();
    await db.schema.alterTable('organizations').dropColumn('quick_fast').execute();
  },
};
