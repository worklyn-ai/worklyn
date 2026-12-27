import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// What Worklyn knows about a project beyond its files (D248).
export const m0063_project_knowledge: Migration = {
  async up(db: Kysely<unknown>) {
    /** The team's short brand guide, JSON; null = none. */
    await db.schema.alterTable('projects').addColumn('brand', 'text').execute();
    /** What the AI wrote down after reading the whole project and when. */
    await db.schema.alterTable('projects').addColumn('study', 'text').execute();
    await db.schema.alterTable('projects').addColumn('study_at', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    for (const column of ['study_at', 'study', 'brand']) {
      await db.schema.alterTable('projects').dropColumn(column).execute();
    }
  },
};
