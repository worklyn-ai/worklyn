import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Rework feedback / conflict sync per attempt, and goal delivery (final merge + push).
export const m0004_review_loop: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('executions').addColumn('feedback', 'text').execute();
    await db.schema.alterTable('executions').addColumn('sync_branch', 'text').execute();
    await db.schema.alterTable('goals').addColumn('shipped_at', 'text').execute();
    await db.schema.alterTable('goals').addColumn('ship_sha', 'text').execute();
    await db.schema.alterTable('goals').addColumn('pushed_at', 'text').execute();
    await db.schema.alterTable('goals').addColumn('pushed_ref', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    for (const col of ['pushed_ref', 'pushed_at', 'ship_sha', 'shipped_at']) {
      await db.schema.alterTable('goals').dropColumn(col).execute();
    }
    await db.schema.alterTable('executions').dropColumn('sync_branch').execute();
    await db.schema.alterTable('executions').dropColumn('feedback').execute();
  },
};
