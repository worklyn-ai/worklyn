import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Links to choose a new password (D250). Only the token's hash is kept. `created_by` is the owner
 * who made it, or null when it was made on the computer that runs Worklyn. It goes with that
 * owner: set to null instead, their link would look like one made on the computer.
 */
export const m0065_password_resets: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .createTable('password_resets')
      .addColumn('token_hash', 'text', (c) => c.primaryKey())
      .addColumn('user_id', 'text', (c) => c.notNull().references('users.id').onDelete('cascade'))
      .addColumn('created_by', 'text', (c) => c.references('users.id').onDelete('cascade'))
      .addColumn('created_at', 'text', (c) => c.notNull())
      .addColumn('expires_at', 'text', (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex('password_resets_user_id_idx')
      .on('password_resets')
      .column('user_id')
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.dropTable('password_resets').execute();
  },
};
