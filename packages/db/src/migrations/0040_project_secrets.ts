import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A project's secrets (D147): encrypted values, given to its agents as environment variables.
export const m0040_project_secrets: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('project_secrets')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) => c.notNull())
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('value_sealed', 'text', (c) => c.notNull())
      .addColumn('updated_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .addUniqueConstraint('project_secrets_name', ['project_id', 'name'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('project_secrets').execute();
  },
};
