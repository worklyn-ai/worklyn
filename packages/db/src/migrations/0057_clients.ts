import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/** Everything that belongs to one client's company. */
const OWNED = ['users', 'invites', 'requests'] as const;

// Clients (D224): people outside the team, by company. They see only their company's requests.
export const m0057_clients: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('clients')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('created_at', 'text', (c) => c.notNull())
      .execute();
    /** Null: the team's own. */
    for (const table of OWNED) {
      await db.schema.alterTable(table).addColumn('client_id', 'text').execute();
    }
    await db.schema.createIndex('requests_client_id').on('requests').column('client_id').execute();
    /** 1: only the team reads it, not the client. */
    await db.schema
      .alterTable('request_events')
      .addColumn('internal', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('request_events').dropColumn('internal').execute();
    await db.schema.dropIndex('requests_client_id').execute();
    for (const table of OWNED) {
      await db.schema.alterTable(table).dropColumn('client_id').execute();
    }
    await db.schema.dropTable('clients').execute();
  },
};
