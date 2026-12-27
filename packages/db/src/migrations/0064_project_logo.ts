import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A project's logo (D249): the picture's file id, or null for its initials.
export const m0064_project_logo: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').addColumn('logo_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').dropColumn('logo_id').execute();
  },
};
