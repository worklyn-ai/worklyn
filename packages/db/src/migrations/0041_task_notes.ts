import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Follow-up notes queued while an agent runs (D148), sent as its next attempt.
export const m0041_task_notes: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('task_notes')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) => c.notNull())
      .addColumn('task_id', 'text', (c) => c.notNull().references('tasks.id').onDelete('cascade'))
      .addColumn('author_id', 'text')
      .addColumn('text', 'text', (c) => c.notNull())
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('sent_at', 'text')
      .execute();
    await db.schema.createIndex('task_notes_task').on('task_notes').column('task_id').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('task_notes').execute();
  },
};
