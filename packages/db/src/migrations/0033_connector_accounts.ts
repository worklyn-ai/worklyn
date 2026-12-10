import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Your own account in a connected service (D113): used for work you ask for, instead of the
// team's. Credentials are stored encrypted, like the team's.
export const m0033_connector_accounts: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('connector_accounts')
      .addColumn('connector_id', 'text', (c) =>
        c.notNull().references('connectors.id').onDelete('cascade'),
      )
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('auth', 'text', (c) => c.notNull())
      /** Encrypted credential JSON (an OAuth sign-in) or an access token. */
      .addColumn('secret', 'text', (c) => c.notNull())
      .addColumn('account', 'text')
      .addColumn('last_error', 'text')
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('connector_accounts_pk', ['connector_id', 'user_id'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('connector_accounts').execute();
  },
};
