import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Work can start from another branch than the project's default, and goes back into it (D226).
export const m0059_base_branch: Migration = {
  async up(db: Kysely<unknown>) {
    /** Null: the project's default branch. */
    await db.schema.alterTable('goals').addColumn('base_branch', 'text').execute();
    await db.schema.alterTable('tasks').addColumn('base_branch', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('base_branch').execute();
    await db.schema.alterTable('goals').dropColumn('base_branch').execute();
  },
};
