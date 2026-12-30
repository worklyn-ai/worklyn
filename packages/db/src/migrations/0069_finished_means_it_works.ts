import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

export const m0069_finished_means_it_works: Migration = {
  async up(db: Kysely<unknown>) {
    /** The check whose findings a task repairs (D261). */
    await db.schema.alterTable('tasks').addColumn('fixes_task_id', 'text').execute();
    /** The project's tests after an agent's work (D262). */
    await db.schema.alterTable('executions').addColumn('tests', 'text').execute();
    /** Where a goal stops and asks (D263). */
    await db.schema.alterTable('goals').addColumn('token_limit', 'integer').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('goals').dropColumn('token_limit').execute();
    await db.schema.alterTable('executions').dropColumn('tests').execute();
    await db.schema.alterTable('tasks').dropColumn('fixes_task_id').execute();
  },
};
