import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Ship as a pull request (D64): the goal branch is pushed and a PR opened into the default
// branch; this is where to find it.
export const m0010_pull_requests: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.alterTable('goals').addColumn('pr_url', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('goals').dropColumn('pr_url').execute();
  },
};
