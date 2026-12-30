import { z } from 'zod';
import { agentRoleSchema } from './agents.js';
import {
  engineAccountSchema,
  engineIdSchema,
  installedEngineSchema,
  planWindowsSchema,
} from './engines.js';
import { testRunSchema } from './checks.js';
import { projectScriptsSchema } from './scripts.js';
import { fileChangeSchema, runtimeEventSchema } from './tasks.js';

/** Worker ⇄ server WebSocket protocol (architecture §6). Bump on breaking changes. */
export const PROTOCOL_VERSION = 1;

/**
 * Who this computer is already signed in as, per tool (D113): git, the GitHub CLI, the GitLab
 * CLI, and any tool added later. Only names travel: never a password, token or key.
 */
export const signInSchema = z.object({
  /** Which tool, e.g. "git", "github", "gitlab"; new tools need no protocol change. */
  tool: z.string().min(1).max(30),
  /** The host it is signed in to (github.com, gitlab.example.com); null when any host. */
  host: z.string().max(200).nullable(),
  /** Who: a login, or "Name <email>" for git. */
  account: z.string().max(200),
  /** It can push without asking: the CLI's login, a credential helper or an SSH key. */
  canPush: z.boolean(),
});
export type SignIn = z.infer<typeof signInSchema>;

/** Names for the tools a computer can be signed in to (D113). */
export const SIGN_IN_TOOLS: Record<string, string> = {
  git: 'Git',
  github: 'GitHub',
  gitlab: 'GitLab',
};

/**
 * A skill or command an installed Claude Code plugin offers (D175), as a worker reports it:
 * run as "/<plugin name>:<name>" in Claude Code.
 */
export const pluginSkillSchema = z.object({
  /** The plugin's key, name@marketplace. */
  plugin: z.string().max(200),
  name: z.string().max(120),
  description: z.string().max(600).default(''),
});
export type PluginSkill = z.infer<typeof pluginSkillSchema>;

export const workerCapsSchema = z.object({
  os: z.string(),
  claudeVersion: z.string().nullable(),
  maxConcurrency: z.number().int().min(1).max(32),
  /** Installed Claude Code plugin keys (name@marketplace); absent from older workers. */
  plugins: z.array(z.string().max(200)).max(200).default([]),
  /** What those plugins offer as /commands (D175); absent from older workers. */
  skills: z.array(pluginSkillSchema).max(400).default([]),
  /**
   * Coding AIs installed on the machine (D96); absent from older workers, which only run
   * Claude Code (claudeVersion).
   */
  engines: z.array(installedEngineSchema).max(10).optional(),
  /** Who the computer is signed in as (D113); absent from older workers. */
  signIns: z.array(signInSchema).max(30).optional(),
  /** What this worker understands beyond protocol 1, e.g. "plan-limits" (D199). */
  features: z.array(z.string().max(60)).max(50).default([]),
});

export const assignmentSchema = z.object({
  executionId: z.string(),
  taskId: z.string(),
  attempt: z.number(),
  title: z.string(),
  description: z.string(),
  branch: z.string(),
  /** Goal integration branch the task builds on; null = the project's default branch. */
  goalBranch: z.string().nullable(),
  /** Human reviewer feedback for a rework attempt. */
  feedback: z.string().nullable(),
  /** Merge this branch into the task branch before the agent runs (conflict resolution). */
  syncBranch: z.string().nullable(),
  project: z.object({ id: z.string(), repoUrl: z.string(), defaultBranch: z.string() }),
  /** The project's harness settings (D58); absent from older servers. */
  harness: z
    .object({
      enabled: z.boolean(),
      mcpServers: z.array(z.string()),
      plugins: z.array(z.string()).default([]),
    })
    .default({ enabled: false, mcpServers: [], plugins: [] }),
  /**
   * Reference projects (D163): read-only copies the agent may read, fetched from the server
   * mirror like the project. `head` is the commit to show; null = whatever the mirror has.
   */
  references: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        defaultBranch: z.string(),
        head: z
          .string()
          .regex(/^[0-9a-f]{40,64}$/)
          .nullable(),
      }),
    )
    .max(10)
    .default([]),
  /** Files for the agent (D71): written next to the run, outside the repo. */
  attachments: z
    .array(z.object({ name: z.string(), mime: z.string(), data: z.string() }))
    .default([]),
  /**
   * Flow for the agent (D75): an MCP endpoint on the server (path) that serves the requester's
   * Flow read tools, with a token valid only while this run is active. Null = no Flow.
   */
  flow: z
    .object({
      path: z.string(),
      token: z.string(),
      /** This agent may write in Flow (D81); only used for the run's log. */
      write: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  /**
   * Connectors for the agent (D92): MCP endpoints on the server (path), one per service the
   * workspace connected, with a token valid only while this run is active. `key` is the MCP
   * server name the agent sees; credentials never leave the server.
   */
  connectors: z
    .array(
      z.object({
        key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
        name: z.string(),
        path: z.string(),
        token: z.string(),
        /** This run may change things there; only used for the run's log. */
        write: z.boolean().default(false),
      }),
    )
    .default([]),
  /** Answer only: don't commit or push (chat replies, D69). */
  readOnly: z.boolean().default(false),
  /** Plan first (D155): read only, and write a plan instead of doing the work. */
  planOnly: z.boolean().default(false),
  /** The project's approved commands (D144): setup runs on new checkouts; agents are told the rest. */
  scripts: projectScriptsSchema.nullable().default(null),
  /** The project's secrets (D147), as environment variables for the agent; never in prompts or logs. */
  secrets: z.record(z.string(), z.string()).default({}),
  /**
   * A chat follow-up on the machine that answered before (D137): continue that AI session and
   * send only the new message. If the session can't be continued, the worker runs as usual.
   */
  resume: z
    .object({
      sessionId: z.string().regex(/^[A-Za-z0-9_.:-]{1,200}$/),
      prompt: z.string().max(200_000),
    })
    .nullable()
    .default(null),
  /**
   * An automation's check (D110): run this command in a read-only checkout instead of an AI;
   * it passes when the command exits with 0.
   */
  check: z.object({ command: z.string(), timeoutMs: z.number() }).nullable().default(null),
  /** An automation's agent run is stopped after this long (D111). */
  timeLimitMs: z.number().nullable().default(null),
  /** Started by an automation (D110): runs at lower priority so the machine stays responsive. */
  background: z.boolean().default(false),
  /** Who asked for this work, credited as a commit co-author (D66); absent from older servers. */
  requestedBy: z.object({ name: z.string(), email: z.string() }).nullable().default(null),
  /** Who handles this run, when that is someone else than who asked (D213); credited too. */
  handledBy: z.object({ name: z.string(), email: z.string() }).nullable().default(null),
  agent: z.object({
    role: agentRoleSchema,
    instructions: z.string(),
    allowedTools: z.array(z.string()),
    maxTurns: z.number(),
    /** Which AI runs it (D96); older servers only send Claude Code work. */
    engine: engineIdSchema.default('claude'),
    /** That AI's model (D73, D96); null = its default. */
    model: z.string().nullable().default(null),
    thinking: z.enum(['normal', 'deep']).default('normal'),
  }),
});
export type Assignment = z.infer<typeof assignmentSchema>;

export const publishRequestSchema = z.object({
  requestId: z.string(),
  projectId: z.string(),
  branch: z.string(),
  /** Where to push: the project's real remote. */
  upstreamUrl: z.string(),
  /** Its web host and path, e.g. https://gitlab.com + group/app. */
  remote: z.object({ origin: z.string(), path: z.string() }),
  base: z.string(),
  title: z.string(),
  body: z.string(),
});
export type PublishRequest = z.infer<typeof publishRequestSchema>;

/**
 * "Put it in my folder" (D127): fetch a task or goal branch from the server into a person's own
 * clone of the project on this machine, without touching their uncommitted work.
 */
export const fetchBranchRequestSchema = z.object({
  requestId: z.string(),
  projectId: z.string(),
  branch: z.string(),
  /** The person's own clone, as they set it on this computer. */
  folder: z.string(),
});
export type FetchBranchRequest = z.infer<typeof fetchBranchRequestSchema>;

/**
 * Set a project up on a person's own computer (D132): check that a folder is a clone of it,
 * or make one from the Worklyn server.
 */
export const setupProjectRequestSchema = z.object({
  requestId: z.string(),
  projectId: z.string(),
  action: z.enum(['check', 'clone']),
  /** check: the folder to check; clone: the folder to make the clone in. */
  folder: z.string().min(1).max(1000),
  /** clone: the new folder's name inside `folder` (it must not exist or must be empty). */
  name: z.string().max(100).nullable(),
  /** The project's first commits: a clone of it holds at least one. */
  roots: z.array(z.string().regex(/^[0-9a-f]{40,64}$/)).max(20),
  /** clone: where `origin` should point afterwards (the project's real remote), if any. */
  upstream: z.string().max(2000).nullable(),
  /** clone: the branch to check out. */
  branch: z.string().max(250),
});
export type SetupProjectRequest = z.infer<typeof setupProjectRequestSchema>;

/** Folders on a computer, for picking a project folder (D79 on the Worklyn PC, D128 on yours). */
export const folderListingSchema = z.object({
  /** null = the top level (drives, home). */
  path: z.string().nullable(),
  parent: z.string().nullable(),
  /** The computer these folders are on. */
  host: z.string(),
  isGitRepo: z.boolean(),
  folders: z
    .array(z.object({ name: z.string(), path: z.string(), isGitRepo: z.boolean() }))
    .max(500),
});
export type FolderListing = z.infer<typeof folderListingSchema>;

export const workerToServerSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    protocolVersion: z.number(),
    token: z.string(),
    caps: workerCapsSchema,
    /** Executions this worker is still running (after a reconnect). */
    running: z.array(z.string()),
  }),
  z.object({
    type: z.literal('heartbeat'),
    running: z.array(z.string()),
    /** Sent when the computer's sign-ins changed (D113). */
    signIns: z.array(signInSchema).max(30).optional(),
    /**
     * Sent when an AI on this computer was signed in to another account (D122), only to
     * servers that list "account-updates" in welcome.features. Names only, never secrets.
     */
    accounts: z
      .array(z.object({ id: engineIdSchema, account: engineAccountSchema.nullable() }))
      .max(10)
      .optional(),
    /**
     * Sent when a coding AI was installed, updated, removed or signed in to another account, or
     * Claude Code's plugins changed (D241), only to servers that list "caps-updates" in
     * welcome.features. Each one is the whole list.
     */
    engines: z.array(installedEngineSchema).max(10).optional(),
    plugins: z.array(z.string().max(200)).max(200).optional(),
    skills: z.array(pluginSkillSchema).max(400).optional(),
  }),
  /**
   * The text an agent is writing, so far (D95): shown live, never stored. Only sent to
   * servers that list "partial-text" in welcome.features.
   */
  z.object({ type: z.literal('partial'), executionId: z.string(), text: z.string().max(100_000) }),
  z.object({ type: z.literal('accept'), executionId: z.string() }),
  z.object({ type: z.literal('reject'), executionId: z.string(), reason: z.string() }),
  z.object({
    type: z.literal('event'),
    executionId: z.string(),
    seq: z.number().int().min(0),
    event: runtimeEventSchema,
  }),
  z.object({
    type: z.literal('result'),
    executionId: z.string(),
    status: z.enum(['succeeded', 'failed', 'cancelled']),
    reason: z.string().nullable(),
    headSha: z.string().nullable(),
    changes: z.array(fileChangeSchema),
    /** The project's tests after the work (D262). Older workers don't run them. */
    tests: testRunSchema.nullable().default(null),
  }),
  /** Outcome of a publish request (D80). */
  z.object({
    type: z.literal('publish_result'),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().nullable(),
    headSha: z.string().nullable(),
    /** The pull/merge request, when gh or glab opened it; null = make a link. */
    url: z.string().nullable(),
  }),
  /** Outcome of a fetch-into-my-folder request (D127). */
  z.object({
    type: z.literal('fetch_branch_result'),
    requestId: z.string(),
    ok: z.boolean(),
    /** Why not, in words for the person (e.g. uncommitted changes on that branch). */
    error: z.string().nullable(),
    /** The clone's top folder, as git sees it. */
    folder: z.string().nullable(),
  }),
  /** Outcome of setting a project up on this computer (D132). */
  z.object({
    type: z.literal('setup_project_result'),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().nullable(),
    /** The clone's top folder, as git sees it. */
    folder: z.string().nullable(),
  }),
  /**
   * How much of each AI's plan is used (D199): the answer to read_limits, or sent after a run
   * (requestId null), only to servers that list "plan-limits". An AI that could not be read is
   * left out; one without plan limits has no windows.
   */
  z.object({
    type: z.literal('plan_limits'),
    requestId: z.string().nullable(),
    limits: z
      .array(
        z.object({
          id: engineIdSchema,
          windows: planWindowsSchema,
          /** How long ago it was read: a very recent answer is used again. */
          ageMs: z.number().min(0),
        }),
      )
      .max(10),
  }),
  /** The folders in a folder on this computer (D128), or why not. */
  z.object({
    type: z.literal('list_folders_result'),
    requestId: z.string(),
    listing: folderListingSchema.nullable(),
    error: z.string().nullable(),
  }),
]);
export type WorkerToServer = z.infer<typeof workerToServerSchema>;

export const serverToWorkerSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    workerId: z.string(),
    /** Executions the worker should abort (unknown or no longer leased to it). */
    abort: z.array(z.string()),
    /** What this server understands beyond protocol 1, e.g. "partial-text" (D95). */
    features: z.array(z.string()).default([]),
  }),
  z.object({ type: z.literal('assign'), assignment: assignmentSchema }),
  z.object({
    type: z.literal('cancel'),
    executionId: z.string(),
    /** Save the work so far to the task branch first ("Move to my machine", D139). */
    save: z.boolean().default(false),
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
  /**
   * "My computer's git" (D80): push a branch from the server's mirror to the real remote with
   * this machine's own git login, then open the pull/merge request with gh or glab if present.
   */
  z.object({ type: z.literal('publish'), request: publishRequestSchema }),
  /** "Put it in my folder" (D127): fetch a branch into the person's own clone. */
  z.object({ type: z.literal('fetch_branch'), request: fetchBranchRequestSchema }),
  /** Set a project up on this computer (D132): check a clone, or make one. */
  z.object({ type: z.literal('setup_project'), request: setupProjectRequestSchema }),
  /** How much of each AI's plan is used (D199); only to workers that list "plan-limits". */
  z.object({ type: z.literal('read_limits'), requestId: z.string() }),
  /** Browse for your project folder (D128): list the folders in a folder on this computer. */
  z.object({
    type: z.literal('list_folders'),
    requestId: z.string(),
    path: z.string().max(1000).nullable(),
  }),
]);
export type ServerToWorker = z.infer<typeof serverToWorkerSchema>;
