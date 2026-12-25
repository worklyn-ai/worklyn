import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A request has a real deadline, a developer can talk it through with the AI first, and the
// person who asks has settings of their own (D220).
export const m0054_request_people: Migration = {
  async up(db: Kysely<unknown>) {
    /** YYYY-MM-DD; `due` keeps what was only said in words. */
    await db.schema.alterTable('requests').addColumn('due_on', 'text').execute();
    /** The request a developer's chat is about; work started there is that request's. */
    await db.schema.alterTable('conversations').addColumn('request_id', 'text').execute();
    /** 'all', or 'needs': only what waits for them. */
    await db.schema
      .alterTable('users')
      .addColumn('request_news', 'text', (c) => c.notNull().defaultTo('all'))
      .execute();
    /** The language the AI answers their requests in; null: the one they write in. */
    await db.schema.alterTable('users').addColumn('ai_language', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('users').dropColumn('ai_language').execute();
    await db.schema.alterTable('users').dropColumn('request_news').execute();
    await db.schema.alterTable('conversations').dropColumn('request_id').execute();
    await db.schema.alterTable('requests').dropColumn('due_on').execute();
  },
};
