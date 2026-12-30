import type { Generated, Insertable, Selectable, Updateable } from 'kysely';

/*
 * Portable schema conventions (same code on SQLite and PostgreSQL):
 * - ids are text UUIDs generated in the application
 * - timestamps are ISO-8601 text
 * - JSON is stored as text
 * - every organization-owned table has organization_id
 */

export interface OrganizationsTable {
  id: string;
  name: string;
  /** The workspace's coding AI and model (D96); null engine = automatic. */
  ai_engine: string | null;
  ai_model: string | null;
  /** Run quick tasks on the AI's fastest model when no model is chosen (D107). */
  quick_fast: Generated<number>;
  /** Agents' work tasks may make changes in Flow (D112). */
  flow_write: Generated<number>;
  /** Changes from chat (D169): 'auto', 'suggest' or 'direct'. */
  chat_changes: Generated<string>;
  /** Messages a Business person may send the AI in 24 hours (D223); null: no limit. */
  business_messages: Generated<number | null>;
  /** Who gets a client's request first (D230): 'developers' or 'business'. */
  client_requests: Generated<string>;
  /** Who handles a request (D253): 'suggest', 'auto' or 'anyone'. */
  request_assign: Generated<string>;
  created_at: string;
}

export interface UsersTable {
  id: string;
  organization_id: string;
  email: string;
  name: string;
  password_hash: string;
  /**
   * 'business' (D218): asks for work and tries it, but never sees code. 'client' (D224): the
   * same from outside the team, without the AI, and only for their own company.
   */
  role: 'owner' | 'member' | 'business' | 'client';
  /** A client's company (D224); null: the team. */
  client_id: Generated<string | null>;
  /** 1 (D218): a member may review requests; a Business person may approve large ones. */
  can_decide: Generated<number>;
  /** Profile photo file under <dataDir>/avatars, or null (D93). */
  avatar_id: string | null;
  /** 1: opens every project (D217); 0: only those in project_members. Owners open all. */
  all_projects: Generated<number>;
  /** News about their requests (D220): 'all', or 'needs' for only what waits for them. */
  request_news: Generated<string>;
  /** The language the AI answers their requests in; null: the one they write in. */
  ai_language: Generated<string | null>;
  created_at: string;
  updated_at: string;
}

/** The projects a person with only some of them can open (D217). */
export interface ProjectMembersTable {
  user_id: string;
  project_id: string;
}

/** A company outside the team whose people ask for work (D224). */
export interface ClientsTable {
  id: string;
  organization_id: string;
  name: string;
  created_at: string;
}

export interface AttachmentsTable {
  id: string;
  organization_id: string;
  name: string;
  mime: string;
  size: number;
  created_by: string | null;
  created_at: string;
}

export interface MemoriesTable {
  id: string;
  organization_id: string;
  project_id: string;
  kind: 'convention' | 'decision' | 'gotcha' | 'preference' | 'fact';
  text: string;
  status: 'active' | 'suggested';
  source: 'manual' | 'agent' | 'review';
  source_task_id: string | null;
  pinned: Generated<number>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConversationsTable {
  id: string;
  organization_id: string;
  project_id: string;
  task_id: string | null;
  title: string;
  /** Coding AI and model (D96); null = decided by the level above. */
  engine: string | null;
  model: string | null;
  /**
   * 'chat'; 'agent' or 'automation' for drafting one with the AI (D100, D110); 'request' for
   * asking for work in plain words (D218).
   */
  purpose: Generated<string>;
  /** The request a developer talks through here (D220). */
  request_id: Generated<string | null>;
  /** The app whose UI kit is made here (D254). */
  kit_app: Generated<string | null>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessagesTable {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  kind: 'text' | 'task_created' | 'goal_created' | 'rework' | 'task_result' | 'goal_result';
  content: string;
  author_id: string | null;
  task_id: string | null;
  status: 'pending' | 'done' | 'failed';
  error: string | null;
  proposal: string | null;
  proposal_result: string | null;
  /** JSON array of attachment ids (D71). */
  attachments: string | null;
  created_at: string;
}

/** Work asked for by people who don't build (D218). */
export interface RequestsTable {
  id: string;
  /** The company it came from (D224); null: the team. */
  client_id: Generated<string | null>;
  organization_id: string;
  project_id: string;
  number: number;
  kind: string;
  title: string;
  why: string;
  /** JSON array of strings. */
  done_when: string;
  due: string | null;
  /** The deadline as a date, YYYY-MM-DD (D220). */
  due_on: Generated<string | null>;
  size: string;
  sensitive: Generated<number>;
  /** JSON, for developers only. */
  dev_notes: string;
  status: string;
  try_note: Generated<string>;
  /** JSON array of attachment ids. */
  attachments: Generated<string>;
  /** JSON array of web addresses (D267); null: none. */
  links: Generated<string | null>;
  conversation_id: string | null;
  created_by: string | null;
  /** Who handles it; before it is accepted, who it was given to (D253). */
  accepted_by: Generated<string | null>;
  /** Who accepted it: they can't approve it as well. */
  reviewed_by: Generated<string | null>;
  /** The owners were told that nobody answered. */
  reminded_at: Generated<string | null>;
  goal_id: Generated<string | null>;
  task_id: Generated<string | null>;
  work_done_at: Generated<string | null>;
  /** The confirmed draft it was sent with (D219). */
  draft_id: Generated<string | null>;
  /** Parts of one big need share this (D221). */
  need_id: Generated<string | null>;
  need_title: Generated<string | null>;
  need_part: Generated<number | null>;
  /** The finished request this fixes or changes (D227). */
  follows_id: Generated<string | null>;
  /** 1 while Business looks at a client's request and members don't see it yet (D230). */
  with_business: Generated<number>;
  created_at: string;
  updated_at: string;
}

/** "I need this too" (D221). */
export interface RequestSupportersTable {
  request_id: string;
  user_id: string;
  created_at: string;
}

export interface RequestEventsTable {
  id: string;
  request_id: string;
  kind: string;
  /** Null: Worklyn itself. */
  actor_id: string | null;
  text: Generated<string>;
  /** JSON array of attachment ids. */
  attachments: Generated<string | null>;
  /** 1: only the team reads it, not the client (D224). */
  internal: Generated<number>;
  /** When whoever wrote it corrected it, or took it back (D225). */
  edited_at: Generated<string | null>;
  removed_at: Generated<string | null>;
  created_at: string;
}

/** Developers who help the one who took a request (D222). */
export type RequestHelpersTable = RequestSupportersTable;

/** What a request asks for, drawn by the AI (D219). */
export interface RequestDraftsTable {
  id: string;
  organization_id: string;
  project_id: string;
  conversation_id: string | null;
  message_id: string | null;
  version: number;
  title: string;
  device: string;
  html: string;
  confirmed_at: Generated<string | null>;
  created_at: string;
}

/** The UI kit of one app of a project (D254). */
export interface ProjectKitsTable {
  id: string;
  organization_id: string;
  project_id: string;
  app: string;
  title: string;
  library: string;
  device: string;
  html: string;
  files: string;
  pictures: string;
  conversation_id: string | null;
  created_at: string;
  approved_at: Generated<string | null>;
  approved_by: Generated<string | null>;
}

/** A project's logo or font as its drawings show it (D254). */
export interface DrawingAssetsTable {
  id: string;
  organization_id: string;
  mime: string;
  /** base64 */
  data: string;
  created_at: string;
}

export interface UserConnectionsTable {
  user_id: string;
  organization_id: string;
  /** "github" = the person's git account (any provider, D80). */
  kind: 'flow' | 'github';
  /** Git provider (D80): github | gitlab | gitea | local; null = github. */
  provider: string | null;
  url: string | null;
  account: string | null;
  external_id: string | null;
  secret: string;
  last_error: string | null;
  last_sync_at: string | null;
  updated_at: string;
}

export interface InvitesTable {
  id: string;
  organization_id: string;
  token_hash: string;
  role: 'owner' | 'member' | 'business' | 'client';
  /** The company a client joins (D224). */
  client_id: Generated<string | null>;
  created_by: string | null;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
  /** JSON array of project ids they will open (D217); null: all. */
  project_ids: Generated<string | null>;
  created_at: string;
}

/** A link to choose a new password (D250). */
export interface PasswordResetsTable {
  /** sha256 of the token; the raw token is only in the link. */
  token_hash: string;
  user_id: string;
  /** The owner who made it; null: made on the computer that runs Worklyn. */
  created_by: string | null;
  created_at: string;
  expires_at: string;
}

export interface SessionsTable {
  /** sha256 of the session token; the raw token only lives in the cookie. */
  id: string;
  user_id: string;
  created_at: string;
  expires_at: string;
}

export type PushPolicy = 'never' | 'ask' | 'auto';

export interface ProjectsTable {
  id: string;
  organization_id: string;
  name: string;
  description: string;
  repo_url: string;
  default_branch: string;
  push_policy: PushPolicy;
  flow_project_id: string | null;
  /** 0 or 1. */
  harness_enabled: Generated<number>;
  /** JSON array of approved MCP server names. */
  harness_mcp_servers: Generated<string>;
  /** JSON array of required Claude Code plugins (name or name@marketplace). */
  harness_plugins: Generated<string>;
  /** Reference projects (D163): JSON array of project ids agents may read; null = none. */
  reference_ids: string | null;
  /** Only read by other projects' agents (D164): kept out of every place where work starts. */
  reference_only: Generated<number>;
  /** Default AI and model for the project's work (D103); null = the workspace's. */
  ai_engine: string | null;
  ai_model: string | null;
  /** JSON arrays (D103): connectors its agents may use, machines that may run it; null = all. */
  connector_ids: string | null;
  worker_ids: string | null;
  /** Approved commands from worklyn.json (D144), JSON; null = none. */
  scripts: string | null;
  /** The team's short brand guide (D248), JSON; null = none. */
  brand: string | null;
  /** What the AI wrote down after reading the whole project (D248), and when. */
  study: string | null;
  study_at: string | null;
  /** Its logo's file id (D249); null = initials. */
  logo_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectAgentsTable {
  id: string;
  organization_id: string;
  project_id: string;
  role: string;
  source_path: string;
  name: string;
  description: string;
  instructions: string;
  tools: string | null;
  mode: string;
  use_tools: Generated<number>;
  created_at: string;
  updated_at: string;
}

export interface AgentDefinitionsTable {
  id: string;
  organization_id: string;
  role: string;
  name: string;
  description: string;
  instructions: string;
  /** JSON array of Claude Code tool names. */
  allowed_tools: string;
  max_turns: number;
  runtime: 'claude-code';
  custom: Generated<number>;
  slug: string | null;
  look: string | null;
  photo: string | null;
  /** Which coding AI does this agent's work (D96); null = the workspace's. */
  engine: string | null;
  model: string | null;
  thinking: Generated<string>;
  /** Replaced by organizations.flow_write (D112); kept so older databases still load. */
  flow_write: Generated<number>;
  created_at: string;
  updated_at: string;
}

export interface AuditLogsTable {
  id: string;
  organization_id: string;
  actor_type: 'user' | 'system';
  actor_id: string | null;
  action: string;
  subject_type: string;
  subject_id: string | null;
  /** JSON object with details. */
  data: string;
  created_at: string;
}

export interface WorkersTable {
  id: string;
  organization_id: string;
  name: string;
  kind: 'local' | 'remote';
  /** sha256 of the worker credential. */
  token_hash: string;
  os: string | null;
  claude_version: string | null;
  max_concurrency: number;
  /** JSON array of installed Claude Code plugin keys (name@marketplace). */
  plugins: Generated<string>;
  /** JSON array of the coding AIs installed, [{ id, version }] (D96). */
  engines: Generated<string>;
  /** The person this machine belongs to (D68); null = shared. */
  owner_user_id: string | null;
  /** Only runs work its owner asked for (D82). */
  only_owner: Generated<number>;
  last_seen_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TasksTable {
  id: string;
  organization_id: string;
  project_id: string;
  role: string;
  title: string;
  description: string;
  status: string;
  branch: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  goal_id: string | null;
  kind: 'work' | 'plan' | 'chat' | 'check';
  task_key: string | null;
  /** The check whose findings this task repairs (D261). */
  fixes_task_id: Generated<string | null>;
  /** JSON array of task keys. */
  depends_on: string;
  /** JSON array of strings. */
  acceptance_criteria: string;
  flow_task_id: string | null;
  flow_post_id: string | null;
  /** Last status written to Flow. */
  flow_status: string | null;
  flow_error: string | null;
  flow_commented_attempt: number | null;
  /** Whose Flow account created the task in Flow (user id), or null for the workspace. */
  flow_via: string | null;
  /** JSON array of attachment ids given to the agent (D71). */
  /** Custom agent doing the task (D73); null = the role's built-in agent. */
  agent_id: string | null;
  /** Pull request opened for a single task (D77). */
  pr_url: string | null;
  attachments: string | null;
  /** Coding AI and model (D96); null = decided by the level above. */
  engine: string | null;
  model: string | null;
  /** A small task (D107): may run on the AI's fastest model. */
  quick: Generated<number>;
  /** The automation that started it (D110): queued behind people's work. */
  automation_id: string | null;
  /** The teammate whose machine and AI account run it (D183); null = the goal's, else whoever asked. */
  assignee_id: Generated<string | null>;
  /** Outside a goal: the branch it starts from and goes back into (D226); null = the default. */
  base_branch: Generated<string | null>;
  /** Earlier work that is in it from the start (D228): that work's branch. */
  start_branch: Generated<string | null>;
}

export interface AutomationsTable {
  id: string;
  organization_id: string;
  project_id: string;
  name: string;
  enabled: number;
  /** JSON AutomationSchedule, or null for Run now only. */
  schedule: string | null;
  /** JSON AutomationCheck, or null. */
  check_step: string | null;
  /** JSON AutomationAction. */
  action: string;
  notify: string;
  skip_if_unchanged: number;
  max_runs_per_day: number;
  /** JSON AI choice (D111), or null. */
  ai: string | null;
  time_limit_minutes: Generated<number>;
  /** JSON event that starts it (D115), or null. */
  event: string | null;
  /** What it last saw, e.g. the main branch commit. */
  event_state: string | null;
  /** The webhook signing secret, encrypted. */
  webhook_secret: string | null;
  /** JSON flow steps (D116), or null for the simple form. */
  flow: string | null;
  next_run_at: string | null;
  paused_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationRunsTable {
  id: string;
  organization_id: string;
  automation_id: string;
  status: string;
  trigger: string;
  note: string | null;
  head_sha: string | null;
  check_task_id: string | null;
  task_id: string | null;
  goal_id: string | null;
  conversation_id: string | null;
  /** What started it (D115): JSON { label, context }, or null. */
  event: string | null;
  /** Where a flow run is (D116): JSON, or null. */
  flow_state: string | null;
  started_at: string;
  ended_at: string | null;
}

export interface NotificationsTable {
  id: string;
  organization_id: string;
  user_id: string;
  tone: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface IntegrationsTable {
  organization_id: string;
  kind: 'flow';
  url: string;
  /** Encrypted access token. */
  secret: string;
  account: string | null;
  last_error: string | null;
  last_sync_at: string | null;
  updated_at: string;
}

/** A service's MCP server that agents can use (D92). */
export interface ConnectorsTable {
  id: string;
  organization_id: string;
  catalog_id: string;
  key: string;
  name: string;
  url: string;
  auth: 'oauth' | 'token' | 'none';
  /** Encrypted credential JSON (FlowCredential shape), or null for no sign-in. */
  secret: string | null;
  account: string | null;
  enabled: number;
  write: number;
  tool_count: number | null;
  last_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A person's own account in a connected service (D113). */
export interface ConnectorAccountsTable {
  connector_id: string;
  user_id: string;
  organization_id: string;
  auth: 'oauth' | 'token';
  /** Encrypted credential JSON or access token. */
  secret: string;
  account: string | null;
  last_error: string | null;
  updated_at: string;
}

/** A workspace's Telegram bot (D119). */
export interface TelegramBotsTable {
  organization_id: string;
  /** Encrypted. */
  token: string;
  username: string;
  update_offset: Generated<number>;
  last_error: string | null;
  connected_by: string | null;
  created_at: string;
}

/** A person's Telegram chat, linked with a one-time code (D119). */
export interface TelegramLinksTable {
  user_id: string;
  organization_id: string;
  chat_id: string | null;
  username: string | null;
  send: Generated<'all' | 'important' | 'none'>;
  code: string | null;
  code_expires_at: string | null;
  linked_at: string | null;
}

export interface GoalsTable {
  id: string;
  organization_id: string;
  project_id: string;
  title: string;
  prompt: string;
  status: string;
  branch: string;
  error: string | null;
  plan_task_id: string | null;
  created_by: string | null;
  /** Finished tasks merge into the goal branch by themselves (D85). */
  auto_merge: Generated<number>;
  /** Tokens it may use before it stops and asks (D263); null = no limit. */
  token_limit: Generated<number | null>;
  created_at: string;
  updated_at: string;
  shipped_at: string | null;
  ship_sha: string | null;
  pushed_at: string | null;
  pushed_ref: string | null;
  /** Pull request (or GitHub compare page) for a goal shipped as a PR. */
  pr_url: string | null;
  /** What was decided in chat before the goal started (D183); every task reads it. */
  brief: Generated<string>;
  /** The teammate whose machine and AI account run its tasks (D183); null = whoever asked. */
  assignee_id: Generated<string | null>;
  /** The branch it starts from and goes back into (D226); null = the project's default. */
  base_branch: Generated<string | null>;
  /** Earlier work that is in it from the start (D228): that work's branch. */
  start_branch: Generated<string | null>;
}

export interface PlansTable {
  id: string;
  goal_id: string;
  version: number;
  status: string;
  /** JSON Plan, or null when the Manager output was invalid. */
  plan: string | null;
  /** JSON array of validation errors. */
  errors: string;
  created_by: string | null;
  created_at: string;
}

export interface ExecutionsTable {
  id: string;
  organization_id: string;
  task_id: string;
  /** Run only on this person's machines (D83); null = any worker. */
  pinned_user_id: string | null;
  attempt: number;
  status: string;
  worker_id: string | null;
  lease_expires_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  exit_reason: string | null;
  summary: string | null;
  /** Decimal as text for portability. */
  cost_usd: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  head_sha: string | null;
  /** JSON array of { path, additions, deletions }. */
  changes: string;
  agent_state: string;
  created_at: string;
  feedback: string | null;
  /** Plan first (D155): this attempt only reads and proposes a plan. */
  plan_only: Generated<number>;
  sync_branch: string | null;
  /** Why a queued run has not started (e.g. no worker has a required plugin). */
  wait_reason: string | null;
  /** The AI and model that ran it (D96), set when it is handed to a worker. */
  engine: string | null;
  model: string | null;
  /** JSON TestRun: the project's tests after the work (D262); null = not run. */
  tests: Generated<string | null>;
}

export interface ExecutionEventsTable {
  execution_id: string;
  seq: number;
  /** JSON RuntimeEvent. */
  event: string;
  created_at: string;
}

/** Where a person has a project on their own computer (D134). */
export interface ProjectFoldersTable {
  user_id: string;
  project_id: string;
  folder: string;
  updated_at: string;
}

/** A personal access token for outside AI tools (D146); only its hash is kept. */
export interface AccessTokensTable {
  id: string;
  organization_id: string;
  user_id: string;
  name: string;
  token_hash: string;
  /** The first characters, to tell tokens apart. */
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}

/** A project secret (D147): the value is sealed with the server key. */
export interface ProjectSecretsTable {
  id: string;
  organization_id: string;
  project_id: string;
  name: string;
  value_sealed: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A note queued while an agent runs (D148); sent_at once it went with an attempt. */
export interface TaskNotesTable {
  id: string;
  organization_id: string;
  task_id: string;
  author_id: string | null;
  text: string;
  created_at: string;
  sent_at: string | null;
}

/** A read-only guest link to a task or goal (D150). */
export interface ShareLinksTable {
  id: string;
  organization_id: string;
  kind: 'task' | 'goal';
  subject_id: string;
  token_hash: string;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  views: Generated<number>;
}

/** A person's shadow clone (D185). */
export interface ClonesTable {
  user_id: string;
  organization_id: string;
  mode: Generated<string>;
  profile: Generated<string>;
  learned: Generated<string>;
  compared: Generated<number>;
  agreed: Generated<number>;
  auto_accept: Generated<number>;
  created_at: string;
  updated_at: string;
}

/** One clone review of a task attempt, and what the person then decided (D185). */
export interface CloneReviewsTable {
  id: string;
  organization_id: string;
  task_id: string;
  attempt: number;
  user_id: string;
  run_task_id: string;
  status: Generated<string>;
  verdict: string | null;
  reason: Generated<string>;
  feedback: Generated<string>;
  acted: Generated<number>;
  human_verdict: string | null;
  agreed: number | null;
  kind: Generated<string>;
  question: Generated<string>;
  confident: Generated<number>;
  created_at: string;
}

export interface Database {
  clones: ClonesTable;
  clone_reviews: CloneReviewsTable;
  share_links: ShareLinksTable;
  task_notes: TaskNotesTable;
  project_secrets: ProjectSecretsTable;
  organizations: OrganizationsTable;
  users: UsersTable;
  sessions: SessionsTable;
  access_tokens: AccessTokensTable;
  projects: ProjectsTable;
  agent_definitions: AgentDefinitionsTable;
  project_agents: ProjectAgentsTable;
  invites: InvitesTable;
  password_resets: PasswordResetsTable;
  project_members: ProjectMembersTable;
  clients: ClientsTable;
  requests: RequestsTable;
  request_events: RequestEventsTable;
  request_supporters: RequestSupportersTable;
  request_helpers: RequestHelpersTable;
  request_drafts: RequestDraftsTable;
  project_kits: ProjectKitsTable;
  drawing_assets: DrawingAssetsTable;
  user_connections: UserConnectionsTable;
  conversations: ConversationsTable;
  memories: MemoriesTable;
  attachments: AttachmentsTable;
  messages: MessagesTable;
  audit_logs: AuditLogsTable;
  workers: WorkersTable;
  tasks: TasksTable;
  executions: ExecutionsTable;
  execution_events: ExecutionEventsTable;
  goals: GoalsTable;
  plans: PlansTable;
  integrations: IntegrationsTable;
  connectors: ConnectorsTable;
  connector_accounts: ConnectorAccountsTable;
  telegram_bots: TelegramBotsTable;
  telegram_links: TelegramLinksTable;
  project_folders: ProjectFoldersTable;
  automations: AutomationsTable;
  automation_runs: AutomationRunsTable;
  notifications: NotificationsTable;
}

export type WorkerRow = Selectable<WorkersTable>;
export type TaskRow = Selectable<TasksTable>;
export type ExecutionRow = Selectable<ExecutionsTable>;
export type RequestRow = Selectable<RequestsTable>;
export type GoalRow = Selectable<GoalsTable>;
export type ProjectAgentRow = Selectable<ProjectAgentsTable>;
export type PlanRow = Selectable<PlansTable>;

export type Organization = Selectable<OrganizationsTable>;
export type User = Selectable<UsersTable>;
export type Session = Selectable<SessionsTable>;
export type Project = Selectable<ProjectsTable>;
export type NewProject = Insertable<ProjectsTable>;
export type ProjectUpdate = Updateable<ProjectsTable>;
export type AgentDefinition = Selectable<AgentDefinitionsTable>;
export type AuditLog = Selectable<AuditLogsTable>;
