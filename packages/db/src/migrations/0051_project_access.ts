import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Which projects a member can open (D217). Everyone already here keeps all of them; an invite
// can name only some, and the rest stay hidden from that person.
export const m0051_project_access: Migration = {
  async up(db: Kysely<unknown>) {
    /** 1: every project, also new ones; 0: only those in project_members. Owners open all. */
    await db.schema
      .alterTable('users')
      .addColumn('all_projects', 'integer', (c) => c.notNull().defaultTo(1))
      .execute();
    await db.schema
      .createTable('project_members')
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('project_id', 'text', (c) =>
        c.notNull().references('projects.id').onDelete('cascade'),
      )
      .addPrimaryKeyConstraint('project_members_pk', ['user_id', 'project_id'])
      .execute();
    /** JSON array of project ids the invited person will open; null: all. */
    await db.schema.alterTable('invites').addColumn('project_ids', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('invites').dropColumn('project_ids').execute();
    await db.schema.dropTable('project_members').execute();
    await db.schema.alterTable('users').dropColumn('all_projects').execute();
  },
};
