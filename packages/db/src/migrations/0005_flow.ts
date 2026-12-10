import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Flow integration (D24) and per-task sync state for the reconciler (D51).
export const m0005_flow: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('integrations')
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('kind', 'text', (c) => c.notNull())
      .addColumn('url', 'text', (c) => c.notNull())
      /** AES-256-GCM ciphertext of the access token (key lives in the data dir). */
      .addColumn('secret', 'text', (c) => c.notNull())
      .addColumn('account', 'text')
      .addColumn('last_error', 'text')
      .addColumn('last_sync_at', 'text')
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('integrations_pk', ['organization_id', 'kind'])
      .execute();

    for (const col of ['flow_task_id', 'flow_post_id', 'flow_status', 'flow_error']) {
      await db.schema.alterTable('tasks').addColumn(col, 'text').execute();
    }
    // Last attempt whose result was posted to Flow as a comment.
    await db.schema.alterTable('tasks').addColumn('flow_commented_attempt', 'integer').execute();
  },
  async down(db: Kysely<unknown>) {
    for (const col of [
      'flow_commented_attempt',
      'flow_error',
      'flow_status',
      'flow_post_id',
      'flow_task_id',
    ]) {
      await db.schema.alterTable('tasks').dropColumn(col).execute();
    }
    await db.schema.dropTable('integrations').execute();
  },
};
