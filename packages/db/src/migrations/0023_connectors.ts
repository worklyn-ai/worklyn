import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Connectors (D92): MCP servers of other services (Linear, Sentry, …) that agents can use.
export const m0023_connectors: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('connectors')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('organization_id', 'text', (c) =>
        c.notNull().references('organizations.id').onDelete('cascade'),
      )
      .addColumn('catalog_id', 'text', (c) => c.notNull())
      /** MCP server name agents see; unique per workspace. */
      .addColumn('key', 'text', (c) => c.notNull())
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('url', 'text', (c) => c.notNull())
      .addColumn('auth', 'text', (c) => c.notNull())
      /** AES-256-GCM ciphertext of the credential (token or OAuth tokens), if any. */
      .addColumn('secret', 'text')
      .addColumn('account', 'text')
      .addColumn('enabled', 'integer', (c) => c.notNull().defaultTo(1))
      .addColumn('write', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('tool_count', 'integer')
      .addColumn('last_error', 'text')
      .addColumn('created_by', 'text')
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('connectors_org_key')
      .on('connectors')
      .columns(['organization_id', 'key'])
      .unique()
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('connectors').execute();
  },
};
