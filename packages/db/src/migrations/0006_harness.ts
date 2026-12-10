import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Per-project harness (D58): let agents use the repo's own Claude Code skills, sub-agents
// and approved MCP servers.
export const m0006_harness: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('projects')
      .addColumn('harness_enabled', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    /** JSON array of MCP server names from the repo's .mcp.json that agents may start. */
    await db.schema
      .alterTable('projects')
      .addColumn('harness_mcp_servers', 'text', (c) => c.notNull().defaultTo('[]'))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').dropColumn('harness_mcp_servers').execute();
    await db.schema.alterTable('projects').dropColumn('harness_enabled').execute();
  },
};
