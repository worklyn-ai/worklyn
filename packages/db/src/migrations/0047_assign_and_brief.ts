import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Decide in chat, then it runs (D183): a goal keeps the decisions made in chat as a brief that
// every one of its tasks reads, and a goal or a task can be assigned to a teammate, whose own
// machine and AI account then run it.
export const m0047_assign_and_brief: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('goals')
      .addColumn('brief', 'text', (c) => c.notNull().defaultTo(''))
      .execute();
    await db.schema.alterTable('goals').addColumn('assignee_id', 'text').execute();
    await db.schema.alterTable('tasks').addColumn('assignee_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('assignee_id').execute();
    await db.schema.alterTable('goals').dropColumn('assignee_id').execute();
    await db.schema.alterTable('goals').dropColumn('brief').execute();
  },
};
