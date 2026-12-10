import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Flows (D116): an automation made of steps, and where each run is in them.
export const m0035_flows: Migration = {
  async up(db: Kysely<unknown>) {
    /** JSON steps, or null for the simple form (check, then action). */
    await db.schema.alterTable('automations').addColumn('flow', 'text').execute();
    /** JSON: the path being run, each step's state, and what it waits for. */
    await db.schema.alterTable('automation_runs').addColumn('flow_state', 'text').execute();
    await db.schema
      .createIndex('automation_runs_running_idx')
      .on('automation_runs')
      .columns(['status', 'automation_id'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropIndex('automation_runs_running_idx').execute();
    await db.schema.alterTable('automation_runs').dropColumn('flow_state').execute();
    await db.schema.alterTable('automations').dropColumn('flow').execute();
  },
};
