import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Goals, versioned plans, and the task columns needed to run a plan as a dependency graph.
export const m0003_goals: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('goals')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addColumn('title', 'text', (c) => c.notNull())
      .addColumn('prompt', 'text', (c) => c.notNull())
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('branch', 'text', (c) => c.notNull())
      .addColumn('error', 'text')
      .addColumn('plan_task_id', 'text')
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('goals_org_updated_idx')
      .on('goals')
      .columns(['organization_id', 'updated_at'])
      .execute();

    await db.schema
      .createTable('plans')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('goal_id', 'text', (c) => c.notNull().references('goals.id').onDelete('cascade'))
      .addColumn('version', 'integer', (c) => c.notNull())
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('plan', 'text')
      .addColumn('errors', 'text', (c) => c.notNull().defaultTo(sql`'[]'`))
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addUniqueConstraint('plans_goal_version_unique', ['goal_id', 'version'])
      .execute();

    // SQLite can add nullable / defaulted columns in place.
    await db.schema.alterTable('tasks').addColumn('goal_id', 'text').execute();
    await db.schema
      .alterTable('tasks')
      .addColumn('kind', 'text', (c) => c.notNull().defaultTo('work'))
      .execute();
    await db.schema.alterTable('tasks').addColumn('task_key', 'text').execute();
    await db.schema
      .alterTable('tasks')
      .addColumn('depends_on', 'text', (c) => c.notNull().defaultTo(sql`'[]'`))
      .execute();
    await db.schema
      .alterTable('tasks')
      .addColumn('acceptance_criteria', 'text', (c) => c.notNull().defaultTo(sql`'[]'`))
      .execute();
    await db.schema.createIndex('tasks_goal_idx').on('tasks').column('goal_id').execute();
  },

  async down(db: Kysely<unknown>) {
    await db.schema.dropIndex('tasks_goal_idx').execute();
    for (const col of ['acceptance_criteria', 'depends_on', 'task_key', 'kind', 'goal_id']) {
      await db.schema.alterTable('tasks').dropColumn(col).execute();
    }
    await db.schema.dropTable('plans').execute();
    await db.schema.dropTable('goals').execute();
  },
};
