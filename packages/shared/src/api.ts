import { brandSchema } from './look.js';
import { requestAssignSchema } from './requests.js';
import { z } from 'zod';
import { signInSchema } from './protocol.js';
import { BRANCH } from './git.js';
import { projectScriptsSchema } from './scripts.js';
import {
  AGENT_TOOL,
  agentRoleSchema,
  agentLookSchema,
  agentPhotoSchema,
  agentThinkingSchema,
  workRoleOfAgentSchema,
} from './agents.js';
import {
  AUTO_AI,
  aiChoiceSchema,
  engineAccountSchema,
  engineIdSchema,
  modelIdSchema,
} from './engines.js';

/* ---------- Errors ---------- */

export const apiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/* ---------- Auth & setup ---------- */

export const emailSchema = z
  .email('Enter a valid email')
  .max(254)
  .transform((e) => e.toLowerCase());
export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(200, 'Use at most 200 characters');

export const setupStatusSchema = z.object({ needsSetup: z.boolean() });
export type SetupStatus = z.infer<typeof setupStatusSchema>;

export const setupInputSchema = z.object({
  organizationName: z.string().trim().min(1, 'Required').max(80),
  name: z.string().trim().min(1, 'Required').max(80),
  email: emailSchema,
  password: passwordSchema,
});
export type SetupInput = z.input<typeof setupInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Required').max(200),
});
export type LoginInput = z.input<typeof loginInputSchema>;

/**
 * Workspace roles (D63). Owners run the workspace: projects, workers, integrations, the team,
 * and shipping to the real remote. Members do the day-to-day work: goals, plans and reviews.
 * Business people (D218) ask for work in plain words and try the result; they never see code.
 * Clients (D224) ask with a form from outside the team, and see only their company's requests.
 */
export const userRoleSchema = z.enum(['owner', 'member', 'business', 'client']);
export type UserRole = z.infer<typeof userRoleSchema>;

/** Works with the code; the others only ask for work. */
export const isBuilder = (role: UserRole | undefined) => role === 'owner' || role === 'member';

export const meSchema = z.object({
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    role: userRoleSchema,
    /** Lead developer: decides on requests; in Business: approver of large ones (D218, D246). */
    canDecide: z.boolean(),
    /** The profile photo, or null to show initials (D93). */
    avatarUrl: z.string().nullable(),
    /** A client's company (D224). */
    client: z.string().nullable(),
  }),
  organization: z.object({ id: z.string(), name: z.string() }),
});
export type Me = z.infer<typeof meSchema>;

/* ---------- Your profile (D93) ---------- */

export const profileInputSchema = z.object({ name: z.string().trim().min(1, 'Required').max(80) });
export type ProfileInput = z.input<typeof profileInputSchema>;

/** A profile photo is small: the browser crops and shrinks it to 256 px before upload. */
export const AVATAR_MAX_BYTES = 512 * 1024;
export const avatarUploadSchema = z.object({
  /** Base64 of a PNG, JPEG or WebP image (a data: URL prefix is accepted). */
  image: z
    .string()
    .min(1)
    .max(Math.ceil(AVATAR_MAX_BYTES / 3) * 4 + 64),
});
export type AvatarUpload = z.input<typeof avatarUploadSchema>;

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, 'Required').max(200),
    newPassword: passwordSchema,
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'Use a different password from your current one',
  });
export type PasswordChange = z.input<typeof passwordChangeSchema>;

/* ---------- A forgotten password (D250) ---------- */

/** An owner makes a link for a teammate, with their own password. */
export const passwordResetInputSchema = z.object({
  password: z.string().min(1, 'Required').max(200),
});
/** Returned once; the token goes after the # of a link. */
export interface CreatedPasswordReset {
  token: string;
  expiresAt: string;
}
const resetTokenSchema = z.string().regex(/^rst_[\w-]{20,100}$/, 'This link is not complete');
export const passwordResetTokenSchema = z.object({ token: resetTokenSchema });
export interface PasswordResetPreview {
  name: string;
  email: string;
  organizationName: string;
}
export const passwordResetUseSchema = z.object({
  token: resetTokenSchema,
  password: passwordSchema,
});

/* ---------- Local projects (D67) ---------- */

export const repoInspectInputSchema = z.object({ repoUrl: z.string().trim().min(1).max(1000) });
export const repoInspectionSchema = z.object({
  repoUrl: z.string(),
  local: z.boolean(),
  folder: z.string().nullable(),
  upstreamUrl: z.string().nullable(),
  defaultBranch: z.string().nullable(),
  branches: z.array(z.string()),
  /** Local folders (D182): ready, a plain folder Worklyn will put under git, or no commits yet. */
  git: z.enum(['ready', 'none', 'no-commits']),
  /** The picked folder is inside this bigger repository, which is what gets used. */
  insideRepo: z.string().nullable(),
  /** Files changed in the folder but not committed. */
  uncommitted: z.number().int(),
  /** Why the repository can't be read from the PC that runs Worklyn (D258); null = it can. */
  problem: z.string().nullable(),
});
export type RepoInspection = z.infer<typeof repoInspectionSchema>;

/* Folder listings (D79, D128) live in protocol.ts: workers send them too. */

/* ---------- Your accounts (D66) ---------- */

export const myConnectionsSchema = z.object({
  flow: z.object({
    connected: z.boolean(),
    account: z.string().nullable(),
    url: z.string().nullable(),
    lastSyncAt: z.string().nullable(),
    lastError: z.string().nullable(),
  }),
  /** The person's git account (D80): GitHub, GitLab, Gitea/Forgejo, or their own computer's git. */
  git: z.object({
    connected: z.boolean(),
    provider: z.enum(['github', 'gitlab', 'gitea', 'local']).nullable(),
    /** Web address of the host, e.g. https://gitlab.com (null for "local"). */
    host: z.string().nullable(),
    login: z.string().nullable(),
    lastError: z.string().nullable(),
  }),
  /**
   * Your computers running Worklyn now, and who each is signed in as (D113): used before any
   * saved account, so nothing needs setting up.
   */
  computers: z.array(
    z.object({
      workerId: z.string(),
      name: z.string(),
      signIns: z.array(signInSchema),
    }),
  ),
  /** The workspace uses Flow (a team connection), so your own Flow account matters. */
  usesFlow: z.boolean(),
  /** Connected services that take a sign-in, and whether you use your own account (D113). */
  services: z.array(
    z.object({
      id: z.string(),
      catalogId: z.string(),
      name: z.string(),
      /** How it signs in: on its own page (OAuth), or with an access token. */
      auth: z.enum(['oauth', 'token']),
      mine: z
        .object({
          account: z.string().nullable(),
          lastError: z.string().nullable(),
          updatedAt: z.string(),
        })
        .nullable(),
    }),
  ),
});
export type MyConnections = z.infer<typeof myConnectionsSchema>;

/** Your own access token for a connected service (D113). */
export const myServiceTokenSchema = z.object({
  token: z.string().trim().min(8, 'Paste the access token').max(4000),
});

export const gitProviderSchema = z.enum(['github', 'gitlab', 'gitea', 'local']);
export type GitProvider = z.infer<typeof gitProviderSchema>;

export const GIT_PROVIDER_LABELS: Record<GitProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea / Forgejo',
  local: "My computer's git",
};

const hostUrl = z
  .string()
  .trim()
  .url('Use the web address, like https://gitlab.example.com')
  .regex(/^https?:\/\//, 'Use an http(s) address')
  .transform((u) => u.replace(/\/+$/, ''));
const token = z.string().trim().min(10, 'Paste the token').max(400).regex(/^\S+$/, 'No spaces');

/** Connect a git account (D80): a token for a host, or the person's own computer's git. */
export const gitConnectionInputSchema = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('github'), token, url: hostUrl.optional() }),
  z.object({ provider: z.literal('gitlab'), token, url: hostUrl.default('https://gitlab.com') }),
  z.object({ provider: z.literal('gitea'), token, url: hostUrl }),
  z.object({ provider: z.literal('local') }),
]);
export type GitConnectionInput = z.input<typeof gitConnectionInputSchema>;

/* ---------- Server info (D65) ---------- */

export const serverInfoSchema = z.object({
  version: z.string(),
  /** False when the server only listens on this machine (127.0.0.1). */
  reachableFromNetwork: z.boolean(),
  /** e.g. http://192.168.1.20:5690, for invite links and worker commands. */
  networkUrls: z.array(z.string()),
  /** The worker install package can be downloaded from /download/worklyn.tgz. */
  workerPackage: z.boolean(),
  /** A newer Worklyn (D188, D240), or null: this is the newest, or it isn't known. */
  update: z.string().nullable(),
  /** How to update this server, for how it was started (npx, npm -g or from source). */
  updateSteps: z.string(),
  /** Where a person gets the update (the Microsoft Store, the downloads), or null. */
  updatePage: z.string().nullable(),
});
export type ServerInfo = z.infer<typeof serverInfoSchema>;

/* ---------- Team (D63) ---------- */

export const teamMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: userRoleSchema,
  /** Lead developer: decides on requests; in Business: approver of large ones (D218, D246). */
  canDecide: z.boolean(),
  avatarUrl: z.string().nullable(),
  /** A client's company (D224). */
  client: z.string().nullable(),
  /** The projects they can open (D217); null: all. Told to owners only. */
  projectIds: z.array(z.string()).nullable().optional(),
  createdAt: z.string(),
});
export type TeamMember = z.infer<typeof teamMemberSchema>;

export const pendingInviteSchema = z.object({
  id: z.string(),
  role: userRoleSchema,
  client: z.string().nullable(),
  /** The projects it opens (D217); null: all. Told to owners only. */
  projectIds: z.array(z.string()).nullable().optional(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type PendingInvite = z.infer<typeof pendingInviteSchema>;

/** Who gets a client's request first (D230). */
export const clientRequestsSchema = z.enum(['developers', 'business']);
export type ClientRequests = z.infer<typeof clientRequestsSchema>;
export const clientRequestsInputSchema = z.object({ first: clientRequestsSchema });

export const teamSchema = z.object({
  members: z.array(teamMemberSchema),
  invites: z.array(pendingInviteSchema),
  /** Messages each Business person may send the AI in 24 hours (D223); null: no limit. */
  businessMessages: z.number().int().nullable(),
  clientRequests: clientRequestsSchema,
  /** Who handles a new request (D253). */
  requestAssign: requestAssignSchema,
});
export type Team = z.infer<typeof teamSchema>;

export const BUSINESS_MESSAGES = [30, 60, 100] as const;
export const businessMessagesSchema = z.object({
  limit: z
    .number()
    .nullable()
    .refine(
      (n) => n === null || (BUSINESS_MESSAGES as readonly number[]).includes(n),
      'Pick one of the limits',
    ),
});

/** Which projects someone can open (D217): null = all of them, also new ones. */
const projectChoiceSchema = z.array(z.string().max(64)).max(1000).nullable();

export const inviteInputSchema = z
  .object({
    role: userRoleSchema.default('member'),
    projectIds: projectChoiceSchema.default(null),
    /** The company a client is from (D224): one that is here already, or a new one. */
    client: z.string().trim().max(80).default(''),
  })
  .refine((i) => i.role !== 'client' || i.client, {
    path: ['client'],
    message: 'Say which company they are from',
  })
  // Someone from outside never gets every project, and new ones, by default.
  .refine((i) => i.role !== 'client' || i.projectIds?.length, {
    path: ['projectIds'],
    message: 'Pick at least one project for a client',
  });
export type InviteInput = z.input<typeof inviteInputSchema>;

/** Returned once when an invite is created; only the link can be shared. */
export const createdInviteSchema = z.object({ invite: pendingInviteSchema, token: z.string() });
export type CreatedInvite = z.infer<typeof createdInviteSchema>;

export const invitePreviewSchema = z.object({
  organizationName: z.string(),
  role: userRoleSchema,
  client: z.string().nullable(),
  invitedBy: z.string().nullable(),
});
export type InvitePreview = z.infer<typeof invitePreviewSchema>;

export const inviteAcceptSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  email: emailSchema,
  password: passwordSchema,
});
export type InviteAcceptInput = z.input<typeof inviteAcceptSchema>;

export const memberUpdateSchema = z.object({
  role: userRoleSchema.optional(),
  canDecide: z.boolean().optional(),
});

/** Change which projects a member can open (D217). */
export const memberProjectsSchema = z.object({ projectIds: projectChoiceSchema });

/* ---------- Projects ---------- */

export const pushPolicySchema = z.enum(['never', 'ask', 'auto']);
export type PushPolicy = z.infer<typeof pushPolicySchema>;

/** https://, ssh://, git@host:path or file:// remotes. */
const GIT_URL =
  /^(https?:\/\/\S+|ssh:\/\/\S+|git@[\w.-]+:\S+|file:\/\/\S+|[A-Za-z]:[\\/].*|\\\\.+|\/.+)$/;

/** MCP server names as they appear in the repo's .mcp.json. */
const MCP_SERVER = /^[A-Za-z0-9_-]{1,64}$/;

/** A Claude Code plugin: name, or name@marketplace as in installed_plugins.json. */
const PLUGIN = /^[A-Za-z0-9._-]{1,100}(@[A-Za-z0-9._-]{1,100})?$/;

/**
 * Match required plugins against a worker's installed keys (name@marketplace). A bare name
 * matches that plugin from any marketplace.
 */
export function resolvePlugins(
  required: string[],
  installed: string[],
): { resolved: string[]; missing: string[] } {
  const resolved: string[] = [];
  const missing: string[] = [];
  for (const want of required) {
    const hit = want.includes('@')
      ? installed.find((k) => k === want)
      : installed.find((k) => k.split('@')[0] === want);
    if (hit) resolved.push(hit);
    else missing.push(want);
  }
  return { resolved: [...new Set(resolved)], missing };
}

/**
 * Per-project harness (D58): when enabled, agents may use the repo's own Claude Code skills
 * and sub-agents, and start the listed MCP servers from the repo's .mcp.json.
 */
export const projectHarnessSchema = z.object({
  enabled: z.boolean(),
  mcpServers: z
    .array(z.string().trim().regex(MCP_SERVER, 'Use letters, numbers, - or _'))
    .max(20)
    .transform((names) => [...new Set(names)]),
  /** Claude Code plugins the agents need (D60); only workers that have them run tasks. */
  plugins: z
    .array(z.string().trim().regex(PLUGIN, 'Use name or name@marketplace'))
    .max(20)
    .default([])
    .transform((names) => [...new Set(names)]),
});
export type ProjectHarness = z.infer<typeof projectHarnessSchema>;
export const DEFAULT_HARNESS: ProjectHarness = { enabled: false, mcpServers: [], plugins: [] };

/** At most this many reference projects (D163): each is one more checkout per machine. */
export const MAX_REFERENCES = 5;
export const projectReferencesSchema = z
  .array(z.string().min(1).max(64))
  .max(MAX_REFERENCES, `At most ${MAX_REFERENCES} reference projects`)
  .transform((ids) => [...new Set(ids)]);

export const projectInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  description: z.string().trim().max(500).default(''),
  repoUrl: z
    .string()
    .trim()
    .regex(GIT_URL, 'Use a git URL (https, ssh, git@host:path) or a folder like D:\\work\\repo'),
  defaultBranch: z.string().trim().regex(BRANCH, 'Invalid branch name').default('main'),
  pushPolicy: pushPolicySchema.default('ask'),
  // The numeric Flow project ID (D86); links are refused with a hint instead of breaking sync.
  flowProjectId: z
    .string()
    .trim()
    .regex(/^\d*$/, 'Use the numeric Flow project ID, like 2967688 (not a link or a name)')
    .max(20)
    .transform((v) => v || null)
    .nullable()
    .default(null),
  harness: projectHarnessSchema.default(DEFAULT_HARNESS),
  /** Default AI for the project's work (D103); a task's or its agent's choice comes first. */
  ai: aiChoiceSchema.default(AUTO_AI),
  /** Connectors its agents may use (D103); null = every enabled connector. */
  connectors: z.array(z.string().min(1).max(64)).max(50).nullable().default(null),
  /** Machines that may run its work (D103); null = any machine. */
  workers: z.array(z.string().min(1).max(64)).max(50).nullable().default(null),
  /** The approved commands (D144); null = none approved. */
  scripts: projectScriptsSchema.nullable().default(null),
  /**
   * Reference projects (D163): other projects whose code agents may read, read only, while
   * they work on this one, e.g. the legacy system it replaces.
   */
  references: projectReferencesSchema.default([]),
  /**
   * Only read by other projects' agents (D164), like a legacy app: kept out of every place where
   * work starts (task, chat, goal and automation pickers, filters, the project cards).
   */
  referenceOnly: z.boolean().default(false),
  /** The short brand guide (D248) every agent and every draft keeps to; null = none. */
  brand: brandSchema.nullable().default(null),
});
export type ProjectInput = z.input<typeof projectInputSchema>;

export const projectUpdateSchema = projectInputSchema.partial();
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>;

/* ---------- Project builder (D162) ---------- */

/**
 * The project guide, CLAUDE.md: keep the repo's, have an agent write it from the code (or a
 * starter one for a new repo), use the person's own file, or copy the harness project's.
 */
export const projectGuideSchema = z.enum(['keep', 'write', 'mine', 'copy']);
export type ProjectGuide = z.infer<typeof projectGuideSchema>;

/** A Markdown file the person gives the agents (a PRD, a spec, notes): it goes under docs/. */
export const setupDocSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\\/:*?"<>|]+$/, 'A file name, without folders'),
  content: z.string().max(200_000, 'At most 200 KB per file'),
});
export type SetupDoc = z.infer<typeof setupDocSchema>;

/** How to set a project up for agents (D162): for a new repo, or an existing one ("renew"). */
export const projectSetupSchema = z.object({
  guide: projectGuideSchema.default('keep'),
  /** The person's own CLAUDE.md, for guide "mine". */
  guideText: z.string().max(100_000).default(''),
  docs: z.array(setupDocSchema).max(20, 'At most 20 files').default([]),
  /**
   * A Worklyn project whose harness is copied in: its .claude/ agents, skills, commands, hooks
   * and settings, its .mcp.json, and its approved MCP servers and plugins. A private harness
   * kept in its own repo is added to Worklyn once, then copied into any project.
   */
  harnessFrom: z.string().min(1).max(64).nullable().default(null),
  /** Claude Code plugins the agents need (D60), added to the project's. */
  plugins: z
    .array(z.string().trim().regex(PLUGIN, 'Use name or name@marketplace'))
    .max(20)
    .default([])
    .transform((names) => [...new Set(names)]),
  /**
   * Start with a workflow (D177): a skill of the project, its harness or a plugin, or Worklyn's
   * built-in kickoff, run as a skill session (D176) that asks its questions to click. Null =
   * the first task, planned first.
   */
  workflow: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][\w.:-]{0,119}$/, 'Pick a workflow from the list')
    .nullable()
    .default(null),
  /** What the agents should do first: a task, planned first (D155). */
  firstTask: z.string().trim().max(8000).default(''),
  /** Who does the first task. */
  firstRole: agentRoleSchema.exclude(['manager']).default('backend'),
  /** Reference projects (D163) to set; null = leave them as they are. */
  references: projectReferencesSchema.nullable().default(null),
});
export type ProjectSetupInput = z.input<typeof projectSetupSchema>;
export type ProjectSetup = z.output<typeof projectSetupSchema>;

/** Start a project from nothing (D162): Worklyn makes a new git repository on its PC. */
export const projectStartSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  description: z.string().trim().max(500).default(''),
  /** The folder the new repository goes in, on the PC that runs Worklyn. */
  parent: z.string().trim().min(1, 'Pick a folder').max(1000),
  /** The new repository's folder name. */
  folder: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, 'Letters, numbers, dot, dash or underscore'),
  /** An empty remote repository to push to later (optional): it becomes "origin". */
  remoteUrl: z
    .string()
    .trim()
    .regex(GIT_URL, 'Use a git URL (https, ssh or git@host:path)')
    .nullable()
    .default(null),
  setup: projectSetupSchema.prefault({}),
});
export type ProjectStartInput = z.input<typeof projectStartSchema>;

/**
 * Add a project to read (D163): a git URL, a git repository folder, or any plain folder on the
 * Worklyn PC. A plain folder is read through Worklyn's own git copy of it; the folder itself is
 * never changed.
 */
export const referenceAddSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  source: z.string().trim().min(1, 'Pick the folder or paste the URL').max(1000),
});
export type ReferenceAddInput = z.input<typeof referenceAddSchema>;

/** What a repository already has for agents (D162), read from its default branch. */
export const projectHarnessInfoSchema = z.object({
  guide: z.boolean(),
  agents: z.number(),
  skills: z.number(),
  commands: z.number(),
  hooks: z.boolean(),
  docs: z.number(),
  /** Servers in .mcp.json. */
  mcpServers: z.array(z.string()),
  /** Plugins the repo's .claude/settings.json enables. */
  plugins: z.array(z.string()),
  /** It could not be read (e.g. the repo is unreachable). */
  error: z.string().nullable(),
});
export type ProjectHarnessInfo = z.infer<typeof projectHarnessInfoSchema>;

/** What setting a project up did (D162): the project, and the tasks it started. */
export interface ProjectSetupResult {
  project: Project;
  /** The setup task (files and guide), then the first task, when there are any. */
  tasks: { id: string; title: string }[];
  /** Files written into a new repository, or onto the setup task's branch. */
  files: string[];
}

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  repoUrl: z.string(),
  /** A folder on the Worklyn PC (D67) rather than a remote. */
  local: z.boolean(),
  folder: z.string().nullable(),
  defaultBranch: z.string(),
  pushPolicy: pushPolicySchema,
  flowProjectId: z.string().nullable(),
  harness: z.object({
    enabled: z.boolean(),
    mcpServers: z.array(z.string()),
    plugins: z.array(z.string()),
  }),
  ai: aiChoiceSchema,
  connectors: z.array(z.string()).nullable(),
  workers: z.array(z.string()).nullable(),
  scripts: projectScriptsSchema.nullable(),
  /** Reference projects (D163): ids of projects agents may read while working here. */
  references: z.array(z.string()),
  /** Only read by other projects' agents (D164). */
  referenceOnly: z.boolean(),
  brand: brandSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Project = z.infer<typeof projectSchema>;

/* ---------- Agents ---------- */

/** Max turns of a new custom agent (D203). */
export const DEFAULT_MAX_TURNS = 150;

const agentFields = {
  name: z.string().trim().min(1, 'Required').max(80),
  description: z.string().trim().max(300),
  instructions: z.string().trim().min(1, 'Required').max(20_000),
  allowedTools: z
    .array(z.string().trim().regex(AGENT_TOOL, 'Invalid tool name'))
    .max(50)
    .transform((tools) => [...new Set(tools)]),
  maxTurns: z.number().int().min(1).max(500),
  /** Custom agents only: the work role it does (who it replaces in dispatch and plans). */
  role: workRoleOfAgentSchema,
  look: agentLookSchema.nullable(),
  photo: agentPhotoSchema.nullable(),
  /** Which AI does this agent's work (D96); null = the workspace's choice. */
  engine: engineIdSchema.nullable(),
  /** That AI's model; null = its default. */
  model: modelIdSchema.nullable(),
  thinking: agentThinkingSchema,
};

export const agentUpdateSchema = z.object(agentFields).partial();
export type AgentUpdateInput = z.input<typeof agentUpdateSchema>;

/** A custom agent (D73). */
export const agentCreateSchema = z.object({
  ...agentFields,
  description: agentFields.description.default(''),
  allowedTools: agentFields.allowedTools.default(['Read', 'Edit', 'Write', 'Glob', 'Grep']),
  /** The chat message whose draft this agent was made from (D100): marks it as used. */
  fromMessageId: z.string().min(1).max(100).optional(),
  maxTurns: agentFields.maxTurns.default(DEFAULT_MAX_TURNS),
  look: agentFields.look.default(null),
  photo: agentFields.photo.default(null),
  engine: agentFields.engine.default(null),
  model: agentFields.model.default(null),
  thinking: agentFields.thinking.default('normal'),
});
export type AgentCreateInput = z.input<typeof agentCreateSchema>;

export const agentSchema = z.object({
  id: z.string(),
  role: agentRoleSchema,
  /** Made in the agent studio (D73); built-in agents are one per role. */
  custom: z.boolean(),
  /** Handle the Manager uses in plans (custom agents). */
  slug: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  allowedTools: z.array(z.string()),
  maxTurns: z.number(),
  look: agentLookSchema.nullable(),
  photo: z.string().nullable(),
  engine: engineIdSchema.nullable(),
  model: z.string().nullable(),
  thinking: agentThinkingSchema,
  updatedAt: z.string(),
});
export type Agent = z.infer<typeof agentSchema>;

/* ---------- Integrations ---------- */

export const flowSettingsInputSchema = z.object({
  url: z.url('Enter the Flow MCP server URL').max(500),
  token: z.string().trim().min(8, 'Paste the access token').max(4000),
});
export type FlowSettingsInput = z.input<typeof flowSettingsInputSchema>;

/** Flow's hosted MCP server; the default for "Connect with Flow". */
export const FLOW_DEFAULT_URL = 'https://flow.team/ai/mcp';

export const flowOAuthStartSchema = z.object({
  url: z.url('Enter the Flow MCP server URL').max(500).default(FLOW_DEFAULT_URL),
});
export type FlowOAuthStartInput = z.input<typeof flowOAuthStartSchema>;

export const flowSettingsSchema = z.object({
  configured: z.boolean(),
  /** How Worklyn signs in to Flow: a pasted token, or "Connect with Flow" (D61). */
  authMethod: z.enum(['token', 'oauth']).nullable(),
  url: z.string().nullable(),
  account: z.string().nullable(),
  lastSyncAt: z.string().nullable(),
  lastError: z.string().nullable(),
  /**
   * Agents' work tasks may make changes in Flow (comment, post, assign, create and update; never
   * delete) as the person who asked (D112). Answers and planning only read.
   */
  allowChanges: z.boolean(),
});
export type FlowSettings = z.infer<typeof flowSettingsSchema>;

export const flowPermissionsSchema = z.object({ allowChanges: z.boolean() });

/**
 * Changes from chat (D169), where an owner allowed changes in a service: 'auto' lets the AI make
 * one small, clear change right away and propose a task or goal for anything bigger; 'suggest'
 * keeps chats read-only, proposing a task for every change; 'direct' makes whatever change the
 * message clearly asks for.
 */
export const chatChangesSchema = z.enum(['auto', 'suggest', 'direct']);
export type ChatChanges = z.infer<typeof chatChangesSchema>;
export const chatChangesInputSchema = z.object({ chatChanges: chatChangesSchema });

/* ---------- AI (D96) ---------- */

/** The workspace's AI: which coding AI new work uses, and what each machine has installed. */
export const aiOverviewSchema = z.object({
  /** The workspace default; engine null = automatic. */
  choice: aiChoiceSchema,
  engines: z.array(
    z.object({
      id: engineIdSchema,
      /** Online machines that have it. */
      online: z.number(),
      /** Machines that had it when last seen. */
      machines: z.number(),
      versions: z.array(z.string()),
      /**
       * Models reported by your own and the shared machines (D195, D197); empty when none could
       * say.
       */
      models: z.array(z.string()),
      /** The AI's own names for them, by id. */
      modelNames: z.record(z.string(), z.string()),
      /** Every online machine that has it is paused after a usage limit. */
      paused: z.boolean(),
      /** Your own machines that have it, with the account it is signed in as (D97). */
      mine: z.array(
        z.object({
          worker: z.string(),
          online: z.boolean(),
          account: engineAccountSchema.nullable(),
        }),
      ),
    }),
  ),
  /** The AI automatic mode uses right now (the first one an online machine has). */
  automatic: engineIdSchema.nullable(),
  /** Quick tasks run on each AI's fastest model when no model is chosen (D107). */
  quickFast: z.boolean(),
});
export type AiOverview = z.infer<typeof aiOverviewSchema>;

/** A personal access token for outside AI tools (D146). The secret is only shown once. */
export const accessTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The first characters, to tell tokens apart. */
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type AccessToken = z.infer<typeof accessTokenSchema>;
export const accessTokenInputSchema = z.object({ name: z.string().trim().min(1).max(60) });
export type CreatedAccessToken = AccessToken & { token: string };

/** What work can start from (D226), the newest first. */
export interface ProjectBranches {
  defaultBranch: string;
  branches: string[];
}

/** An owner looks at Worklyn as this client does (D225): the client's user id. Only reads. */
export const SEE_AS_HEADER = 'x-worklyn-see-as';
