import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Reference-only projects (D164): added only for agents to read (e.g. a legacy app); kept out
// of every place where work starts.
export const m0045_reference_only: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('projects')
      .addColumn('reference_only', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    // Projects added earlier with "Add a project to read" (D163) are recognised by the
    // description those flows wrote, and become reference-only too.
    await sql`
      update projects set reference_only = 1
      where push_policy = 'never'
        and (description like 'Read-only copy of the folder %'
          or description in (
            'A project the agents read, read only.',
            'Added as a reference project: agents read it, read only.'
          ))
    `.execute(db);
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('projects').dropColumn('reference_only').execute();
  },
};
