import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Shadow clone (D185): each person's clone learns how they review. It reviews their tasks first,
// on their own machine; in shadow mode it only suggests, and each human decision is compared
// with its verdict, so the person can see how often it agrees with them before letting it act.
export const m0048_shadow_clone: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('clones')
      .addColumn('user_id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) => c.notNull())
      /** off | shadow (suggests) | act (may send work back by itself). */
      .addColumn('mode', 'text', (c) => c.notNull().defaultTo('off'))
      /** How I work, written by the person. */
      .addColumn('profile', 'text', (c) => c.notNull().defaultTo(''))
      /** Learned from the person's own review comments: one line each. */
      .addColumn('learned', 'text', (c) => c.notNull().defaultTo('[]'))
      .addColumn('compared', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('agreed', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createTable('clone_reviews')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) => c.notNull())
      .addColumn('task_id', 'text', (c) => c.notNull())
      .addColumn('attempt', 'integer', (c) => c.notNull())
      .addColumn('user_id', 'text', (c) => c.notNull())
      /** The clone's own read-only run. */
      .addColumn('run_task_id', 'text', (c) => c.notNull())
      /** running | done | failed | stale */
      .addColumn('status', 'text', (c) => c.notNull().defaultTo('running'))
      /** accept | changes */
      .addColumn('verdict', 'text')
      .addColumn('reason', 'text', (c) => c.notNull().defaultTo(''))
      .addColumn('feedback', 'text', (c) => c.notNull().defaultTo(''))
      /** It sent the work back by itself (act mode). */
      .addColumn('acted', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('human_verdict', 'text')
      .addColumn('agreed', 'integer')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('clone_reviews_task')
      .on('clone_reviews')
      .columns(['task_id', 'attempt'])
      .execute();
    await db.schema
      .createIndex('clone_reviews_run')
      .on('clone_reviews')
      .column('run_task_id')
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('clone_reviews').execute();
    await db.schema.dropTable('clones').execute();
  },
};
