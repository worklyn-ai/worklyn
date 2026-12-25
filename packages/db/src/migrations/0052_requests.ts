import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// What people who don't build ask for (D218): a request is talked through with the AI, sent,
// reviewed by developers, built as a normal goal or task, and tried by who asked for it.
export const m0052_requests: Migration = {
  async up(db: Kysely<unknown>) {
    /** 1: a member who may review requests, or a Business person who may approve large ones. */
    await db.schema
      .alterTable('users')
      .addColumn('can_decide', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .createTable('requests')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addColumn('number', 'integer', (c) => c.notNull())
      .addColumn('kind', 'text', (c) => c.notNull())
      .addColumn('title', 'text', (c) => c.notNull())
      .addColumn('why', 'text', (c) => c.notNull())
      /** JSON array: what is true when it is done. */
      .addColumn('done_when', 'text', (c) => c.notNull())
      .addColumn('due', 'text')
      .addColumn('size', 'text', (c) => c.notNull())
      .addColumn('sensitive', 'integer', (c) => c.notNull().defaultTo(0))
      /** JSON: the AI's notes for developers. Never told to Business people. */
      .addColumn('dev_notes', 'text', (c) => c.notNull())
      .addColumn('status', 'text', (c) => c.notNull())
      /** Where to try it, from the developer. */
      .addColumn('try_note', 'text', (c) => c.notNull().defaultTo(''))
      .addColumn('attachments', 'text', (c) => c.notNull().defaultTo('[]'))
      .addColumn('conversation_id', 'text', (c) =>
        c.references('conversations.id').onDelete('set null'),
      )
      .addColumn('created_by', 'text', (c) => c.references('users.id').onDelete('set null'))
      .addColumn('accepted_by', 'text', (c) => c.references('users.id').onDelete('set null'))
      .addColumn('goal_id', 'text', (c) => c.references('goals.id').onDelete('set null'))
      .addColumn('task_id', 'text', (c) => c.references('tasks.id').onDelete('set null'))
      /** The developer was told the agents finished; empty again when new work starts. */
      .addColumn('work_done_at', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('requests_org_number')
      .on('requests')
      .columns(['organization_id', 'number'])
      .unique()
      .execute();
    for (const column of ['project_id', 'goal_id', 'task_id']) {
      await db.schema.createIndex(`requests_${column}`).on('requests').column(column).execute();
    }
    await db.schema
      .createTable('request_events')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('request_id', 'text', (c) =>
        c.notNull().references('requests.id').onDelete('cascade'),
      )
      .addColumn('kind', 'text', (c) => c.notNull())
      .addColumn('actor_id', 'text', (c) => c.references('users.id').onDelete('set null'))
      .addColumn('text', 'text', (c) => c.notNull().defaultTo(''))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('request_events_request')
      .on('request_events')
      .column('request_id')
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('request_events').execute();
    await db.schema.dropTable('requests').execute();
    await db.schema.alterTable('users').dropColumn('can_decide').execute();
  },
};
