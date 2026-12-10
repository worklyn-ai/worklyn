import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Conversations that design an agent with the AI (D100) are kept out of the chat list.
export const m0026_conversation_purpose: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('conversations')
      .addColumn('purpose', 'text', (c) => c.notNull().defaultTo('chat'))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('conversations').dropColumn('purpose').execute();
  },
};
