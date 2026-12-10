import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Automations (D110): scheduled or on-demand runs (check, then ask/task/goal), their history,
// and each person's Inbox. Tasks remember the automation that started them, which also puts
// them behind people's work in the queue.
export const m0030_automations: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('automations')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('enabled', 'integer', (c) => c.notNull().defaultTo(1))
      /** JSON schedule, or null for Run now only. */
      .addColumn('schedule', 'text')
      /** JSON { command, timeoutMinutes }, or null. */
      .addColumn('check_step', 'text')
      /** JSON action. */
      .addColumn('action', 'text', (c) => c.notNull())
      .addColumn('notify', 'text', (c) => c.notNull().defaultTo('always'))
      .addColumn('skip_if_unchanged', 'integer', (c) => c.notNull().defaultTo(1))
      .addColumn('max_runs_per_day', 'integer', (c) => c.notNull().defaultTo(4))
      .addColumn('next_run_at', 'text')
      .addColumn('paused_reason', 'text')
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('automations_due_idx')
      .on('automations')
      .columns(['enabled', 'next_run_at'])
      .execute();

    await db.schema
      .createTable('automation_runs')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) => c.notNull())
      .addColumn('automation_id', 'text', (c) =>
        c.notNull().references('automations.id').onDelete('cascade'),
      )
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('trigger', 'text', (c) => c.notNull())
      .addColumn('note', 'text')
      /** The project's branch head when it ran, for "skip if nothing changed". */
      .addColumn('head_sha', 'text')
      .addColumn('check_task_id', 'text')
      .addColumn('task_id', 'text')
      .addColumn('goal_id', 'text')
      .addColumn('conversation_id', 'text')
      .addColumn('started_at', 'text', (c) => c.notNull())
      .addColumn('ended_at', 'text')
      .execute();
    await db.schema
      .createIndex('automation_runs_automation_idx')
      .on('automation_runs')
      .columns(['automation_id', 'started_at'])
      .execute();
    for (const column of ['check_task_id', 'task_id']) {
      await db.schema
        .createIndex(`automation_runs_${column}_idx`)
        .on('automation_runs')
        .column(column)
        .execute();
    }

    await db.schema
      .createTable('notifications')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) => c.notNull())
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('tone', 'text', (c) => c.notNull())
      .addColumn('title', 'text', (c) => c.notNull())
      .addColumn('body', 'text', (c) => c.notNull())
      .addColumn('link', 'text')
      .addColumn('read_at', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('notifications_user_idx')
      .on('notifications')
      .columns(['user_id', 'created_at'])
      .execute();

    await db.schema.alterTable('tasks').addColumn('automation_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('automation_id').execute();
    await db.schema.dropTable('notifications').execute();
    await db.schema.dropTable('automation_runs').execute();
    await db.schema.dropTable('automations').execute();
  },
};
