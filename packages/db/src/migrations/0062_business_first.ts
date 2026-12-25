import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Business people can look at a client's request before the developers get it (D230).
export const m0062_business_first: Migration = {
  async up(db: Kysely<unknown>) {
    /** Who gets a client's request first: 'developers' or 'business'. */
    await db.schema
      .alterTable('organizations')
      .addColumn('client_requests', 'text', (c) => c.notNull().defaultTo('developers'))
      .execute();
    /** 1 while it waits for Business and members don't see it yet. */
    await db.schema
      .alterTable('requests')
      .addColumn('with_business', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('requests').dropColumn('with_business').execute();
    await db.schema.alterTable('organizations').dropColumn('client_requests').execute();
  },
};
