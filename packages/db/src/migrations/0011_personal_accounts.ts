import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Personal accounts (D66): each person connects their own Flow and GitHub accounts.
export const m0011_personal_accounts: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('user_connections')
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      /** "flow" or "github". */
      .addColumn('kind', 'text', (c) => c.notNull())
      /** Flow MCP URL; null for GitHub. */
      .addColumn('url', 'text')
      /** Display name of the connected account (Flow name, GitHub login). */
      .addColumn('account', 'text')
      /** GitHub numeric user id, for commit attribution. */
      .addColumn('external_id', 'text')
      /** SecretBox-sealed credential (Flow sign-in JSON or GitHub token). */
      .addColumn('secret', 'text', (c) => c.notNull())
      .addColumn('last_error', 'text')
      .addColumn('last_sync_at', 'text')
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('user_connections_pk', ['user_id', 'kind'])
      .execute();
    /** Whose Flow account created this task in Flow: a user id, or null for the workspace. */
    await db.schema.alterTable('tasks').addColumn('flow_via', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('flow_via').execute();
    await db.schema.dropTable('user_connections').execute();
  },
};
