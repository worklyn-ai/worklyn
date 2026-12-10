import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Pull requests for single tasks (D77): where the task's PR was opened.
export const m0017_task_pull_requests: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').addColumn('pr_url', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('pr_url').execute();
  },
};
