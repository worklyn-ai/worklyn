import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Chat (D69): conversations about a project or a task, answered by agents on workers.
export const m0013_chat: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('conversations')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      /** Set for a task's own chat; null for a project chat. */
      .addColumn('task_id', 'text')
      .addColumn('title', 'text', (c) => c.notNull())
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createTable('messages')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('conversation_id', 'text', (c) =>
        c.notNull().references('conversations.id').onDelete('cascade'),
      )
      /** "user" or "assistant". */
      .addColumn('role', 'text', (c) => c.notNull())
      /** "text", "task_created" or "rework". */
      .addColumn('kind', 'text', (c) => c.notNull())
      .addColumn('content', 'text', (c) => c.notNull())
      .addColumn('author_id', 'text')
      /** The hidden chat task answering it, or the task it created / reworked. */
      .addColumn('task_id', 'text')
      /** "pending", "done" or "failed". */
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('error', 'text')
      /** JSON proposal (goal or tasks) the assistant suggested. */
      .addColumn('proposal', 'text')
      /** JSON of what was created from the proposal. */
      .addColumn('proposal_result', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('messages_conversation_idx')
      .on('messages')
      .columns(['conversation_id', 'created_at'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('messages').execute();
    await db.schema.dropTable('conversations').execute();
  },
};
