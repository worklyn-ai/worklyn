import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Drafts of what a request asks for (D219): drawn by the AI in the chat, kept version by
// version, and the confirmed one goes with the request to the developers and their agents.
export const m0053_request_drafts: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('request_drafts')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      /** Null once the chat is deleted; the draft a request uses stays. */
      .addColumn('conversation_id', 'text', (c) =>
        c.references('conversations.id').onDelete('set null'),
      )
      .addColumn('message_id', 'text', (c) => c.references('messages.id').onDelete('set null'))
      .addColumn('version', 'integer', (c) => c.notNull())
      .addColumn('title', 'text', (c) => c.notNull())
      /** phone, web, desktop or page. */
      .addColumn('device', 'text', (c) => c.notNull())
      .addColumn('html', 'text', (c) => c.notNull())
      .addColumn('confirmed_at', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('request_drafts_conversation')
      .on('request_drafts')
      .column('conversation_id')
      .execute();
    /** The confirmed draft, as it was when the request was sent. */
    await db.schema.alterTable('requests').addColumn('draft_id', 'text').execute();
    /** JSON array of attachment ids: pictures sent with a message or a result. */
    await db.schema.alterTable('request_events').addColumn('attachments', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('request_events').dropColumn('attachments').execute();
    await db.schema.alterTable('requests').dropColumn('draft_id').execute();
    await db.schema.dropTable('request_drafts').execute();
  },
};
