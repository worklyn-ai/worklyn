import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// People on the work (D108): a task's or goal's history is read by its subject.
export const m0029_audit_subject: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createIndex('audit_logs_subject_idx')
      .on('audit_logs')
      .columns(['subject_id', 'organization_id'])
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropIndex('audit_logs_subject_idx').execute();
  },
};
