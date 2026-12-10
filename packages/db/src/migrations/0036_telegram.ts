import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Telegram (D119): a workspace bot, and people's chats linked to it.
export const m0036_telegram: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('telegram_bots')
      .addColumn('organization_id', 'text', (c) =>
        c.primaryKey().references('organizations.id').onDelete('cascade'),
      )
      /** The bot's token from @BotFather, encrypted. */
      .addColumn('token', 'text', (c) => c.notNull())
      .addColumn('username', 'text', (c) => c.notNull())
      /** The next update to read: updates before it were handled. */
      .addColumn('update_offset', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('last_error', 'text')
      .addColumn('connected_by', 'text', (c) => c.references('users.id').onDelete('set null'))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createTable('telegram_links')
      .addColumn('user_id', 'text', (c) =>
        c.primaryKey().references('users.id').onDelete('cascade'),
      )
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      /** Null until the person sends the code to the bot. */
      .addColumn('chat_id', 'text')
      .addColumn('username', 'text')
      /** What is sent: all (everything in the Inbox), important, or none. */
      .addColumn('send', 'text', (c) => c.notNull().defaultTo('important'))
      /** A one-time code that links the chat it is sent from; expires soon. */
      .addColumn('code', 'text')
      .addColumn('code_expires_at', 'text')
      .addColumn('linked_at', 'text')
      .execute();
    await db.schema
      .createIndex('telegram_links_chat_idx')
      .on('telegram_links')
      .columns(['organization_id', 'chat_id'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('telegram_links').execute();
    await db.schema.dropTable('telegram_bots').execute();
  },
};
