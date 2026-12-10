import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Changes from chat (D169): whether a chat may change Flow and the connected services where an
// owner allowed changes. 'auto' (the AI does small, clear changes and proposes a task or goal
// for bigger ones), 'suggest' (chats only read and propose a task), or 'direct'.
export const m0046_chat_changes: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('organizations')
      .addColumn('chat_changes', 'text', (c) => c.notNull().defaultTo('auto'))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('organizations').dropColumn('chat_changes').execute();
  },
};
