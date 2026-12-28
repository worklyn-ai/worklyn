import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// The UI kit of an app (D254): its real buttons, inputs and tables on one page. Drafts are made
// from the approved one. A project can hold several apps, each with a kit of its own.
export const m0067_project_kits: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('project_kits')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      /** The app's folder; '' = the whole project. */
      .addColumn('app', 'text', (c) => c.notNull())
      .addColumn('title', 'text', (c) => c.notNull())
      /** What it is built with, as the AI read it. */
      .addColumn('library', 'text', (c) => c.notNull())
      .addColumn('device', 'text', (c) => c.notNull())
      .addColumn('html', 'text', (c) => c.notNull())
      /** JSON arrays: the files it was read from, and the screenshots it was compared with. */
      .addColumn('files', 'text', (c) => c.notNull())
      .addColumn('pictures', 'text', (c) => c.notNull())
      .addColumn('conversation_id', 'text', (c) =>
        c.references('conversations.id').onDelete('set null'),
      )
      .addColumn('created_at', 'text', (c) => c.notNull())
      /** Null = waiting for someone to compare it with the real app. */
      .addColumn('approved_at', 'text')
      .addColumn('approved_by', 'text', (c) => c.references('users.id').onDelete('set null'))
      .execute();
    await db.schema
      .createIndex('project_kits_project')
      .on('project_kits')
      .column('project_id')
      .execute();
    /** The project's own logo and fonts in a drawing, each kept once, named by its content. */
    await db.schema
      .createTable('drawing_assets')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('mime', 'text', (c) => c.notNull())
      .addColumn('data', 'text', (c) => c.notNull())
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    /** Which app a chat makes the kit of. */
    await db.schema.alterTable('conversations').addColumn('kit_app', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('conversations').dropColumn('kit_app').execute();
    await db.schema.dropTable('drawing_assets').execute();
    await db.schema.dropTable('project_kits').execute();
  },
};
