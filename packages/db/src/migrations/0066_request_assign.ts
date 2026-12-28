import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Who handles a request: suggested, given by Worklyn, or whoever takes it (D253).
export const m0066_request_assign: Migration = {
  async up(db: Kysely<unknown>) {
    /** 'suggest', 'auto' or 'anyone'. */
    await db.schema
      .alterTable('organizations')
      .addColumn('request_assign', 'text', (c) => c.notNull().defaultTo('suggest'))
      .execute();
    /** Who accepted it: not always who handles it, and they can't approve it as well. */
    await db.schema
      .alterTable('requests')
      .addColumn('reviewed_by', 'text', (c) => c.references('users.id').onDelete('set null'))
      .execute();
    /** When the owners were told that nobody answered. */
    await db.schema.alterTable('requests').addColumn('reminded_at', 'text').execute();
    const requests = (db as Kysely<{ requests: Record<string, string | null> }>).updateTable(
      'requests',
    );
    await requests
      .set((eb) => ({ reviewed_by: eb.ref('accepted_by') }))
      .where('status', '=', 'approval')
      .execute();
    // Not one reminder for each old request on the day of the update.
    await requests
      .set({ reminded_at: new Date().toISOString() })
      .where('status', '=', 'review')
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('requests').dropColumn('reminded_at').execute();
    await db.schema.alterTable('requests').dropColumn('reviewed_by').execute();
    await db.schema.alterTable('organizations').dropColumn('request_assign').execute();
  },
};
