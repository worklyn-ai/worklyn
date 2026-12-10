import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

const BASE = [
  'id',
  'organization_id',
  'role',
  'name',
  'description',
  'instructions',
  'allowed_tools',
  'max_turns',
  'runtime',
  'created_at',
  'updated_at',
];

/** agent_definitions with the base columns, created under `name` (no per-role constraint). */
function createBase(db: Kysely<unknown>, name: string) {
  return db.schema
    .createTable(name)
    .addColumn('id', 'text', (c) => c.primaryKey())
    .addColumn('organization_id', 'text', (c) =>
      c.notNull().references('organizations.id').onDelete('cascade'),
    )
    .addColumn('role', 'text', (c) => c.notNull())
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('description', 'text', (c) => c.notNull())
    .addColumn('instructions', 'text', (c) => c.notNull())
    .addColumn('allowed_tools', 'text', (c) => c.notNull())
    .addColumn('max_turns', 'integer', (c) => c.notNull())
    .addColumn('runtime', 'text', (c) => c.notNull())
    .addColumn('created_at', 'text', (c) => c.notNull())
    .addColumn('updated_at', 'text', (c) => c.notNull());
}

async function copyInto(db: Kysely<unknown>, from: string, to: string) {
  const cols = sql.join(BASE.map((c) => sql.ref(c)));
  await sql`insert into ${sql.table(to)} (${cols}) select ${cols} from ${sql.table(from)}`.execute(
    db,
  );
}

// Agent studio (D73): custom agents on top of a work role, with their own look, model and
// thinking. Built-in agents stay one per role; custom agents can share a role, so the table
// is rebuilt without the old (organization, role) constraint (SQLite can't drop it in place).
export const m0016_agent_studio: Migration = {
  async up(db: Kysely<unknown>) {
    await createBase(db, 'agent_definitions_next')
      .addColumn('custom', 'integer', (c) => c.notNull().defaultTo(0))
      /** Short handle the Manager uses to pick a custom agent in a plan. */
      .addColumn('slug', 'text')
      /** JSON { body, color }: which robot and its colour. */
      .addColumn('look', 'text')
      /** Face photo as a small data URL. */
      .addColumn('photo', 'text')
      /** Claude model alias (opus, sonnet, haiku); null = the machine's default. */
      .addColumn('model', 'text')
      .addColumn('thinking', 'text', (c) => c.notNull().defaultTo('normal'))
      .execute();
    await copyInto(db, 'agent_definitions', 'agent_definitions_next');
    await db.schema.dropTable('agent_definitions').execute();
    await db.schema.alterTable('agent_definitions_next').renameTo('agent_definitions').execute();
    await db.schema
      .createIndex('agent_definitions_builtin_role')
      .unique()
      .on('agent_definitions')
      .columns(['organization_id', 'role'])
      .where(sql.ref('custom'), '=', 0)
      .execute();

    /** The custom agent doing this task; null = the role's built-in agent. */
    await db.schema.alterTable('tasks').addColumn('agent_id', 'text').execute();
  },
  async down(db: Kysely<unknown>) {
    await db.schema.alterTable('tasks').dropColumn('agent_id').execute();
    await sql`delete from agent_definitions where custom = 1`.execute(db);
    await createBase(db, 'agent_definitions_prev')
      .addUniqueConstraint('agent_definitions_org_role_unique', ['organization_id', 'role'])
      .execute();
    await copyInto(db, 'agent_definitions', 'agent_definitions_prev');
    await db.schema.dropTable('agent_definitions').execute();
    await db.schema.alterTable('agent_definitions_prev').renameTo('agent_definitions').execute();
  },
};
