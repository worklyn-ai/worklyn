import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Reference projects (D163): other projects of the workspace whose code agents may read, read
// only, while they work on this one (e.g. the legacy system it replaces). JSON array of ids.
export const m0044_project_references: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').addColumn('reference_ids', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').dropColumn('reference_ids').execute();
  },
};
