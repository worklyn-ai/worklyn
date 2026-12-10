import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Plugin support (D60): projects name the Claude Code plugins their agents need, workers
// report what they have installed, and queued runs say why they are waiting.
export const m0008_plugins: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('projects')
      .addColumn('harness_plugins', 'text', (c) => c.notNull().defaultTo('[]'))
      .execute();
    await db.schema
      .alterTable('workers')
      .addColumn('plugins', 'text', (c) => c.notNull().defaultTo('[]'))
      .execute();
    await db.schema.alterTable('executions').addColumn('wait_reason', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('executions').dropColumn('wait_reason').execute();
    await db.schema.alterTable('workers').dropColumn('plugins').execute();
    await db.schema.alterTable('projects').dropColumn('harness_plugins').execute();
  },
};
