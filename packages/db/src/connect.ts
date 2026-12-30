import { Kysely, PostgresDialect, SqliteDialect, sql } from 'kysely';
import { Migrator, type MigrationProvider } from 'kysely/migration';
import pg from 'pg';
import { m0001_init } from './migrations/0001_init.js';
import { m0002_execution } from './migrations/0002_execution.js';
import { m0003_goals } from './migrations/0003_goals.js';
import { m0004_review_loop } from './migrations/0004_review_loop.js';
import { m0005_flow } from './migrations/0005_flow.js';
import { m0006_harness } from './migrations/0006_harness.js';
import { m0007_project_agents } from './migrations/0007_project_agents.js';
import { m0008_plugins } from './migrations/0008_plugins.js';
import { m0009_team } from './migrations/0009_team.js';
import { m0010_pull_requests } from './migrations/0010_pull_requests.js';
import { m0011_personal_accounts } from './migrations/0011_personal_accounts.js';
import { m0012_worker_owners } from './migrations/0012_worker_owners.js';
import { m0013_chat } from './migrations/0013_chat.js';
import { m0014_memories } from './migrations/0014_memories.js';
import { m0015_attachments } from './migrations/0015_attachments.js';
import { m0016_agent_studio } from './migrations/0016_agent_studio.js';
import { m0017_task_pull_requests } from './migrations/0017_task_pull_requests.js';
import { m0018_git_providers } from './migrations/0018_git_providers.js';
import { m0019_flow_write } from './migrations/0019_flow_write.js';
import { m0020_own_machine } from './migrations/0020_own_machine.js';
import { m0021_list_indexes } from './migrations/0021_list_indexes.js';
import { m0022_goal_auto_merge } from './migrations/0022_goal_auto_merge.js';
import { m0023_connectors } from './migrations/0023_connectors.js';
import { m0024_user_avatar } from './migrations/0024_user_avatar.js';
import { m0025_ai_engines } from './migrations/0025_ai_engines.js';
import { m0026_conversation_purpose } from './migrations/0026_conversation_purpose.js';
import { m0027_project_choices } from './migrations/0027_project_choices.js';
import { m0028_quick_tasks } from './migrations/0028_quick_tasks.js';
import { m0029_audit_subject } from './migrations/0029_audit_subject.js';
import { m0030_automations } from './migrations/0030_automations.js';
import { m0031_automation_agents } from './migrations/0031_automation_agents.js';
import { m0032_flow_changes } from './migrations/0032_flow_changes.js';
import { m0033_connector_accounts } from './migrations/0033_connector_accounts.js';
import { m0034_automation_events } from './migrations/0034_automation_events.js';
import { m0035_flows } from './migrations/0035_flows.js';
import { m0036_telegram } from './migrations/0036_telegram.js';
import { m0037_project_folders } from './migrations/0037_project_folders.js';
import { m0038_project_scripts } from './migrations/0038_project_scripts.js';
import { m0039_access_tokens } from './migrations/0039_access_tokens.js';
import { m0040_project_secrets } from './migrations/0040_project_secrets.js';
import { m0041_task_notes } from './migrations/0041_task_notes.js';
import { m0042_share_links } from './migrations/0042_share_links.js';
import { m0043_plan_first } from './migrations/0043_plan_first.js';
import { m0044_project_references } from './migrations/0044_project_references.js';
import { m0045_reference_only } from './migrations/0045_reference_only.js';
import { m0046_chat_changes } from './migrations/0046_chat_changes.js';
import { m0047_assign_and_brief } from './migrations/0047_assign_and_brief.js';
import { m0048_shadow_clone } from './migrations/0048_shadow_clone.js';
import { m0049_clone_answers } from './migrations/0049_clone_answers.js';
import { m0050_more_turns } from './migrations/0050_more_turns.js';
import { m0051_project_access } from './migrations/0051_project_access.js';
import { m0052_requests } from './migrations/0052_requests.js';
import { m0053_request_drafts } from './migrations/0053_request_drafts.js';
import { m0054_request_people } from './migrations/0054_request_people.js';
import { m0055_request_needs } from './migrations/0055_request_needs.js';
import { m0056_business_messages } from './migrations/0056_business_messages.js';
import { m0057_clients } from './migrations/0057_clients.js';
import { m0058_request_edits } from './migrations/0058_request_edits.js';
import { m0059_base_branch } from './migrations/0059_base_branch.js';
import { m0060_follow_ups } from './migrations/0060_follow_ups.js';
import { m0061_start_branch } from './migrations/0061_start_branch.js';
import { m0062_business_first } from './migrations/0062_business_first.js';
import { m0063_project_knowledge } from './migrations/0063_project_knowledge.js';
import { m0064_project_logo } from './migrations/0064_project_logo.js';
import { m0065_password_resets } from './migrations/0065_password_resets.js';
import { m0066_request_assign } from './migrations/0066_request_assign.js';
import { m0067_project_kits } from './migrations/0067_project_kits.js';
import { m0068_faster_lists } from './migrations/0068_faster_lists.js';
import { m0069_finished_means_it_works } from './migrations/0069_finished_means_it_works.js';
import { m0070_request_links } from './migrations/0070_request_links.js';
import { NodeSqliteDatabase } from './node-sqlite.js';
import type { Database } from './schema.js';

export type DbConfig = { type: 'sqlite'; file: string } | { type: 'postgres'; url: string };

export interface DbHandle {
  db: Kysely<Database>;
  dialect: DbConfig['type'];
  destroy: () => Promise<void>;
}

export function connect(config: DbConfig): DbHandle {
  const dialect =
    config.type === 'sqlite'
      ? new SqliteDialect({ database: new NodeSqliteDatabase(config.file) })
      : new PostgresDialect({ pool: new pg.Pool({ connectionString: config.url, max: 10 }) });
  const db = new Kysely<Database>({ dialect });
  return { db, dialect: config.type, destroy: () => db.destroy() };
}

/** All migrations, in order. Keys sort lexically, so keep the numeric prefix. */
const MIGRATIONS = {
  '0001_init': m0001_init,
  '0002_execution': m0002_execution,
  '0003_goals': m0003_goals,
  '0004_review_loop': m0004_review_loop,
  '0005_flow': m0005_flow,
  '0006_harness': m0006_harness,
  '0007_project_agents': m0007_project_agents,
  '0008_plugins': m0008_plugins,
  '0009_team': m0009_team,
  '0010_pull_requests': m0010_pull_requests,
  '0011_personal_accounts': m0011_personal_accounts,
  '0012_worker_owners': m0012_worker_owners,
  '0013_chat': m0013_chat,
  '0014_memories': m0014_memories,
  '0015_attachments': m0015_attachments,
  '0016_agent_studio': m0016_agent_studio,
  '0017_task_pull_requests': m0017_task_pull_requests,
  '0018_git_providers': m0018_git_providers,
  '0019_flow_write': m0019_flow_write,
  '0020_own_machine': m0020_own_machine,
  '0021_list_indexes': m0021_list_indexes,
  '0022_goal_auto_merge': m0022_goal_auto_merge,
  '0023_connectors': m0023_connectors,
  '0024_user_avatar': m0024_user_avatar,
  '0025_ai_engines': m0025_ai_engines,
  '0026_conversation_purpose': m0026_conversation_purpose,
  '0027_project_choices': m0027_project_choices,
  '0028_quick_tasks': m0028_quick_tasks,
  '0029_audit_subject': m0029_audit_subject,
  '0030_automations': m0030_automations,
  '0031_automation_agents': m0031_automation_agents,
  '0032_flow_changes': m0032_flow_changes,
  '0033_connector_accounts': m0033_connector_accounts,
  '0034_automation_events': m0034_automation_events,
  '0035_flows': m0035_flows,
  '0036_telegram': m0036_telegram,
  '0037_project_folders': m0037_project_folders,
  '0038_project_scripts': m0038_project_scripts,
  '0039_access_tokens': m0039_access_tokens,
  '0040_project_secrets': m0040_project_secrets,
  '0041_task_notes': m0041_task_notes,
  '0042_share_links': m0042_share_links,
  '0043_plan_first': m0043_plan_first,
  '0044_project_references': m0044_project_references,
  '0045_reference_only': m0045_reference_only,
  '0046_chat_changes': m0046_chat_changes,
  '0047_assign_and_brief': m0047_assign_and_brief,
  '0048_shadow_clone': m0048_shadow_clone,
  '0049_clone_answers': m0049_clone_answers,
  '0050_more_turns': m0050_more_turns,
  '0051_project_access': m0051_project_access,
  '0052_requests': m0052_requests,
  '0053_request_drafts': m0053_request_drafts,
  '0054_request_people': m0054_request_people,
  '0055_request_needs': m0055_request_needs,
  '0056_business_messages': m0056_business_messages,
  '0057_clients': m0057_clients,
  '0058_request_edits': m0058_request_edits,
  '0059_base_branch': m0059_base_branch,
  '0060_follow_ups': m0060_follow_ups,
  '0061_start_branch': m0061_start_branch,
  '0062_business_first': m0062_business_first,
  '0063_project_knowledge': m0063_project_knowledge,
  '0064_project_logo': m0064_project_logo,
  '0065_password_resets': m0065_password_resets,
  '0066_request_assign': m0066_request_assign,
  '0067_project_kits': m0067_project_kits,
  '0068_faster_lists': m0068_faster_lists,
  '0069_finished_means_it_works': m0069_finished_means_it_works,
  '0070_request_links': m0070_request_links,
};

const provider: MigrationProvider = {
  getMigrations: async () => MIGRATIONS,
};

/**
 * The database was last used by a newer Worklyn (D178): it has schema changes this version
 * doesn't know, so this version must not run on it.
 */
export class NewerDatabaseError extends Error {
  constructor(readonly unknown: string[]) {
    super(`The database has changes from a newer Worklyn: ${unknown.join(', ')}`);
    this.name = 'NewerDatabaseError';
  }
}

/** Schema changes the database has that this version doesn't know. */
async function unknownMigrations(db: Kysely<Database>): Promise<string[]> {
  const tables = await db.introspection.getTables({ withInternalKyselyTables: true });
  if (!tables.some((t) => t.name === 'kysely_migration')) return [];
  const { rows } = await sql<{ name: string }>`select name from kysely_migration`.execute(db);
  return rows.map((r) => r.name).filter((name) => !Object.hasOwn(MIGRATIONS, name));
}

/** Bring the schema up to date. Throws if any migration fails, or if it is from a newer Worklyn. */
export async function migrateToLatest(db: Kysely<Database>): Promise<string[]> {
  const unknown = await unknownMigrations(db);
  if (unknown.length) throw new NewerDatabaseError(unknown);
  const migrator = new Migrator({ db, provider });
  const { error, results } = await migrator.migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error(String(error));
  return (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName);
}
