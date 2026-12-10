import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Per project (D103): its default AI and model, which connectors its agents may use and which
// machines may run its work. Null lists mean "all", as before.
export const m0027_project_choices: Migration = {
  async up(db: Kysely<unknown>) {
    for (const column of ['ai_engine', 'ai_model', 'connector_ids', 'worker_ids']) {
      await db.schema.alterTable('projects').addColumn(column, 'text').execute();
    }
  },
  async down(db: Kysely<unknown>) {
    for (const column of ['ai_engine', 'ai_model', 'connector_ids', 'worker_ids']) {
      await db.schema.alterTable('projects').dropColumn(column).execute();
    }
  },
};
