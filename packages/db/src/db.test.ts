import { sql, type Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import {
  connect,
  migrateToLatest,
  NewerDatabaseError,
  type DbConfig,
  type DbHandle,
} from './index.js';
import { m0050_more_turns } from './migrations/0050_more_turns.js';

// SQLite always; PostgreSQL when WORKLYN_TEST_PG_URL is set (CI provides it).
const configs: [string, DbConfig][] = [['sqlite', { type: 'sqlite', file: ':memory:' }]];
const pgUrl = process.env.WORKLYN_TEST_PG_URL;
if (pgUrl) configs.push(['postgres', { type: 'postgres', url: pgUrl }]);

describe.each(configs)('database (%s)', (name, config) => {
  let handle: DbHandle;

  afterEach(async () => {
    // Start each test from an empty database: every table, however many migrations add.
    if (name === 'postgres') {
      await sql`drop schema public cascade`.execute(handle.db);
      await sql`create schema public`.execute(handle.db);
    }
    await handle.destroy();
  });

  it('migrates and round-trips a project, idempotently', async () => {
    handle = connect(config);
    expect(await migrateToLatest(handle.db)).toEqual([
      '0001_init',
      '0002_execution',
      '0003_goals',
      '0004_review_loop',
      '0005_flow',
      '0006_harness',
      '0007_project_agents',
      '0008_plugins',
      '0009_team',
      '0010_pull_requests',
      '0011_personal_accounts',
      '0012_worker_owners',
      '0013_chat',
      '0014_memories',
      '0015_attachments',
      '0016_agent_studio',
      '0017_task_pull_requests',
      '0018_git_providers',
      '0019_flow_write',
      '0020_own_machine',
      '0021_list_indexes',
      '0022_goal_auto_merge',
      '0023_connectors',
      '0024_user_avatar',
      '0025_ai_engines',
      '0026_conversation_purpose',
      '0027_project_choices',
      '0028_quick_tasks',
      '0029_audit_subject',
      '0030_automations',
      '0031_automation_agents',
      '0032_flow_changes',
      '0033_connector_accounts',
      '0034_automation_events',
      '0035_flows',
      '0036_telegram',
      '0037_project_folders',
      '0038_project_scripts',
      '0039_access_tokens',
      '0040_project_secrets',
      '0041_task_notes',
      '0042_share_links',
      '0043_plan_first',
      '0044_project_references',
      '0045_reference_only',
      '0046_chat_changes',
      '0047_assign_and_brief',
      '0048_shadow_clone',
      '0049_clone_answers',
      '0050_more_turns',
      '0051_project_access',
      '0052_requests',
      '0053_request_drafts',
      '0054_request_people',
      '0055_request_needs',
      '0056_business_messages',
      '0057_clients',
      '0058_request_edits',
      '0059_base_branch',
      '0060_follow_ups',
      '0061_start_branch',
      '0062_business_first',
      '0063_project_knowledge',
      '0064_project_logo',
      '0065_password_resets',
      '0066_request_assign',
      '0067_project_kits',
      '0068_faster_lists',
      '0069_finished_means_it_works',
      '0070_request_links',
    ]);
    expect(await migrateToLatest(handle.db)).toEqual([]);

    const now = new Date().toISOString();
    await handle.db
      .insertInto('organizations')
      .values({ id: 'org1', name: 'Acme', created_at: now })
      .execute();
    await handle.db
      .insertInto('projects')
      .values({
        id: 'p1',
        organization_id: 'org1',
        name: 'Web',
        description: '',
        repo_url: 'https://github.com/acme/web.git',
        default_branch: 'main',
        push_policy: 'ask',
        flow_project_id: null,
        created_at: now,
        updated_at: now,
      })
      .execute();

    const project = await handle.db
      .selectFrom('projects')
      .selectAll()
      .where('id', '=', 'p1')
      .executeTakeFirstOrThrow();
    expect(project).toMatchObject({ name: 'Web', push_policy: 'ask', flow_project_id: null });
  });

  it('refuses a database a newer Worklyn changed, and says which changes (D178)', async () => {
    handle = connect(config);
    await migrateToLatest(handle.db);
    await sql`insert into kysely_migration (name, timestamp) values ('9999_from_the_future', '2030-01-01T00:00:00.000Z')`.execute(
      handle.db,
    );
    const err = await migrateToLatest(handle.db).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NewerDatabaseError);
    expect((err as NewerDatabaseError).unknown).toEqual(['9999_from_the_future']);
  });

  it('gives built-in agents more turns, but keeps a number someone chose', async () => {
    handle = connect(config);
    await migrateToLatest(handle.db);
    const now = new Date().toISOString();
    await handle.db
      .insertInto('organizations')
      .values({ id: 'org1', name: 'Acme', created_at: now })
      .execute();
    const agent = (id: string, role: 'backend' | 'frontend' | 'qa', turns: number, custom = 0) => ({
      id,
      organization_id: 'org1',
      role,
      name: id,
      description: '',
      instructions: 'x',
      allowed_tools: '[]',
      max_turns: turns,
      runtime: 'claude-code' as const,
      custom,
      created_at: now,
      updated_at: now,
    });
    await handle.db
      .insertInto('agent_definitions')
      .values([
        agent('untouched', 'backend', 80),
        agent('chosen', 'frontend', 120),
        agent('custom', 'qa', 40, 1),
      ])
      .execute();
    await m0050_more_turns.up(handle.db as unknown as Kysely<unknown>);
    const rows = await handle.db
      .selectFrom('agent_definitions')
      .select(['id', 'max_turns'])
      .orderBy('id')
      .execute();
    expect(Object.fromEntries(rows.map((r) => [r.id, r.max_turns]))).toEqual({
      untouched: 200,
      chosen: 120,
      custom: 40,
    });
  });

  it('enforces unique project names per organization', async () => {
    handle = connect(config);
    await migrateToLatest(handle.db);
    const now = new Date().toISOString();
    await handle.db
      .insertInto('organizations')
      .values({ id: 'org1', name: 'Acme', created_at: now })
      .execute();
    const row = (id: string) => ({
      id,
      organization_id: 'org1',
      name: 'Same',
      description: '',
      repo_url: 'https://x/y.git',
      default_branch: 'main',
      push_policy: 'ask' as const,
      flow_project_id: null,
      created_at: now,
      updated_at: now,
    });
    await handle.db.insertInto('projects').values(row('a')).execute();
    await expect(handle.db.insertInto('projects').values(row('b')).execute()).rejects.toThrow();
  });
});
