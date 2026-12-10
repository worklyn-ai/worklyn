import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Git accounts on any host (D80): which provider a person's git connection uses.
export const m0018_git_providers: Migration = {
  async up(db: Kysely<unknown>) {
    /** github | gitlab | gitea | local; null = github (connections made before D80). */
    await db.schema.alterTable('user_connections').addColumn('provider', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('user_connections').dropColumn('provider').execute();
  },
};
