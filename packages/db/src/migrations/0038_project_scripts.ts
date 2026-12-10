import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A project's approved commands from worklyn.json (D144): setup, test, dev, previewUrl.
export const m0038_project_scripts: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').addColumn('scripts', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').dropColumn('scripts').execute();
  },
};
