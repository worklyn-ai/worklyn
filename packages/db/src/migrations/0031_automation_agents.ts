import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Automations pick their AI and stop a long agent run (D111).
export const m0031_automation_agents: Migration = {
  async up(db: Kysely<unknown>) {
    /** JSON { engine, model }, or null for the agent's or workspace's. */
    await db.schema.alterTable('automations').addColumn('ai', 'text').execute();
    await db.schema
      .alterTable('automations')
      .addColumn('time_limit_minutes', 'integer', (c) => c.notNull().defaultTo(30))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('automations').dropColumn('time_limit_minutes').execute();
    await db.schema.alterTable('automations').dropColumn('ai').execute();
  },
};
