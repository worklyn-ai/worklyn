import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Several people can need the same thing, one big need can be several requests, and several
// developers can work on one (D221, D222).
export const m0055_request_needs: Migration = {
  async up(db: Kysely<unknown>) {
    /** Who pressed "I need this too". Whoever asked first is requests.created_by. */
    await db.schema
      .createTable('request_supporters')
      .addColumn('request_id', 'text', (c) =>
        c.notNull().references('requests.id').onDelete('cascade'),
      )
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('request_supporters_pk', ['request_id', 'user_id'])
      .execute();
    /** Developers who help the one who took it. */
    await db.schema
      .createTable('request_helpers')
      .addColumn('request_id', 'text', (c) =>
        c.notNull().references('requests.id').onDelete('cascade'),
      )
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('request_helpers_pk', ['request_id', 'user_id'])
      .execute();
    /** The same for every part of one need. */
    await db.schema.alterTable('requests').addColumn('need_id', 'text').execute();
    await db.schema.alterTable('requests').addColumn('need_title', 'text').execute();
    /** Its place among the parts: what should come first. */
    await db.schema.alterTable('requests').addColumn('need_part', 'integer').execute();
    for (const column of ['need_id', 'conversation_id', 'draft_id']) {
      await db.schema.createIndex(`requests_${column}`).on('requests').column(column).execute();
    }
  },
  async down(db: Kysely<unknown>) {
    for (const column of ['need_id', 'conversation_id', 'draft_id']) {
      await db.schema.dropIndex(`requests_${column}`).execute();
    }
    for (const column of ['need_part', 'need_title', 'need_id']) {
      await db.schema.alterTable('requests').dropColumn(column).execute();
    }
    await db.schema.dropTable('request_helpers').execute();
    await db.schema.dropTable('request_supporters').execute();
  },
};
