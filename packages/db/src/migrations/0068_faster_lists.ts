import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Lists stay fast after a year of work (D256). A goal's tasks were found by reading all tasks,
// because the list is also sorted by date; counting tasks read every one of them.
export const m0068_faster_lists: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.dropIndex('tasks_goal_idx').execute();
    await db.schema
      .createIndex('tasks_goal_updated_idx')
      .on('tasks')
      .columns(['goal_id', 'updated_at'])
      .execute();
    await db.schema
      .createIndex('tasks_org_kind_idx')
      .on('tasks')
      .columns(['organization_id', 'kind', 'status'])
      .execute();
  },
};
