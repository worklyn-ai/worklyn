import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Imported harness agents (D59): a repo's .claude/agents/*.md definition, snapshotted at
// import time, fills one Worklyn role for that project only.
export const m0007_project_agents: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('project_agents')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addColumn('role', 'text', (c) => c.notNull())
      .addColumn('source_path', 'text', (c) => c.notNull())
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('description', 'text', (c) => c.notNull())
      .addColumn('instructions', 'text', (c) => c.notNull())
      /** JSON array from the file's `tools:` field, or null when it declares none. */
      .addColumn('tools', 'text')
      /** "append" (add to the role's instructions) or "replace" (role-specific part). */
      .addColumn('mode', 'text', (c) => c.notNull())
      .addColumn('use_tools', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .addUniqueConstraint('project_agents_project_role', ['project_id', 'role'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('project_agents').execute();
  },
};
