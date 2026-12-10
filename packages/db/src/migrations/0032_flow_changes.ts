import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Flow is an integration like any other (D112): whether agents may make changes in it is one
// workspace setting next to the connection, not a switch on each agent. A workspace that let
// any agent write keeps writing.
export const m0032_flow_changes: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('organizations')
      .addColumn('flow_write', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    await sql`update organizations set flow_write = 1 where exists (
      select 1 from agent_definitions
      where agent_definitions.organization_id = organizations.id
        and agent_definitions.flow_write = 1
    )`.execute(db);
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('organizations').dropColumn('flow_write').execute();
  },
};
