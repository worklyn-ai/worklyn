import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/** Built-in agents' first Max turns, and what replaces them: [role, before, after]. */
const RAISED = [
  ['manager', 30, 60],
  ['architect', 40, 150],
  ['backend', 80, 200],
  ['frontend', 80, 200],
  ['qa', 40, 150],
] as const;

interface Tables {
  agent_definitions: { role: string; custom: number; max_turns: number };
}

// More room for the built-in agents (D203): ordinary tasks ran into the first limits. Only
// agents still on them are raised; a number someone chose stays.
export const m0050_more_turns: Migration = {
  async up(db: Kysely<unknown>) {
    for (const [role, before, after] of RAISED) {
      await (db as Kysely<Tables>)
        .updateTable('agent_definitions')
        .set({ max_turns: after })
        .where('custom', '=', 0)
        .where('role', '=', role)
        .where('max_turns', '=', before)
        .execute();
    }
  },
  // Which agents were raised isn't recorded, and more turns do no harm to an older Worklyn.
  async down() {},
};
