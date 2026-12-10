import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Project memory (D70): what the team has learned about a project, read by every agent.
export const m0014_memories: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('memories')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      /** convention | decision | gotcha | preference | fact */
      .addColumn('kind', 'text', (c) => c.notNull())
      .addColumn('text', 'text', (c) => c.notNull())
      /** "active" (agents read it) or "suggested" (waiting for a person). */
      .addColumn('status', 'text', (c) => c.notNull())
      /** manual | agent | review */
      .addColumn('source', 'text', (c) => c.notNull())
      /** The task it came from, if any. */
      .addColumn('source_task_id', 'text')
      .addColumn('pinned', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('memories_project_idx')
      .on('memories')
      .columns(['project_id', 'status'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('memories').execute();
  },
};
