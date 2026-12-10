import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Automations that start when something happens (D115): new commits on the main branch, a
// task finishing, a goal delivered, or a webhook call.
export const m0034_automation_events: Migration = {
  async up(db: Kysely<unknown>) {
    /** JSON event that starts it, or null (a schedule, or Run now only). */
    await db.schema.alterTable('automations').addColumn('event', 'text').execute();
    /** What it last saw, e.g. the main branch's commit for "new commits". */
    await db.schema.alterTable('automations').addColumn('event_state', 'text').execute();
    /** The webhook's signing secret, encrypted. */
    await db.schema.alterTable('automations').addColumn('webhook_secret', 'text').execute();
    /** What started a run, for the agent and the history: JSON { label, context }. */
    await db.schema.alterTable('automation_runs').addColumn('event', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('automation_runs').dropColumn('event').execute();
    await db.schema.alterTable('automations').dropColumn('webhook_secret').execute();
    await db.schema.alterTable('automations').dropColumn('event_state').execute();
    await db.schema.alterTable('automations').dropColumn('event').execute();
  },
};
