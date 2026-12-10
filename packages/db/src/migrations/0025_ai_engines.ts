import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Coding AIs beyond Claude Code (D96): which AI and model the workspace, an agent, a task or a
// chat uses (null = decide from the level above), what ran each execution, and which AIs each
// machine has installed.
export const m0025_ai_engines: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('organizations').addColumn('ai_engine', 'text').execute();
    await db.schema.alterTable('organizations').addColumn('ai_model', 'text').execute();
    await db.schema.alterTable('agent_definitions').addColumn('engine', 'text').execute();
    // Agents with a model chose a Claude model (the only AI until now).
    await sql`update agent_definitions set engine = 'claude' where model is not null`.execute(db);
    for (const table of ['tasks', 'conversations', 'executions']) {
      await db.schema.alterTable(table).addColumn('engine', 'text').execute();
      await db.schema.alterTable(table).addColumn('model', 'text').execute();
    }
    await db.schema
      .alterTable('workers')
      .addColumn('engines', 'text', (c) => c.notNull().defaultTo('[]'))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('workers').dropColumn('engines').execute();
    for (const table of ['executions', 'conversations', 'tasks']) {
      await db.schema.alterTable(table).dropColumn('model').execute();
      await db.schema.alterTable(table).dropColumn('engine').execute();
    }
    await db.schema.alterTable('agent_definitions').dropColumn('engine').execute();
    await db.schema.alterTable('organizations').dropColumn('ai_model').execute();
    await db.schema.alterTable('organizations').dropColumn('ai_engine').execute();
  },
};
