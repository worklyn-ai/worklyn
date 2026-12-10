import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Attachments (D71): files and images pasted into chat, handed to the agent that answers.
export const m0015_attachments: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('attachments')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('mime', 'text', (c) => c.notNull())
      .addColumn('size', 'integer', (c) => c.notNull())
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    /** JSON arrays of attachment ids. */
    await db.schema.alterTable('messages').addColumn('attachments', 'text').execute();
    await db.schema.alterTable('tasks').addColumn('attachments', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('attachments').execute();
    await db.schema.alterTable('messages').dropColumn('attachments').execute();
    await db.schema.dropTable('attachments').execute();
  },
};
