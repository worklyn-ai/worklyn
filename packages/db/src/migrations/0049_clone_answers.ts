import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Shadow clone, next steps (D186): it also answers an agent's question the way its person
// would, and may accept small results once it has agreed with them often enough.
export const m0049_clone_answers: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema
      .alterTable('clones')
      .addColumn('auto_accept', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
    /** review: a result to look at; answer: a question the agent asked. */
    await db.schema
      .alterTable('clone_reviews')
      .addColumn('kind', 'text', (c) => c.notNull().defaultTo('review'))
      .execute();
    await db.schema
      .alterTable('clone_reviews')
      .addColumn('question', 'text', (c) => c.notNull().defaultTo(''))
      .execute();
    await db.schema
      .alterTable('clone_reviews')
      .addColumn('confident', 'integer', (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('clone_reviews').dropColumn('confident').execute();
    await db.schema.alterTable('clone_reviews').dropColumn('question').execute();
    await db.schema.alterTable('clone_reviews').dropColumn('kind').execute();
    await db.schema.alterTable('clones').dropColumn('auto_accept').execute();
  },
};
