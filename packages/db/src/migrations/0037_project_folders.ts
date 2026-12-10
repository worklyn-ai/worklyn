import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Where each person has a project on their own computer (D134), so Try it, Ctrl+click and the
// project page know it in any browser and at any address Worklyn is opened on.
export const m0037_project_folders: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('project_folders')
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      /** The clone's folder on that person's computer. */
      .addColumn('folder', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('project_folders_pk', ['user_id', 'project_id'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('project_folders').execute();
  },
};
