import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A change to finished work starts with that work in it, merged already or not (D228).
export const m0061_start_branch: Migration = {
  async up(db: Kysely<unknown>) {
    /** Null: only what is in the branch it starts from. */
    await db.schema.alterTable('goals').addColumn('start_branch', 'text').execute();
    await db.schema.alterTable('tasks').addColumn('start_branch', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('start_branch').execute();
    await db.schema.alterTable('goals').dropColumn('start_branch').execute();
  },
};
