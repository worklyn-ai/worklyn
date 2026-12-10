import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Flow write access per agent (D81): off unless an owner turns it on.
export const m0019_flow_write: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('agent_definitions')
      .addColumn('flow_write', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('agent_definitions').dropColumn('flow_write').execute();
  },
};
