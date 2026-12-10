import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Indexes for paged lists, counts and chats (D84), so they stay fast as data grows.
export const m0021_list_indexes: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createIndex('tasks_org_status_idx')
      .on('tasks')
      .columns(['organization_id', 'status'])
      .execute();
    await db.schema
      .createIndex('tasks_project_updated_idx')
      .on('tasks')
      .columns(['project_id', 'updated_at'])
      .execute();
    await db.schema
      .createIndex('conversations_owner_idx')
      .on('conversations')
      .columns(['organization_id', 'created_by', 'updated_at'])
      .execute();
    await db.schema
      .createIndex('conversations_task_idx')
      .on('conversations')
      .column('task_id')
      .execute();
    await db.schema.createIndex('messages_task_idx').on('messages').column('task_id').execute();
  },
  async down(db: Kysely<unknown>) {
    for (const name of [
      'messages_task_idx',
      'conversations_task_idx',
      'conversations_owner_idx',
      'tasks_project_updated_idx',
      'tasks_org_status_idx',
    ])
      await db.schema.dropIndex(name).execute();
  },
};
