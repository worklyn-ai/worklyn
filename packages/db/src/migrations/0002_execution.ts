import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Workers, tasks, executions (one row per attempt) and their event stream.
export const m0002_execution: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('workers')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('kind', 'text', (c) => c.notNull())
      .addColumn('token_hash', 'text', (c) => c.notNull().unique())
      .addColumn('os', 'text')
      .addColumn('claude_version', 'text')
      .addColumn('max_concurrency', 'integer', (c) => c.notNull())
      .addColumn('last_seen_at', 'text')
      .addColumn('revoked_at', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();

    await db.schema
      .createTable('tasks')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addColumn('role', 'text', (c) => c.notNull())
      .addColumn('title', 'text', (c) => c.notNull())
      .addColumn('description', 'text', (c) => c.notNull())
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('branch', 'text', (c) => c.notNull())
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('tasks_org_updated_idx')
      .on('tasks')
      .columns(['organization_id', 'updated_at'])
      .execute();

    await db.schema
      .createTable('executions')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('task_id', 'text', (c) => c.notNull().references('tasks.id').onDelete('cascade'))
      .addColumn('attempt', 'integer', (c) => c.notNull())
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('worker_id', 'text', (c) => c.references('workers.id').onDelete('set null'))
      .addColumn('lease_expires_at', 'text')
      .addColumn('started_at', 'text')
      .addColumn('ended_at', 'text')
      .addColumn('exit_reason', 'text')
      .addColumn('summary', 'text')
      .addColumn('cost_usd', 'text')
      .addColumn('tokens_in', 'integer')
      .addColumn('tokens_out', 'integer')
      .addColumn('head_sha', 'text')
      .addColumn('changes', 'text', (c) => c.notNull())
      .addColumn('agent_state', 'text', (c) => c.notNull())
      .addColumn('created_at', 'text', (c) => c.notNull())
      // Idempotency: one execution per (task, attempt).
      .addUniqueConstraint('executions_task_attempt_unique', ['task_id', 'attempt'])
      .execute();
    await db.schema
      .createIndex('executions_status_idx')
      .on('executions')
      .columns(['status', 'created_at'])
      .execute();

    await db.schema
      .createTable('execution_events')
      .addColumn('execution_id', 'text', (c) =>
        c.notNull().references('executions.id').onDelete('cascade'),
      )
      .addColumn('seq', 'integer', (c) => c.notNull())
      .addColumn('event', 'text', (c) => c.notNull())
      .addColumn('created_at', 'text', (c) => c.notNull())
      // Dedupes events re-sent after a reconnect.
      .addPrimaryKeyConstraint('execution_events_pk', ['execution_id', 'seq'])
      .execute();
  },

  async down(db: Kysely<unknown>) {
    for (const table of ['execution_events', 'executions', 'tasks', 'workers']) {
      await db.schema.dropTable(table).execute();
    }
  },
};
