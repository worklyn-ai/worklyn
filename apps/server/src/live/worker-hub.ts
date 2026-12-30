import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { formatDuration, silentLogger, type Logger } from '@worklyn/shared/log';
import {
  AGENT_ROLE_LABELS,
  agentRoleSchema,
  AUTOMATIC_ENGINES,
  ENGINE_ORDER,
  engineNames,
  ENGINES,
  MAX_REPORTED_MODELS,
  PROTOCOL_VERSION,
  resolvePlugins,
  runModel,
  stateForEvent,
  workerToServerSchema,
  projectScriptsSchema,
  type ProjectScripts,
  type Assignment,
  type PluginSkill,
  type ChatChanges,
  type EngineId,
  type InstalledEngine,
  type FetchBranchRequest,
  type SetupProjectRequest,
  type PublishRequest,
  type SignIn,
  type ServerToWorker,
  type WorkerToServer,
} from '@worklyn/shared';
import { earlierRounds } from '../services/earlier-rounds.js';
import {
  firstEngine,
  accountKey,
  keepLimits,
  resolveAiChoice,
  storedEngines,
  type LiveEngines,
} from '../services/ai.js';
import { opens } from '../services/access.js';
import { nowIso } from '../services/context.js';
import { COMMON } from '../services/default-agents.js';
import { combineInstructions } from '../services/harness-agents.js';
import { coAuthorFor } from '../services/connections.js';
import { cloneRunFor } from '../services/clone.js';
import { agentDesignerInstructions, chatInstructions } from '../services/chat.js';
import {
  AGREED_DRAFT_NOTE,
  draftForChat,
  draftForDiscussion,
  draftForWork,
} from '../services/request-drafts.js';
import { languageLine } from '../services/request-people.js';
import { knowledgeBlock, studyInstructions } from '../services/project-study.js';
import {
  approvedKits,
  kitFiles,
  kitInstructions,
  kitNote,
  kitOfChat,
} from '../services/project-kit.js';
import { requestInstructions } from '../services/request-chat.js';
import {
  needsPerson,
  isBuiltinCommand,
  skillAnswerPrompt,
  skillCommand,
  QUESTION_NOTE,
  skillSessionNote,
} from '../services/skill-sessions.js';
import { automationDesignerInstructions } from '../services/automation-designer.js';
import { isCheck, VERDICT_NOTE } from '../services/goal-checks.js';
import { tokensOfGoal, tokensText } from '../services/goal-limit.js';
import { handoffBlock } from '../services/handoff.js';
import { memoryBlock, REMEMBER_INSTRUCTION } from '../services/memory.js';

import { ACTIVE_EXECUTION, TERMINAL_EXECUTION } from '../services/tasks.js';
import { findWorkerByToken } from '../services/workers.js';
import type { LiveBus } from './bus.js';
import { chatChangesOf, mayChangeServices } from '../services/run-writes.js';
import { resultsBetween } from '../services/chat-results.js';

type PublishResult = Extract<WorkerToServer, { type: 'publish_result' }>;
type FetchBranchResult = Extract<WorkerToServer, { type: 'fetch_branch_result' }>;
type ListFoldersResult = Extract<WorkerToServer, { type: 'list_folders_result' }>;
type SetupProjectResult = Extract<WorkerToServer, { type: 'setup_project_result' }>;

/** A project's approved commands (D144) as stored, or null. */
function approvedScripts(json: string | null): ProjectScripts | null {
  if (!json) return null;
  try {
    const parsed = projectScriptsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Told to agents that have Flow (D75): what the tools are for. */
const FLOW_READ = `## Flow
You can read the team's Flow workspace with the mcp__flow__* tools: search, find and get
projects, tasks, posts, comments, wiki pages, events and chat messages. Use them when asked
about Flow or given a Flow link (for example https://flow.team/l/...): search for its ID or
title.`;

/** Flow without Allow changes (D112). */
const FLOW_INSTRUCTION = `${FLOW_READ} Here these tools are read-only: an owner can let agents make changes in
Flow in Settings → Flow. Until then, say what a person should do.`;

/**
 * Changes from chat (D169). "suggest": a chat only reads and proposes a task for any change.
 * "auto": the AI makes one small, clear change right away and proposes a task or goal for
 * anything bigger. "direct": it makes whatever change the message clearly asks for.
 */
const CHAT_PROPOSES = `This is a chat: here these tools only read. When the person asks to post, comment,
create, update, assign or delete something in this service, don't do it and don't tell them to
do it by hand: end with a worklyn-proposal block for a task that makes exactly that change
(put the exact content to post in its description, and pick their own agent for it when one
fits). They create it with one click, and the task makes the change as them.`;

const CHAT_AUTO = `This is a chat. Decide by the size of what the person asks:
- One small, clear change with nothing to work out first (a comment, a status, one post, one
  assignment, on an item they named): do it right away, then say what you did, with a link or ID.
- Anything bigger (several items, creating many tasks, analysis or a plan first, or any delete):
  don't do it here. End with a worklyn-proposal block: tasks for a few concrete changes (exact
  content in the description, their own agent when one fits), or a goal for work that needs
  planning. They create it with one click, and the work runs as a task they can follow.
For questions and analysis, only read.`;

const CHAT_DIRECT = `This is a chat: make the changes the person's message clearly asks for, right here,
then say what you did with links or IDs. For questions and analysis, only read. For large work
that needs planning across many steps, you may propose a goal instead.`;

const chatChangesNote = (mode: ChatChanges) =>
  mode === 'auto' ? CHAT_AUTO : mode === 'direct' ? CHAT_DIRECT : CHAT_PROPOSES;

/** What an agent is told about Flow (D75, D112, D168, D169): by run kind and the settings. */
export function flowInstructionFor(
  kind: string,
  changesAllowed: boolean,
  chatChanges: ChatChanges = 'suggest',
): string {
  if (kind === 'chat') {
    if (!changesAllowed) return FLOW_INSTRUCTION;
    return chatChanges === 'suggest'
      ? `${FLOW_READ}\n${CHAT_PROPOSES}`
      : `${FLOW_WRITE_INSTRUCTION}\n${chatChangesNote(chatChanges)}`;
  }
  if (changesAllowed && mayChangeServices(kind)) return FLOW_WRITE_INSTRUCTION;
  return FLOW_INSTRUCTION;
}

export function connectorInstruction(
  connectors: { key: string; name: string; write: boolean }[],
  chat: ChatChanges | null = null,
) {
  if (!connectors.length) return null;
  const lines = connectors.map(
    (c) =>
      `- **${c.name}** (tools \`mcp__${c.key}__*\`): ${c.write ? 'read, and make the changes the task needs' : 'read-only'}`,
  );
  return [
    '## Connected services',
    "The team connected these services. Use them when they help the task, for example to read an issue, a spec or an error report you were pointed to. Don't change things the request doesn't ask for, and delete or remove something only when the person explicitly asks to delete that specific thing.",
    ...lines,
    // In a chat, the workspace's "Changes from chat" decides (D169).
    ...(chat ? [chatChangesNote(chat).replace(/\n\s*/g, ' ')] : []),
    ...(connectors.some((c) => !c.write)
      ? [
          'A read-only service can be opened to changes by an owner in Settings → Integrations; until then, say what a person should do there.',
        ]
      : []),
  ].join('\n');
}

const FLOW_WRITE_INSTRUCTION = `## Flow
You can work in the team's Flow workspace with the mcp__flow__* tools, as the person who asked:
search and read, and also comment, post, assign, and create or update tasks, events and wiki
pages. Rules:
- Find things first and use exact IDs; don't guess people or projects.
- Do what the task asks and nothing more. Never message or assign people it doesn't name.
- When a tool returns a preview with a confirmToken, check it matches the request, then confirm.
- Delete or remove something only when the person explicitly asks to delete that specific thing.
- To copy a file into Flow, take the text from the file itself (cat), not from a summary. Text
  you were shown can hold masked stand-ins like <<phone-0>>; Flow refuses writes that contain them.
- Flow's firewall blocks some SQL-looking text (for example the words UNION and SELECT together)
  and answers with an HTML "403 Request blocked" page. Retrying the same text won't help:
  describe that fragment in words and point to the file.
- Finish with a short list of what you changed in Flow, with links.`;

/** Minimal socket surface (ws.WebSocket) so the hub is easy to test. */
export interface HubSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (data: Buffer | string) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'pong', listener: () => void): void;
  /** WebSocket ping and hard close, to notice connections that died silently (D94). */
  ping?(): void;
  terminate?(): void;
}

/** How often the server pings each worker; two missed answers drop the connection. */
/** Max turns of a chat answer, whichever agent answers, and with changes in a service (D203). */
const CHAT_TURNS = 50;
/** Reading a whole project (D248) opens many files. */
const STUDY_TURNS = 90;
/** Drawing the UI kit (D254): a theme, some parts and one screen, not the whole project. */
const KIT_TURNS = 40;
const CHAT_CHANGE_TURNS = 80;
const PING_MS = 20_000;
/** Waiting runs read at a time, and how many of them are looked at when every machine is busy. */
const DISPATCH_MAX = 500;
const DISPATCH_LOOK = 25;

interface Connection {
  workerId: string;
  orgId: string;
  socket: HubSocket;
  running: Set<string>;
  maxConcurrency: number;
  /** Installed Claude Code plugins reported in hello (D60). */
  plugins: string[];
  /** What those plugins offer as /commands (D175). */
  skills: PluginSkill[];
  /** The person this machine belongs to (D68). */
  ownerUserId: string | null;
  /** Only runs work its owner asked for (D82). */
  onlyOwner: boolean;
  /** Coding AIs installed on the machine (D96). */
  engines: EngineId[];
  /** The models an AI reported here, when it can say (D195, D197). */
  models: Map<EngineId, string[]>;
  /** AIs paused after a usage limit on this machine's account (D83), until when (ms). */
  paused: Map<EngineId, number>;
  /** Which AI runs each execution here (D96). */
  engineOf: Map<string, EngineId>;
  /** For log lines. */
  name: string;
  /** Who the machine is signed in as (D113): names only, kept in memory, never stored. */
  signIns: SignIn[];
  /** What this worker understands beyond protocol 1. */
  features: string[];
}

/** Whether a machine's sign-ins can push to a git host (D113). */
export function canPushTo(signIns: SignIn[], origin: string): boolean {
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  return signIns.some(
    (s) => s.canPush && (s.host === null ? s.tool === 'git' : s.host.toLowerCase() === host),
  );
}

export const LEASE_MS = 60_000;

/** First line of a failure reason, short enough for one log line. */
const clipReason = (reason: string | null | undefined) => {
  const line = reason?.split('\n')[0]?.trim();
  if (!line) return undefined;
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
};

/**
 * A run stopped because the machine's AI account hit its usage or rate limit (D83), in the words
 * Claude Code, Codex ("hit your usage limit") and Gemini CLI ("quota", "exhausted") use (D96);
 * OpenCode passes on its provider's ("rate limit", "quota"); Copilot has "premium requests".
 */
export const isUsageLimit = (reason: string | null) =>
  !!reason &&
  /usage limit|rate limit|limit reached|hit your limit|out of (extra )?usage|quota|resource_exhausted|exhausted your|premium request/i.test(
    reason,
  );

/** When the limit resets, if the message says ("…|1735689600", "resets 3pm", "try again at 3:52 PM"). */
export function usageResetAt(reason: string, now = Date.now()): number {
  const epoch = /\|(\d{10})\b/.exec(reason);
  if (epoch) return Number(epoch[1]) * 1000;
  const clock = /(?:resets?|try again)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(reason);
  if (clock) {
    const said = Number(clock[1]);
    // Without am or pm it is a 24-hour clock: "15:52" isn't 3:52 at night.
    const h = clock[3] ? (said % 12) + (clock[3].toLowerCase() === 'pm' ? 12 : 0) : said;
    const at = new Date(now);
    at.setHours(h, Number(clock[2] ?? 0), 0, 0);
    if (at.getTime() <= now) at.setDate(at.getDate() + 1);
    return at.getTime();
  }
  // Unknown: try again in an hour.
  return now + 60 * 60_000;
}

/** The branch a run builds on when it isn't the project's default (D226). */
const buildsOn = (t: {
  kind: string;
  base_branch: string | null;
  goal_branch: string | null;
  goal_base: string | null;
  goal_start: string | null;
}): string | null =>
  t.kind === 'work'
    ? (t.goal_branch ?? t.base_branch)
    : t.kind === 'plan'
      ? // Planned with the earlier work in it (D228).
        t.goal_start
        ? t.goal_branch
        : t.goal_base
      : null;

/**
 * Owns worker connections, dispatches queued executions (DB queue with leases, D7), and
 * applies worker messages to execution/task state. At-least-once delivery: events are
 * deduped by (execution, seq); results are ignored once an execution is terminal.
 */
export class WorkerHub {
  private readonly conns = new Map<string, Connection>();
  /** Which task a run streaming live text belongs to (D95). */
  private readonly partialTask = new Map<string, string>();
  private timers: NodeJS.Timeout[] = [];
  private dispatching = false;
  private dispatchAgain = false;
  /**
   * Runs being prepared for a machine (D133): the repository is made ready in the background,
   * so one slow fetch never holds up the other queued work. Each keeps its place on its
   * machine meanwhile.
   */
  private readonly preparing = new Set<string>();
  private readonly reserved = new Map<string, number>();
  /** A machine's work: what it runs plus what is being prepared for it. */
  private load = (c: Connection) => c.running.size + (this.reserved.get(c.workerId) ?? 0);

  /** Called after any task reaches a terminal state (used by the planning flow). */
  onTaskSettled: (taskId: string) => Promise<void> = async () => undefined;
  /**
   * A run was cut off by an outage, not by the agent (D94). Returns true when a new attempt
   * was queued to carry on, so the task is not treated as finished.
   */
  onInterrupted: (taskId: string, reason: string) => Promise<boolean> = async () => false;
  /** A run stopped at a usage limit carries on elsewhere (D108); set by the app. */
  onUsageLimit: (taskId: string, info: { engine: string; machine: string }) => Promise<boolean> =
    async () => false;
  /** Files attached to a task (D71); set by the app. */
  /** Flow access for a run (D75): set by the app when Flow is configured. */
  flowFor?: (
    executionId: string,
    orgId: string,
    userId: string | null,
  ) => Promise<{ path: string; token: string } | null>;
  /** Connectors a run may use (D92): set by the app. */
  /** A check task's command (D110, D116). Null: the check no longer exists. */
  checkCommandFor?: (
    automationId: string,
    taskId: string,
  ) => Promise<{ command: string; timeoutMinutes: number } | null>;
  /** A project's secrets for a run (D147). */
  secretsFor?: (projectId: string) => Promise<Record<string, string>>;
  /** The project's reference projects (D163), with the commit each mirror is at. */
  referencesFor?: (
    projectId: string,
    ownerUserId: string | null,
  ) => Promise<Assignment['references']>;
  connectorsFor?: (run: {
    executionId: string;
    orgId: string;
    kind: string;
  }) => Promise<{ key: string; name: string; path: string; token: string; write: boolean }[]>;
  loadAttachments: (
    orgId: string,
    ids: string[],
  ) => Promise<{ name: string; mime: string; data: string }[]> = async () => [];

  /** Called before an assignment is sent (prepares the server git mirror, D47). */
  prepareAssignment: (a: Assignment) => Promise<void> = async () => undefined;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly bus: LiveBus,
    private readonly log: Logger = silentLogger,
    /** Lease length; shorter in tests to simulate a dead worker quickly. */
    private readonly leaseMs = LEASE_MS,
  ) {}

  private leaseUntil() {
    return new Date(Date.now() + this.leaseMs).toISOString();
  }

  private get sweepMs() {
    return Math.min(5_000, this.leaseMs / 2);
  }
  private lastTick = Date.now();

  start() {
    // After a restart, machines that kept working get a full lease to reconnect and report
    // back before their tasks count as lost (D94).
    void this.renewAllLeases().catch((err) => this.log.error('Could not renew leases', err));
    this.lastTick = Date.now();
    this.timers.push(setInterval(() => void this.tick(), this.sweepMs));
    this.timers.push(setInterval(() => void this.dispatch(), 3_000));
  }

  /**
   * The lease sweep, unless this computer just woke up: while it slept (or the process was
   * paused) no worker could reach it, so every running task gets a fresh lease instead of
   * being declared lost (D94).
   */
  private async tick() {
    const now = Date.now();
    const gap = now - this.lastTick;
    this.lastTick = now;
    try {
      if (gap > Math.max(15_000, this.sweepMs * 3)) {
        const renewed = await this.renewAllLeases();
        this.log.warn(
          `Woke up after ${formatDuration(gap)}: giving machines time to reconnect`,
          renewed ? { running: renewed } : undefined,
        );
        return;
      }
      await this.sweepLeases();
    } catch (err) {
      this.log.error('Lease check failed', err);
    }
  }

  /** Give every running task a fresh lease. Returns how many there were. */
  private async renewAllLeases() {
    const res = await this.db
      .updateTable('executions')
      .set({ lease_expires_at: this.leaseUntil() })
      .where('status', 'in', ['leased', 'running'])
      .executeTakeFirst();
    return Number(res.numUpdatedRows ?? 0n);
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const c of this.conns.values()) c.socket.close(1001, 'Server shutting down');
    this.conns.clear();
  }

  isOnline = (workerId: string) => this.conns.has(workerId);

  /** "Only my tasks" changed on the Workers page (D82). */
  setOnlyOwner(workerId: string, onlyOwner: boolean) {
    const conn = this.conns.get(workerId);
    if (conn) conn.onlyOwner = onlyOwner;
    void this.dispatch();
  }

  /** The AIs a connected worker can use right now: installed and not paused (D83, D96). */
  private available(c: Connection, now = Date.now()): EngineId[] {
    return c.engines.filter((e) => !((c.paused.get(e) ?? 0) > now));
  }

  /** Whether a worker is paused after a usage limit on every AI it has (D83). */
  pauseOf = (workerId: string): { until: string; reason: string } | null => {
    const c = this.conns.get(workerId);
    const now = Date.now();
    if (!c?.engines.length || this.available(c, now).length) return null;
    const until = Math.min(...c.engines.map((e) => c.paused.get(e) ?? now));
    const reason =
      c.engines.length === 1
        ? `${ENGINES[c.engines[0]!].short} usage limit reached`
        : 'Usage limit reached on every AI on this machine';
    return { until: new Date(until).toISOString(), reason };
  };

  /** Until when each of a worker's AIs is paused (D96); absent = not paused. */
  enginePauses = (workerId: string): Map<EngineId, string> => {
    const c = this.conns.get(workerId);
    const now = Date.now();
    const out = new Map<EngineId, string>();
    for (const [engine, until] of c?.paused ?? []) {
      if (until > now) out.set(engine, new Date(until).toISOString());
    }
    return out;
  };

  /** Connected machines' AIs, for the AI overview (D96). */
  readonly live: LiveEngines = {
    connected: (orgId) => {
      const now = Date.now();
      return [...this.conns.entries()]
        .filter(([, c]) => c.orgId === orgId)
        .map(([workerId, c]) => ({
          workerId,
          engines: c.engines,
          paused: c.engines.filter((e) => (c.paused.get(e) ?? 0) > now),
        }));
    },
  };

  /** Record a new owner for a connected worker (D68). */
  setOwner(workerId: string, ownerUserId: string | null) {
    const conn = this.conns.get(workerId);
    if (conn) conn.ownerUserId = ownerUserId;
  }

  /** A renamed worker shows its new name in log lines (D99). */
  setName(workerId: string, name: string) {
    const conn = this.conns.get(workerId);
    if (conn) conn.name = name;
  }

  /**
   * What the workspace's online machines offer as plugin /commands (D175), and which plugins
   * at least one of them has installed.
   */
  pluginSkills(orgId: string): { skills: PluginSkill[]; installed: Set<string> } {
    const seen = new Map<string, PluginSkill>();
    const installed = new Set<string>();
    for (const c of this.conns.values()) {
      if (c.orgId !== orgId) continue;
      for (const p of c.plugins) installed.add(p);
      for (const s of c.skills) seen.set(`${s.plugin}/${s.name}`, s);
    }
    return { skills: [...seen.values()], installed };
  }

  /** Apply a new capacity to a connected worker and hand out work that now fits. */
  setCapacity(workerId: string, maxConcurrency: number) {
    const conn = this.conns.get(workerId);
    if (!conn) return;
    conn.maxConcurrency = maxConcurrency;
    void this.dispatch();
  }
  runningCount = (workerId: string) => this.conns.get(workerId)?.running.size ?? 0;

  /* ---------- Publishing with a person's own git (D80) ---------- */

  private publishes = new Map<
    string,
    { workerId: string; projectId: string; resolve: (r: PublishResult) => void }
  >();

  /** Branches being put into people's own folders (D127). */
  private fetches = new Map<
    string,
    { workerId: string; projectId: string; resolve: (r: FetchBranchResult) => void }
  >();

  /** Folder listings asked of people's own workers (D128). */
  /** Machines asked for their plan limits (D199), by request. */
  private limitReads = new Map<string, { workerId: string; done: () => void }>();
  private listings = new Map<
    string,
    { workerId: string; resolve: (r: ListFoldersResult) => void }
  >();

  /**
   * Browse for your project folder (D128): the folders in `path` on the person's own computer,
   * listed by their worker. Null when none of their workers is online.
   */
  async listFoldersOn(
    userId: string,
    path: string | null,
    timeoutMs = 15_000,
  ): Promise<ListFoldersResult | null> {
    const conn = [...this.conns.values()].find((c) => c.ownerUserId === userId);
    if (!conn) return null;
    const requestId = randomUUID();
    return new Promise<ListFoldersResult>((resolve) => {
      const timer = setTimeout(() => {
        this.listings.delete(requestId);
        resolve({
          type: 'list_folders_result',
          requestId,
          listing: null,
          error: 'Your worker did not answer. If it is an old version, update it.',
        });
      }, timeoutMs);
      this.listings.set(requestId, {
        workerId: conn.workerId,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      conn.socket.send(
        JSON.stringify({ type: 'list_folders', requestId, path } satisfies ServerToWorker),
      );
    });
  }

  /**
   * A worker asked to publish from this project, or to put one of its branches into its
   * person's folder (D127), may fetch it from the mirror (never push) while it does.
   */
  isPublishing = (workerId: string, projectId: string) =>
    [...this.publishes.values(), ...this.fetches.values(), ...this.setups.values()].some(
      (p) => p.workerId === workerId && p.projectId === projectId,
    );

  /** Projects being set up on people's own computers (D132). */
  private setups = new Map<
    string,
    { workerId: string; projectId: string; resolve: (r: SetupProjectResult) => void }
  >();

  /**
   * Set a project up on the person's own computer (D132): their worker checks a folder is a
   * clone of it, or clones it from here. While it does, that worker may read (never push) the
   * project. Null when none of their workers is online.
   */
  async setupProjectOn(
    userId: string,
    request: Omit<SetupProjectRequest, 'requestId'>,
    timeoutMs = request.action === 'clone' ? 31 * 60_000 : 30_000,
  ): Promise<SetupProjectResult | null> {
    const conn = [...this.conns.values()].find((c) => c.ownerUserId === userId);
    if (!conn) return null;
    const requestId = randomUUID();
    return new Promise<SetupProjectResult>((resolve) => {
      const timer = setTimeout(() => {
        this.setups.delete(requestId);
        resolve({
          type: 'setup_project_result',
          requestId,
          ok: false,
          error: 'Your worker did not answer in time. If it is an old version, update it.',
          folder: null,
        });
      }, timeoutMs);
      this.setups.set(requestId, {
        workerId: conn.workerId,
        projectId: request.projectId,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      conn.socket.send(
        JSON.stringify({
          type: 'setup_project',
          request: { ...request, requestId },
        } satisfies ServerToWorker),
      );
    });
  }

  /**
   * "Put it in my folder" (D127): ask the person's own worker to fetch a branch from the server
   * into their clone. Null when none of their workers is online.
   */
  async fetchInto(
    userId: string,
    request: Omit<FetchBranchRequest, 'requestId'>,
    timeoutMs = 120_000,
  ): Promise<FetchBranchResult | null> {
    const conn = [...this.conns.values()].find((c) => c.ownerUserId === userId);
    if (!conn) return null;
    const requestId = randomUUID();
    return new Promise<FetchBranchResult>((resolve) => {
      const timer = setTimeout(() => {
        this.fetches.delete(requestId);
        resolve({
          type: 'fetch_branch_result',
          requestId,
          ok: false,
          error: 'Your worker did not answer in time. If it is an old version, update it.',
          folder: null,
        });
      }, timeoutMs);
      this.fetches.set(requestId, {
        workerId: conn.workerId,
        projectId: request.projectId,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      conn.socket.send(
        JSON.stringify({
          type: 'fetch_branch',
          request: { ...request, requestId },
        } satisfies ServerToWorker),
      );
    });
  }

  /** Whether this person has a worker of their own online. */
  ownWorkerOnline = (userId: string) =>
    [...this.conns.values()].some((c) => c.ownerUserId === userId);

  /** Whether a machine is connected, and can say how much of its AI plans is used (D199). */
  limitsStatus = (workerId: string): 'online' | 'old' | 'offline' => {
    const conn = this.conns.get(workerId);
    return !conn ? 'offline' : conn.features.includes('plan-limits') ? 'online' : 'old';
  };

  /** Ask these machines for their plan limits (D199); done when all answered or took too long. */
  async refreshLimits(workerIds: string[], timeoutMs = 15_000): Promise<void> {
    await Promise.all(
      workerIds.map((workerId) => {
        const conn = this.conns.get(workerId);
        if (!conn?.features.includes('plan-limits')) return undefined;
        const requestId = randomUUID();
        return new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            this.limitReads.delete(requestId);
            resolve();
          };
          const timer = setTimeout(done, timeoutMs);
          this.limitReads.set(requestId, { workerId, done });
          conn.socket.send(
            JSON.stringify({ type: 'read_limits', requestId } satisfies ServerToWorker),
          );
        });
      }),
    );
  }

  /** This person's computers online now, and who each is signed in as (D113). */
  signInsOf = (userId: string) =>
    [...this.conns.values()]
      .filter((c) => c.ownerUserId === userId)
      .map((c) => ({ workerId: c.workerId, name: c.name, signIns: c.signIns }));

  /** Whether one of this person's online computers can push to this git host (D113). */
  ownComputerCanPush = (userId: string, origin: string) =>
    [...this.conns.values()].some((c) => c.ownerUserId === userId && canPushTo(c.signIns, origin));

  /**
   * Ask the person's own worker to push a branch to the real remote with that machine's git
   * login and open the pull/merge request. Null when none of their workers is online.
   */
  async publishFrom(
    userId: string,
    request: Omit<PublishRequest, 'requestId'>,
    timeoutMs = 180_000,
  ): Promise<PublishResult | null> {
    // Prefer the computer that is signed in to this host (D113).
    const mine = [...this.conns.values()].filter((c) => c.ownerUserId === userId);
    const conn = mine.find((c) => canPushTo(c.signIns, request.remote.origin)) ?? mine[0];
    if (!conn) return null;
    const requestId = randomUUID();
    return new Promise<PublishResult>((resolve) => {
      const timer = setTimeout(() => {
        this.publishes.delete(requestId);
        resolve({
          type: 'publish_result',
          requestId,
          ok: false,
          error: 'Your worker did not answer in time',
          headSha: null,
          url: null,
        });
      }, timeoutMs);
      this.publishes.set(requestId, {
        workerId: conn.workerId,
        projectId: request.projectId,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      conn.socket.send(
        JSON.stringify({
          type: 'publish',
          request: { ...request, requestId },
        } satisfies ServerToWorker),
      );
    });
  }

  /* ---------- Connections ---------- */

  handleSocket(socket: HubSocket) {
    let conn: Connection | null = null;
    let queue = Promise.resolve();
    const helloTimer = setTimeout(() => !conn && socket.close(4000, 'hello timeout'), 10_000);
    const send = (msg: ServerToWorker) => socket.send(JSON.stringify(msg));

    // A machine that slept or lost its network may never send "close": ping it, and drop the
    // connection when it stops answering, so its tasks follow the lease rules (D94).
    let answered = true;
    let pinger: NodeJS.Timeout | undefined;
    if (socket.ping && socket.terminate) {
      socket.on('pong', () => {
        answered = true;
      });
      pinger = setInterval(() => {
        if (!answered) return socket.terminate!();
        answered = false;
        try {
          socket.ping!();
        } catch {
          /* closing already */
        }
      }, PING_MS);
    }

    socket.on('message', (raw) => {
      // Process messages strictly in order (events before their result).
      queue = queue.then(async () => {
        let msg: WorkerToServer;
        try {
          msg = workerToServerSchema.parse(JSON.parse(raw.toString()));
        } catch {
          send({ type: 'error', message: 'Invalid message' });
          return;
        }
        try {
          if (!conn) {
            if (msg.type !== 'hello') return socket.close(4001, 'Expected hello');
            conn = await this.onHello(socket, msg);
            clearTimeout(helloTimer);
            return;
          }
          await this.onMessage(conn, msg);
        } catch (err) {
          this.log.error('Could not handle a worker message', err);
        }
      });
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      clearInterval(pinger);
      const c = conn;
      if (c && this.conns.get(c.workerId) === c) {
        this.conns.delete(c.workerId);
        this.bus.publish(c.orgId, { type: 'workers.updated' });
        this.log.warn(
          `Worker disconnected: ${c.name}`,
          c.running.size ? { running: c.running.size } : undefined,
        );
      }
      // In-flight executions keep their lease; the worker may reconnect and resume.
    });
  }

  private async onHello(socket: HubSocket, msg: Extract<WorkerToServer, { type: 'hello' }>) {
    if (msg.protocolVersion !== PROTOCOL_VERSION) {
      socket.send(
        JSON.stringify({ type: 'error', message: `Protocol ${msg.protocolVersion} not supported` }),
      );
      socket.close(4002, 'Unsupported protocol');
      return null;
    }
    const worker = await findWorkerByToken(this.db, msg.token);
    if (!worker) {
      socket.send(JSON.stringify({ type: 'error', message: 'Invalid worker credential' }));
      socket.close(4003, 'Unauthorized');
      return null;
    }

    this.conns.get(worker.id)?.socket.close(4004, 'Replaced by new connection');
    // Older workers only report Claude Code's version (D96).
    const before = storedEngines(worker.engines, worker.claude_version);
    const installed: InstalledEngine[] = (
      msg.caps.engines ?? storedEngines(null, msg.caps.claudeVersion)
    ).map((e) => keepLimits(e, before));
    await this.db
      .updateTable('workers')
      .set({
        os: msg.caps.os,
        claude_version: msg.caps.claudeVersion,
        plugins: JSON.stringify(msg.caps.plugins),
        engines: JSON.stringify(installed),
        last_seen_at: nowIso(),
      })
      .where('id', '=', worker.id)
      .execute();

    // Reconcile: keep executions both sides agree on; abort the rest.
    const owned = await this.db
      .selectFrom('executions')
      .select('id')
      .where('worker_id', '=', worker.id)
      .where('status', 'in', ['leased', 'running'])
      .execute();
    const ownedIds = new Set(owned.map((e) => e.id));
    // A run this machine kept going through an outage carries on if nobody has taken the
    // task over since (D94).
    for (const id of msg.running) {
      if (!ownedIds.has(id) && (await this.revive(worker.id, id))) ownedIds.add(id);
    }
    const keep = msg.running.filter((id) => ownedIds.has(id));
    const abort = msg.running.filter((id) => !ownedIds.has(id));
    for (const id of ownedIds) {
      if (!keep.includes(id)) await this.markLost(id, 'Worker restarted while running this task');
    }
    if (keep.length) {
      await this.db
        .updateTable('executions')
        .set({ lease_expires_at: this.leaseUntil() })
        .where('id', 'in', keep)
        .execute();
    }

    const conn: Connection = {
      workerId: worker.id,
      orgId: worker.organization_id,
      socket,
      running: new Set(keep),
      // Capacity is set by the owner on the Workers page (D62), not by the worker.
      maxConcurrency: worker.max_concurrency,
      plugins: msg.caps.plugins,
      skills: msg.caps.skills ?? [],
      ownerUserId: worker.owner_user_id,
      onlyOwner: worker.only_owner === 1,
      engines: installed.map((e) => e.id),
      models: new Map(installed.flatMap((e) => (e.models ? [[e.id, e.models] as const] : []))),
      paused: new Map(),
      engineOf: new Map(),
      name: worker.name,
      signIns: msg.caps.signIns ?? [],
      features: msg.caps.features,
    };
    this.conns.set(worker.id, conn);
    socket.send(
      JSON.stringify({
        type: 'welcome',
        workerId: worker.id,
        abort,
        features: ['partial-text', 'account-updates', 'caps-updates', 'plan-limits'],
      } satisfies ServerToWorker),
    );
    this.bus.publish(conn.orgId, { type: 'workers.updated' });
    this.log.success(`Worker connected: ${worker.name}`, {
      os: msg.caps.os,
      ai: installed.length
        ? installed.map((e) => `${ENGINES[e.id].short} ${e.version}`).join(', ')
        : 'none',
      agents: worker.max_concurrency,
    });
    if (!installed.length) {
      this.log.warn(
        `No coding AI is installed on ${worker.name} (${engineNames()}): it cannot run tasks`,
      );
    }
    void this.dispatch();
    return conn;
  }

  /** What a connected machine has now (D241): its AIs, their versions, models and accounts. */
  private async machineHas(conn: Connection, engines: InstalledEngine[]) {
    const row = await this.db
      .selectFrom('workers')
      .select(['engines', 'claude_version'])
      .where('id', '=', conn.workerId)
      .executeTakeFirst();
    const before = storedEngines(row?.engines ?? null, row?.claude_version ?? null);
    const now = engines.map((e) => keepLimits(e, before));
    await this.db
      .updateTable('workers')
      .set({
        engines: JSON.stringify(now),
        claude_version: now.find((e) => e.id === 'claude')?.version ?? null,
      })
      .where('id', '=', conn.workerId)
      .execute();
    conn.engines = now.map((e) => e.id);
    conn.models = new Map(now.flatMap((e) => (e.models ? [[e.id, e.models] as const] : [])));
    for (const e of now) {
      const last = before.find((b) => b.id === e.id);
      // The usage limit was the other account's (D83).
      if (last && accountKey(last) !== accountKey(e)) conn.paused.delete(e.id);
      if (!last) this.log.success(`${conn.name} has ${ENGINES[e.id].name} ${e.version} now`);
    }
  }

  /** The AI an execution was handed to (D96); Claude Code for runs from before. */
  private async engineOfExecution(executionId: string): Promise<EngineId> {
    const row = await this.db
      .selectFrom('executions')
      .select('engine')
      .where('id', '=', executionId)
      .executeTakeFirst();
    return (row?.engine as EngineId | null) ?? 'claude';
  }

  private async owned(conn: Connection, executionId: string) {
    return this.db
      .selectFrom('executions')
      .select(['id', 'task_id', 'status', 'plan_only'])
      .where('id', '=', executionId)
      .where('worker_id', '=', conn.workerId)
      .executeTakeFirst();
  }

  private async onMessage(conn: Connection, msg: WorkerToServer) {
    switch (msg.type) {
      case 'hello':
        return;
      case 'heartbeat': {
        // The machine's sign-ins changed (D113).
        if (msg.signIns) {
          conn.signIns = msg.signIns;
          this.bus.publish(conn.orgId, { type: 'workers.updated' });
        }
        // An AI came, went or was updated there, or its plugins changed (D241).
        if (msg.plugins) {
          conn.plugins = msg.plugins;
          conn.skills = msg.skills ?? [];
          await this.db
            .updateTable('workers')
            .set({ plugins: JSON.stringify(msg.plugins) })
            .where('id', '=', conn.workerId)
            .execute();
        }
        if (msg.engines) await this.machineHas(conn, msg.engines);
        if (msg.plugins || msg.engines) {
          this.bus.publish(conn.orgId, { type: 'workers.updated' });
          // Work may have waited for exactly this.
          void this.dispatch();
        }
        // An AI on the machine was signed in to another account (D122).
        if (msg.accounts) {
          const row = await this.db
            .selectFrom('workers')
            .select(['engines', 'claude_version'])
            .where('id', '=', conn.workerId)
            .executeTakeFirst();
          const engines = storedEngines(row?.engines ?? null, row?.claude_version ?? null).map(
            (e) => {
              const latest = msg.accounts!.find((a) => a.id === e.id);
              if (!latest) return e;
              const rest = { ...e };
              delete rest.account;
              delete rest.limits;
              return keepLimits(latest.account ? { ...rest, account: latest.account } : rest, [e]);
            },
          );
          await this.db
            .updateTable('workers')
            .set({ engines: JSON.stringify(engines) })
            .where('id', '=', conn.workerId)
            .execute();
          this.bus.publish(conn.orgId, { type: 'workers.updated' });
        }
        await this.db
          .updateTable('workers')
          .set({ last_seen_at: nowIso() })
          .where('id', '=', conn.workerId)
          .execute();
        if (msg.running.length) {
          const res = await this.db
            .updateTable('executions')
            .set({ lease_expires_at: this.leaseUntil() })
            .where('worker_id', '=', conn.workerId)
            .where('id', 'in', msg.running)
            .where('status', 'in', ['leased', 'running'])
            .executeTakeFirst();
          // Some lease ran out while the machine was still connected (this computer was
          // paused, say): take the run back if nobody else has the task, else stop it.
          if (Number(res.numUpdatedRows ?? 0n) < msg.running.length) {
            for (const id of msg.running) {
              if (conn.running.has(id)) continue;
              if (await this.revive(conn.workerId, id)) conn.running.add(id);
              else
                conn.socket.send(
                  JSON.stringify({
                    type: 'cancel',
                    executionId: id,
                    save: false,
                  } satisfies ServerToWorker),
                );
            }
          }
        }
        return;
      }
      case 'plan_limits': {
        // How much of its AIs' plans is used (D199). Its own id for a request is not trusted
        // to be another machine's.
        const row = await this.db
          .selectFrom('workers')
          .select(['engines', 'claude_version'])
          .where('id', '=', conn.workerId)
          .executeTakeFirst();
        const engines = storedEngines(row?.engines ?? null, row?.claude_version ?? null);
        for (const { id, windows, ageMs } of msg.limits) {
          const engine = engines.find((e) => e.id === id);
          const age = Math.min(ageMs, 60_000);
          if (engine) engine.limits = { at: new Date(Date.now() - age).toISOString(), windows };
        }
        if (msg.limits.length) {
          await this.db
            .updateTable('workers')
            .set({ engines: JSON.stringify(engines) })
            .where('id', '=', conn.workerId)
            .execute();
          this.bus.publish(conn.orgId, { type: 'limits.updated' });
        }
        const asked = msg.requestId ? this.limitReads.get(msg.requestId) : undefined;
        if (asked?.workerId === conn.workerId) asked.done();
        return;
      }
      case 'accept': {
        const e = await this.owned(conn, msg.executionId);
        if (!e || e.status !== 'leased') return;
        const now = nowIso();
        await this.db
          .updateTable('executions')
          .set({
            status: 'running',
            started_at: now,
            lease_expires_at: this.leaseUntil(),
            agent_state: 'thinking',
          })
          .where('id', '=', e.id)
          .execute();
        await this.db
          .updateTable('tasks')
          .set({ status: 'running', updated_at: now })
          .where('id', '=', e.task_id)
          .execute();
        void this.logTask(e.task_id, (t) =>
          this.log.info(
            `${t.kind === 'chat' ? 'Answering' : t.kind === 'check' ? 'Checking' : t.kind === 'plan' ? 'Planning' : 'Started'}: ${t.title}`,
            {
              worker: conn.name,
            },
          ),
        );
        this.bus.publish(conn.orgId, { type: 'task.updated', taskId: e.task_id });
        return;
      }
      case 'reject': {
        const e = await this.owned(conn, msg.executionId);
        conn.running.delete(msg.executionId);
        conn.engineOf.delete(msg.executionId);
        if (!e || e.status !== 'leased') return;
        await this.db
          .updateTable('executions')
          .set({ status: 'queued', worker_id: null, lease_expires_at: null })
          .where('id', '=', e.id)
          .execute();
        setTimeout(() => void this.dispatch(), 1_000);
        return;
      }
      case 'event': {
        const e = await this.owned(conn, msg.executionId);
        if (!e) return;
        const at = nowIso();
        const inserted = await this.db
          .insertInto('execution_events')
          .values({
            execution_id: e.id,
            seq: msg.seq,
            event: JSON.stringify(msg.event),
            created_at: at,
          })
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        if (Number(inserted.numInsertedOrUpdatedRows ?? 0n) === 0) return; // duplicate after reconnect

        const state = stateForEvent(msg.event);
        const done = msg.event.type === 'done' ? msg.event : null;
        if (state || done) {
          await this.db
            .updateTable('executions')
            .set({
              ...(state && { agent_state: state }),
              ...(done && {
                summary: done.summary,
                cost_usd: done.costUsd === null ? null : String(done.costUsd),
                tokens_in: done.tokensIn,
                tokens_out: done.tokensOut,
              }),
            })
            .where('id', '=', e.id)
            .execute();
        }
        this.bus.publish(conn.orgId, {
          type: 'execution.event',
          taskId: e.task_id,
          executionId: e.id,
          seq: msg.seq,
          at,
          event: msg.event,
        });
        return;
      }
      case 'partial': {
        // Live text (D95): straight to the browsers, never stored. Only for runs this worker
        // has; the task is looked up once per run.
        if (!conn.running.has(msg.executionId)) return;
        let taskId = this.partialTask.get(msg.executionId);
        if (!taskId) {
          const e = await this.owned(conn, msg.executionId);
          if (!e) return;
          taskId = e.task_id;
          this.partialTask.set(msg.executionId, taskId);
          if (this.partialTask.size > 500) {
            const oldest = this.partialTask.keys().next().value;
            if (oldest) this.partialTask.delete(oldest);
          }
        }
        this.bus.publish(conn.orgId, {
          type: 'execution.partial',
          taskId,
          executionId: msg.executionId,
          text: msg.text,
        });
        return;
      }
      case 'publish_result': {
        const waiting = this.publishes.get(msg.requestId);
        // Only the worker that was asked may answer.
        if (!waiting || waiting.workerId !== conn.workerId) return;
        this.publishes.delete(msg.requestId);
        waiting.resolve(msg);
        return;
      }
      case 'fetch_branch_result': {
        const waiting = this.fetches.get(msg.requestId);
        // Only the worker that was asked may answer.
        if (!waiting || waiting.workerId !== conn.workerId) return;
        this.fetches.delete(msg.requestId);
        waiting.resolve(msg);
        return;
      }
      case 'setup_project_result': {
        const waiting = this.setups.get(msg.requestId);
        // Only the worker that was asked may answer.
        if (!waiting || waiting.workerId !== conn.workerId) return;
        this.setups.delete(msg.requestId);
        waiting.resolve(msg);
        return;
      }
      case 'list_folders_result': {
        const waiting = this.listings.get(msg.requestId);
        // Only the worker that was asked may answer.
        if (!waiting || waiting.workerId !== conn.workerId) return;
        this.listings.delete(msg.requestId);
        waiting.resolve(msg);
        return;
      }
      case 'result': {
        conn.running.delete(msg.executionId);
        this.partialTask.delete(msg.executionId);
        let e = await this.owned(conn, msg.executionId);
        // Finished during an outage after its lease ran out: keep the result if nobody has
        // taken the task over since (D94).
        if (e?.status === 'lost' && (await this.revive(conn.workerId, e.id))) {
          e = await this.owned(conn, msg.executionId);
        }
        if (!e || (TERMINAL_EXECUTION as readonly string[]).includes(e.status)) return;
        // The machine's Claude account hit its limit (D83): pause this worker until it resets
        // so it takes no more work, and say so on the task.
        const engine = conn.engineOf.get(msg.executionId) ?? (await this.engineOfExecution(e.id));
        conn.engineOf.delete(msg.executionId);
        const limited = msg.status === 'failed' && isUsageLimit(msg.reason);
        if (limited) {
          const resetAt = usageResetAt(msg.reason ?? '');
          conn.paused.set(engine, resetAt);
          const name = ENGINES[engine].short;
          const until = new Date(resetAt).toLocaleString();
          const others = this.available(conn).length > 0;
          msg.reason = `${name} usage limit reached on this machine's account (it resets around ${until}). The work so far is saved on the task branch: continue on another machine${others ? ' or with another AI' : ''}, or retry after the reset. (${msg.reason ?? ''})`;
          this.log.warn(`${conn.name} hit its ${name} usage limit: paused until ${until}`);
          this.bus.publish(conn.orgId, { type: 'workers.updated' });
        }
        const now = nowIso();
        // A standalone job that changed no files (it answered, wrote in a service, posted
        // something) is simply done: there is nothing to review (D114). Tasks in a goal keep
        // their review, since the goal's merge order depends on them.
        // A proposed plan (D155) always waits for a person.
        const nothingToReview =
          msg.status === 'succeeded' &&
          msg.changes.length === 0 &&
          Number(e.plan_only) !== 1 &&
          // One that asked a question, or for a key, waits for the person (D176, D260).
          !needsPerson(
            (
              await this.db
                .selectFrom('executions')
                .select('summary')
                .where('id', '=', e.id)
                .executeTakeFirst()
            )?.summary ?? null,
          ) &&
          !!(await this.db
            .selectFrom('tasks')
            .select('id')
            .where('id', '=', e.task_id)
            .where('kind', '=', 'work')
            .where('goal_id', 'is', null)
            .executeTakeFirst());
        const taskStatus =
          msg.status === 'succeeded' ? (nothingToReview ? 'accepted' : 'review') : msg.status;
        const agentState =
          msg.status === 'succeeded'
            ? nothingToReview
              ? 'idle'
              : 'waiting_review'
            : msg.status === 'failed'
              ? 'failed'
              : 'idle';
        await this.db.transaction().execute(async (trx) => {
          await trx
            .updateTable('executions')
            .set({
              status: msg.status,
              ended_at: now,
              lease_expires_at: null,
              exit_reason: msg.reason,
              head_sha: msg.headSha,
              changes: JSON.stringify(msg.changes),
              tests: msg.tests && JSON.stringify(msg.tests),
              agent_state: agentState,
            })
            .where('id', '=', e.id)
            .execute();
          await trx
            .updateTable('tasks')
            .set({ status: taskStatus, updated_at: now })
            .where('id', '=', e.task_id)
            .execute();
        });
        // A move waits for this (D139): the saved work is on record now.
        this.stopping.get(e.id)?.();
        this.stopping.delete(e.id);
        const reason = msg.reason;
        void this.logTask(e.task_id, (t) => {
          const meta = { worker: conn.name, took: t.took };
          if (msg.status === 'succeeded')
            this.log.success(
              `${t.kind === 'work' && !nothingToReview ? 'Ready for review' : 'Finished'}: ${t.title}`,
              meta,
            );
          else if (msg.status === 'failed')
            this.log.error(`Failed: ${t.title}`, undefined, {
              ...meta,
              reason: clipReason(reason),
            });
          else this.log.info(`Cancelled: ${t.title}`, meta);
        });
        // At a usage limit the work carries on by itself on a machine with capacity (D108).
        if (limited) {
          let continued = false;
          try {
            continued = await this.onUsageLimit(e.task_id, {
              engine: ENGINES[engine].short,
              machine: conn.name,
            });
          } catch (err) {
            this.log.error('Could not continue after a usage limit', err, { task: e.task_id });
          }
          if (continued) {
            void this.logTask(e.task_id, (t) =>
              this.log.info(`Continuing on another machine after a usage limit: ${t.title}`),
            );
            this.bus.publish(conn.orgId, { type: 'task.updated', taskId: e.task_id });
            void this.dispatch();
            return;
          }
        }
        this.bus.publish(conn.orgId, { type: 'task.updated', taskId: e.task_id });
        await this.settled(e.task_id);
        void this.dispatch();
        return;
      }
    }
  }

  /**
   * Print a line about a task once its title is known. Off the hot path: never awaited, and
   * a failed lookup only skips the line.
   */
  private async logTask(
    taskId: string,
    write: (t: { title: string; kind: string; took: string | undefined }) => void,
  ) {
    if (!this.log.enabled('info') && !this.log.enabled('error')) return;
    try {
      const t = await this.db
        .selectFrom('tasks')
        .leftJoin('executions', (j) =>
          j
            .onRef('executions.task_id', '=', 'tasks.id')
            .on('executions.started_at', 'is not', null),
        )
        .select(['tasks.title', 'tasks.kind', 'executions.started_at', 'executions.ended_at'])
        .where('tasks.id', '=', taskId)
        .orderBy('executions.started_at', 'desc')
        .executeTakeFirst();
      if (!t) return;
      const took =
        t.started_at && t.ended_at
          ? formatDuration(Date.parse(t.ended_at) - Date.parse(t.started_at))
          : undefined;
      write({ title: t.title, kind: t.kind, took });
    } catch {
      /* logging must never break the hub */
    }
  }

  private async settled(taskId: string) {
    try {
      await this.onTaskSettled(taskId);
    } catch (err) {
      this.log.error('Follow-up after a task finished failed', err, { task: taskId });
    }
  }

  /** Drop a worker connection (e.g. after its credential is revoked). */
  disconnect(workerId: string) {
    this.conns.get(workerId)?.socket.close(4005, 'Credential revoked');
    this.conns.delete(workerId);
  }

  /* ---------- Dispatch & leases ---------- */

  /** Assign queued executions to connected workers with free capacity. Re-entrant safe. */
  async dispatch(): Promise<void> {
    if (this.dispatching) {
      this.dispatchAgain = true;
      return;
    }
    this.dispatching = true;
    try {
      do {
        this.dispatchAgain = false;
        await this.dispatchOnce();
      } while (this.dispatchAgain);
    } catch (err) {
      this.log.error('Could not hand out queued tasks', err);
    } finally {
      this.dispatching = false;
    }
  }

  private async dispatchOnce() {
    if (this.conns.size === 0) return;
    const queued = await this.db
      .selectFrom('executions')
      .innerJoin('tasks', 'tasks.id', 'executions.task_id')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .leftJoin('goals', 'goals.id', 'tasks.goal_id')
      .select([
        'goals.created_by as goal_creator',
        'goals.assignee_id as goal_assignee',
        'goals.id as goal_id',
        'goals.token_limit',
        'tasks.assignee_id',
        'executions.id',
        'executions.organization_id',
        'executions.task_id',
        'executions.wait_reason',
        'executions.pinned_user_id',
        'executions.attempt',
        'tasks.created_by',
        'tasks.quick',
        'tasks.kind',
        'tasks.automation_id',
        'projects.harness_enabled',
        'projects.harness_plugins',
        'projects.id as project_id',
        'projects.worker_ids',
      ])
      .where('executions.status', '=', 'queued')
      // People's work first; automations' runs wait behind it (D110).
      .orderBy(sql`case when tasks.automation_id is null then 0 else 1 end`)
      .orderBy('executions.created_at')
      .limit(DISPATCH_MAX)
      .execute();

    // What each goal with a limit used so far (D263).
    const used = new Map<string, number>();
    const names = new Map<string, string>();
    const nameOf = async (userId: string) => {
      if (!names.has(userId)) {
        const u = await this.db
          .selectFrom('users')
          .select('name')
          .where('id', '=', userId)
          .executeTakeFirst();
        names.set(userId, u?.name ?? 'their');
      }
      return names.get(userId)!;
    };

    // Who has a machine of their own (online or not), so their work stays on it (D120).
    const owners = new Map<string, boolean>();
    const ownsMachine = async (orgId: string, userId: string | null) => {
      if (!userId) return false;
      if (!owners.has(userId)) {
        const own = await this.db
          .selectFrom('workers')
          .select('id')
          .where('organization_id', '=', orgId)
          .where('owner_user_id', '=', userId)
          .where('revoked_at', 'is', null)
          .executeTakeFirst();
        owners.set(userId, Boolean(own));
      }
      return owners.get(userId)!;
    };

    // People who open only some projects (D217): the others' code never goes to their machines.
    const limited = new Map<string, string[]>();
    for (const m of await this.db
      .selectFrom('users')
      .leftJoin('project_members', 'project_members.user_id', 'users.id')
      .select(['users.id', 'users.role', 'project_members.project_id'])
      .where((eb) =>
        eb.or([
          eb.and([eb('users.role', '=', 'member'), eb('users.all_projects', '=', 0)]),
          // Business people (D218) and clients (D224) get no code at all.
          eb('users.role', 'in', ['business', 'client']),
        ]),
      )
      .execute()) {
      const theirs = limited.get(m.id) ?? [];
      if (m.project_id && m.role === 'member') theirs.push(m.project_id);
      limited.set(m.id, theirs);
    }
    const opensProject = (userId: string | null, projectId: string) =>
      !userId || opens(limited.get(userId) ?? null, projectId);

    for (const [i, q] of queued.entries()) {
      // Runs that can't start must not hide newer ones that can: look on while a machine is free.
      if (
        i >= DISPATCH_LOOK &&
        ![...this.conns.values()].some((c) => this.load(c) < c.maxConcurrency)
      ) {
        break;
      }
      // Already being prepared for a machine (D133): it is on its way.
      if (this.preparing.has(q.id)) continue;
      // The goal is at its token limit (D263): nothing new starts until someone gives it more.
      if (q.goal_id && q.token_limit !== null && q.kind !== 'chat') {
        if (!used.has(q.goal_id)) used.set(q.goal_id, await tokensOfGoal(this.db, q.goal_id));
        const limit = Number(q.token_limit);
        if (used.get(q.goal_id)! >= limit) {
          await this.setWaitReason(
            q,
            `Paused: this goal used its ${tokensText(limit)} tokens. Give it more on the goal's page`,
          );
          continue;
        }
      }
      // Whose machines and AI account run it: the person it's assigned to (D183), else who asked.
      const assigned = q.assignee_id ?? q.goal_assignee ?? null;
      const requester = assigned ?? q.goal_creator ?? q.created_by;
      // Work of someone with their own machine runs on it, with their own AI account, or on a
      // Shared machine: never on another person's computer (D120).
      const ownOnly = await ownsMachine(q.organization_id, requester);
      // Which AI (D96): the task's, its agent's or the workspace's; null = what each machine has.
      const choice = await resolveAiChoice(this.db, q.task_id);
      // Only workers that have the project's required plugins may run it (D60); plugins are
      // Claude Code's, so such a project runs on Claude Code unless an AI was chosen.
      const required = q.harness_enabled === 1 ? (JSON.parse(q.harness_plugins) as string[]) : [];
      const now = Date.now();
      /** The AI this machine would use for the task, among those it has (paused or not). */
      const engineAmong = (engines: EngineId[]): EngineId | null => {
        if (choice.engine) return engines.includes(choice.engine) ? choice.engine : null;
        if (required.length) return engines.includes('claude') ? 'claude' : null;
        return firstEngine(engines);
      };
      /** Whether the machine has the chosen model; yes when it doesn't say, or can't list all. */
      const modelOk = (c: Connection) => {
        // Where Worklyn knows models itself, the list is a menu, not a limit (D197): a model typed
        // in may be valid and simply not listed.
        if (!choice.engine || ENGINES[choice.engine].models.length) return true;
        const models = c.models.get(choice.engine);
        if (!models || !choice.model || models.length >= MAX_REPORTED_MODELS) return true;
        return models.includes(choice.model);
      };
      const pluginsOk = (c: Connection, engine: EngineId | null) =>
        engine !== 'claude' || resolvePlugins(required, c.plugins).missing.length === 0;

      // A project can be limited to some machines (D103).
      const projectWorkers = q.worker_ids ? (JSON.parse(q.worker_ids) as string[]) : null;
      const orgConns = [...this.conns.values()].filter(
        (c) =>
          c.orgId === q.organization_id &&
          (!projectWorkers || projectWorkers.includes(c.workerId)) &&
          opensProject(c.ownerUserId, q.project_id),
      );
      const anyOnline = [...this.conns.values()].some((c) => c.orgId === q.organization_id);
      // "Continue on my machine" (D83): only that person's machines; "Only my tasks" machines
      // (D82) take their owner's work only.
      // Assigned work (D183) runs only on that person's own machines, with their AI account.
      const allowed = orgConns.filter((c) =>
        q.pinned_user_id
          ? c.ownerUserId === q.pinned_user_id
          : assigned
            ? c.ownerUserId === assigned
            : ownOnly
              ? c.ownerUserId === requester || c.ownerUserId === null
              : !c.onlyOwner || c.ownerUserId === requester,
      );
      // Whose machine the work is waiting for, when it may only run on one person's machines.
      const waitingOn = q.pinned_user_id ?? assigned ?? (ownOnly ? requester : null);
      const withEngine = allowed.filter((c) => engineAmong(c.engines) !== null && modelOk(c));
      const withPlugins = withEngine.filter((c) => pluginsOk(c, engineAmong(c.engines)));
      const eligible = withPlugins.filter((c) => {
        const engine = engineAmong(this.available(c, now));
        return engine !== null && pluginsOk(c, engine);
      });

      let waitReason: string | null = null;
      if (anyOnline && eligible.length === 0) {
        const wanted = choice.engine ? ENGINES[choice.engine].name : null;
        // AIs that are there but only run when a person picks them (D195).
        const byHand = ENGINE_ORDER.filter(
          (id) => !AUTOMATIC_ENGINES.includes(id) && allowed.some((c) => c.engines.includes(id)),
        );
        if (waitingOn && !opensProject(waitingOn, q.project_id)) {
          waitReason = `Waiting: ${await nameOf(waitingOn)} can no longer open this project. Run it on your machine, or assign it to someone`;
        } else if (orgConns.length === 0) {
          waitReason = "Waiting for one of this project's machines to come online";
        } else if (allowed.length === 0) {
          waitReason = waitingOn
            ? `Waiting for ${await nameOf(waitingOn)}'s machine to come online: it runs on their own machine and AI account`
            : requester
              ? `Waiting for ${await nameOf(requester)}'s worker: the other machines only run their owners' work`
              : "Waiting for a worker: the online machines only run their owners' work";
        } else if (withEngine.length === 0) {
          waitReason = wanted
            ? allowed.some((c) => c.engines.includes(choice.engine!))
              ? `Waiting for a machine where ${wanted} has the model ${choice.model}. Add it there (it shows within an hour, or restart Worklyn), or pick another model`
              : `Waiting for a machine with ${wanted}`
            : required.length
              ? `Waiting for a worker with Claude Code and: ${required.join(', ')}`
              : byHand.length
                ? `Waiting: ${engineNames(byHand)} is never picked automatically. Choose it under Settings → AI, or for this task`
                : `Waiting for a machine with a coding AI (${engineNames()})`;
        } else if (withPlugins.length === 0) {
          waitReason = waitingOn
            ? `Waiting: ${await nameOf(waitingOn)}'s machine needs the Claude Code plugin ${required.join(', ')} for this project. Install it there, and it starts`
            : `Waiting for a worker with: ${required.join(', ')}`;
        } else {
          // Every machine that could run it hit its AI's usage limit (D83).
          const soonest = Math.min(
            ...withPlugins.map((c) => c.paused.get(engineAmong(c.engines)!) ?? now),
          );
          const name = wanted ?? ENGINES[engineAmong(withPlugins[0]!.engines)!].short;
          const at = new Date(soonest).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });
          waitReason = waitingOn
            ? `Waiting: ${await nameOf(waitingOn)}'s machine hit its ${name} usage limit (until ${at})`
            : `Waiting: the machines hit their ${name} usage limit (until ${at}). Continue it on your machine${choice.engine ? ' or pick another AI' : ''} to go on now.`;
        }
      }
      await this.setWaitReason(q, waitReason);
      // Prefer the requester's own machine (their AI account), then the least busy (D68).
      // An automation's run takes only an idle machine, one at a time (D110).
      // A machine's load counts runs being prepared for it too (D133).
      // A chat follow-up prefers the machine holding its earlier session (D137).
      // A skill session's answer (D176) continues the session that asked, the same way.
      const session =
        q.kind === 'chat'
          ? await this.chatSession(q.task_id)
          : q.kind === 'work' && q.attempt > 1
            ? await this.skillSession(q.task_id, q.id)
            : null;
      const conn = eligible
        .filter((c) => (q.automation_id ? this.load(c) === 0 : this.load(c) < c.maxConcurrency))
        .sort(
          (a, b) =>
            Number(b.ownerUserId === requester) - Number(a.ownerUserId === requester) ||
            Number(b.workerId === session?.workerId) - Number(a.workerId === session?.workerId) ||
            this.load(a) - this.load(b),
        )[0];
      if (!conn) continue;
      const engine = engineAmong(this.available(conn, now))!;
      // A quick task's first attempt may run on the AI's fastest model (D107).
      const model = runModel(
        engine,
        choice.engine ? choice.model : null,
        {
          task: q.quick === 1,
          attempt: q.attempt,
          enabled: await this.quickFast(q.organization_id),
        },
        conn.models.get(engine),
      );

      const assignment = await this.buildAssignment(q.id, engine, model, conn.ownerUserId);
      if (!assignment) {
        await this.failExecution(
          q.id,
          'Task configuration is incomplete (missing agent or project)',
        );
        continue;
      }
      // Same machine and same AI as the earlier answer: continue that session (D137).
      if (session && session.workerId === conn.workerId && session.engine === engine) {
        assignment.resume = { sessionId: session.sessionId, prompt: session.prompt };
      }
      // Prepared in the background (D133): the loop goes on to the next queued run at once.
      // The run keeps its place on this machine meanwhile.
      this.preparing.add(q.id);
      this.reserved.set(conn.workerId, (this.reserved.get(conn.workerId) ?? 0) + 1);
      void this.prepareAndAssign(q.id, conn, assignment, engine, model);
    }
  }

  /** Why a queued run waits, shown on its task; null = it can start. */
  private async setWaitReason(
    q: { id: string; organization_id: string; task_id: string; wait_reason: string | null },
    reason: string | null,
  ) {
    if (reason === q.wait_reason) return;
    await this.db
      .updateTable('executions')
      .set({ wait_reason: reason })
      .where('id', '=', q.id)
      .execute();
    this.bus.publish(q.organization_id, { type: 'task.updated', taskId: q.task_id });
  }

  /**
   * Make the repository ready for a run, then hand it to its machine (D133). Prepared before
   * the claim, so a slow first clone can't eat into the lease.
   */
  private async prepareAndAssign(
    executionId: string,
    conn: Connection,
    assignment: Assignment,
    engine: EngineId,
    model: string | null,
  ) {
    let assigned = false;
    try {
      try {
        await this.prepareAssignment(assignment);
      } catch (err) {
        await this.failExecution(
          executionId,
          `Could not prepare the repository: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      // Atomic claim: only one dispatcher/worker can move it out of "queued".
      const claimed = await this.db
        .updateTable('executions')
        .set({
          status: 'leased',
          worker_id: conn.workerId,
          lease_expires_at: this.leaseUntil(),
          wait_reason: null,
          engine,
          model,
        })
        .where('id', '=', executionId)
        .where('status', '=', 'queued')
        .executeTakeFirst();
      if (Number(claimed.numUpdatedRows) !== 1) return;
      // Handed to someone else meanwhile: its branch has their name now (D213). Prepare it again;
      // from the claim on, the name can't change.
      const now = await this.db
        .selectFrom('tasks')
        .leftJoin('goals', 'goals.id', 'tasks.goal_id')
        .select([
          'tasks.branch',
          'tasks.kind',
          'tasks.base_branch',
          'goals.branch as goal_branch',
          'goals.base_branch as goal_base',
          'goals.start_branch as goal_start',
        ])
        .where('tasks.id', '=', assignment.taskId)
        .executeTakeFirst();
      const renamed =
        now?.branch !== assignment.branch ||
        // A chat's is the task it talks about.
        (!assignment.readOnly &&
          assignment.goalBranch !== null &&
          buildsOn(now) !== assignment.goalBranch);
      if (renamed || this.conns.get(conn.workerId) !== conn) {
        // Or the worker dropped while we prepared; put it back for the next worker.
        await this.db
          .updateTable('executions')
          .set({ status: 'queued', worker_id: null, lease_expires_at: null })
          .where('id', '=', executionId)
          // Cancelled in the meantime stays cancelled.
          .where('status', '=', 'leased')
          .execute();
        return;
      }
      conn.running.add(executionId);
      conn.engineOf.set(executionId, engine);
      conn.socket.send(JSON.stringify({ type: 'assign', assignment } satisfies ServerToWorker));
      assigned = true;
      this.log.debug(`Assigned to ${conn.name}`, { execution: executionId });
    } catch (err) {
      this.log.error('Could not hand out a run', err, { execution: executionId });
    } finally {
      this.preparing.delete(executionId);
      const left = (this.reserved.get(conn.workerId) ?? 1) - 1;
      if (left > 0) this.reserved.set(conn.workerId, left);
      else this.reserved.delete(conn.workerId);
      // A place freed up, or the run is back in the queue: look again.
      if (!assigned) void this.dispatch();
    }
  }

  /**
   * The earlier answer in the same chat (D137), when its AI session can be continued: same
   * agent, finished well, with a session id. The new prompt is only the new message.
   */
  /**
   * The AI session a skill session's next attempt continues (D176): the attempt before it,
   * if it finished, and the answer to send it.
   */
  private async skillSession(
    taskId: string,
    executionId: string,
  ): Promise<{ workerId: string; engine: string; sessionId: string; prompt: string } | null> {
    const task = await this.db
      .selectFrom('tasks')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .select(['tasks.description', 'projects.harness_enabled'])
      .where('tasks.id', '=', taskId)
      .executeTakeFirst();
    const command = task && skillCommand(task.description);
    if (!command || (task.harness_enabled !== 1 && !isBuiltinCommand(command))) return null;
    const now = await this.db
      .selectFrom('executions')
      .select(['attempt', 'feedback', 'plan_only'])
      .where('id', '=', executionId)
      .executeTakeFirst();
    if (!now?.feedback?.trim() || Number(now.plan_only) === 1) return null;
    const before = await this.db
      .selectFrom('executions')
      .select(['id', 'status', 'worker_id', 'engine'])
      .where('task_id', '=', taskId)
      .where('attempt', '<', now.attempt)
      .orderBy('attempt', 'desc')
      .executeTakeFirst();
    if (before?.status !== 'succeeded' || !before.worker_id || !before.engine) return null;
    const sessionId = await this.sessionIdOf(before.id);
    if (!sessionId) return null;
    return {
      workerId: before.worker_id,
      engine: before.engine,
      sessionId,
      prompt: skillAnswerPrompt(now.feedback.trim()),
    };
  }

  /** The AI session id a run reported in its "started" event, among its first few. */
  private async sessionIdOf(executionId: string): Promise<string | null> {
    const first = await this.db
      .selectFrom('execution_events')
      .select('event')
      .where('execution_id', '=', executionId)
      .orderBy('seq')
      .limit(20)
      .execute();
    for (const row of first) {
      try {
        const ev = JSON.parse(row.event) as { type?: unknown; sessionId?: unknown };
        if (ev.type === 'started') {
          const id = typeof ev.sessionId === 'string' ? ev.sessionId : null;
          return id && /^[A-Za-z0-9_.:-]{1,200}$/.test(id) ? id : null;
        }
      } catch {
        /* not JSON: skip */
      }
    }
    return null;
  }

  private async chatSession(taskId: string): Promise<{
    workerId: string;
    engine: string;
    sessionId: string;
    prompt: string;
  } | null> {
    const here = await this.db
      .selectFrom('messages')
      .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
      .innerJoin('tasks', 'tasks.id', 'messages.task_id')
      .select([
        'messages.conversation_id',
        'messages.created_at',
        'conversations.purpose',
        'tasks.role',
        'tasks.agent_id',
        'tasks.description',
        'tasks.automation_id',
      ])
      .where('messages.task_id', '=', taskId)
      .executeTakeFirst();
    // Drafting an agent or an automation sends the latest draft each time: not continued.
    // Automations' steps each run on their own, with their full instructions.
    if (!here || here.automation_id) return null;
    if (here.purpose === 'agent' || here.purpose === 'automation') return null;
    const at = here.description.lastIndexOf('## New message from ');
    if (at < 0) return null;
    const before = await this.db
      .selectFrom('messages')
      .innerJoin('tasks', 'tasks.id', 'messages.task_id')
      .select(['messages.task_id', 'messages.created_at', 'tasks.role', 'tasks.agent_id'])
      .where('messages.conversation_id', '=', here.conversation_id)
      .where('messages.role', '=', 'assistant')
      .where('messages.kind', '=', 'text')
      .where('messages.status', '=', 'done')
      .where('messages.task_id', '!=', taskId)
      .where('messages.created_at', '<', here.created_at)
      .orderBy('messages.created_at', 'desc')
      .executeTakeFirst();
    // Another agent answered last: its session has another persona.
    if (!before?.task_id || before.role !== here.role || before.agent_id !== here.agent_id) {
      return null;
    }
    const run = await this.db
      .selectFrom('executions')
      .select(['id', 'worker_id', 'engine'])
      .where('task_id', '=', before.task_id)
      .where('status', '=', 'succeeded')
      .orderBy('attempt', 'desc')
      .executeTakeFirst();
    if (!run?.worker_id || !run.engine) return null;
    const sessionId = await this.sessionIdOf(run.id);
    if (!sessionId) return null;
    return {
      workerId: run.worker_id,
      engine: run.engine,
      sessionId,
      // Work that finished meanwhile (D205): the session hasn't seen its result.
      prompt:
        (await resultsBetween(this.db, here.conversation_id, before.created_at, here.created_at)) +
        here.description.slice(at),
    };
  }

  /** Whether the workspace runs quick tasks on the fastest model (D107). */
  private async quickFast(orgId: string): Promise<boolean> {
    const org = await this.db
      .selectFrom('organizations')
      .select('quick_fast')
      .where('id', '=', orgId)
      .executeTakeFirst();
    return org?.quick_fast !== 0;
  }

  private async buildAssignment(
    executionId: string,
    engine: EngineId,
    model: string | null,
    /** Whose machine runs it; null: a shared one. */
    owner: string | null,
  ): Promise<Assignment | null> {
    const row = await this.db
      .selectFrom('executions')
      .innerJoin('tasks', 'tasks.id', 'executions.task_id')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .innerJoin('agent_definitions', (join) =>
        join
          .onRef('agent_definitions.organization_id', '=', 'tasks.organization_id')
          .onRef('agent_definitions.role', '=', 'tasks.role')
          // The role's built-in agent; a custom agent (D73) is loaded below.
          .on('agent_definitions.custom', '=', 0),
      )
      .leftJoin('goals', 'goals.id', 'tasks.goal_id')
      // A project may fill this role with an imported harness agent (D59).
      .leftJoin('project_agents', (join) =>
        join
          .onRef('project_agents.project_id', '=', 'tasks.project_id')
          .onRef('project_agents.role', '=', 'tasks.role'),
      )
      .select([
        'executions.id as executionId',
        'executions.attempt',
        'executions.feedback',
        'executions.plan_only',
        'executions.sync_branch',
        'tasks.id as taskId',
        'tasks.title',
        'tasks.description',
        'tasks.branch',
        'tasks.role',
        'tasks.kind',
        'tasks.acceptance_criteria',
        'projects.id as projectId',
        'projects.repo_url',
        'projects.default_branch',
        'projects.name as project_name',
        'projects.harness_enabled',
        'projects.harness_mcp_servers',
        'projects.harness_plugins',
        'projects.scripts as project_scripts',
        'agent_definitions.instructions',
        'agent_definitions.allowed_tools',
        'agent_definitions.max_turns',
        'agent_definitions.thinking',
        'tasks.agent_id',
        'goals.branch as goal_branch',
        'goals.base_branch as goal_base',
        'goals.start_branch as goal_start',
        'tasks.base_branch',
        'goals.created_by as goal_creator',
        'goals.assignee_id as goal_assignee',
        'tasks.assignee_id',
        'executions.pinned_user_id',
        'tasks.created_by',
        'tasks.attachments',
        'tasks.organization_id as org_id',
        'project_agents.name as pa_name',
        'project_agents.source_path as pa_source',
        'project_agents.instructions as pa_instructions',
        'project_agents.mode as pa_mode',
        'project_agents.tools as pa_tools',
        'project_agents.use_tools as pa_use_tools',
        'goals.title as goal_title',
        'goals.brief as goal_brief',
        'tasks.goal_id',
        'tasks.depends_on',
        'tasks.automation_id',
      ])
      .where('executions.id', '=', executionId)
      .executeTakeFirst();
    if (!row) return null;

    // An automation's check (D110): the command as its automation has it now (only owners set
    // commands), run without an AI. A check whose automation is gone does not run.
    let check: { command: string; timeoutMs: number } | null = null;
    if (row.kind === 'check') {
      // The automation's check, or its flow's check step (D116): owners set these commands.
      const step = row.automation_id
        ? await this.checkCommandFor?.(row.automation_id, row.taskId)
        : null;
      if (!step) return null;
      check = { command: step.command, timeoutMs: step.timeoutMinutes * 60_000 };
    }
    // An automation's agent run stops at its time limit (D111).
    let timeLimitMs: number | null = null;
    if (row.automation_id && row.kind !== 'check') {
      const auto = await this.db
        .selectFrom('automations')
        .select('time_limit_minutes')
        .where('id', '=', row.automation_id)
        .executeTakeFirst();
      if (auto) timeLimitMs = auto.time_limit_minutes * 60_000;
    }

    // Chat replies (D69): read-only, with the conversation's task branch as the working copy.
    let chat: {
      agents: {
        id: string;
        slug: string | null;
        name: string;
        role: string;
        description: string;
      }[];
      taskTitle: string | null;
      baseBranch: string | null;
      designing: 'agent' | 'automation' | null;
      /** Getting to know the project (D248). */
      study: boolean;
      /** Drawing the UI kit (D254). */
      kit: boolean;
      /** Someone asking for work in plain words (D218). */
      request: boolean;
      /** A shadow clone's first-pass review (D185): its own instructions, on the task's branch. */
      clone: string | null;
    } | null = null;
    if (row.kind === 'chat') {
      const about = await this.db
        .selectFrom('messages')
        .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
        .leftJoin('tasks as subject', 'subject.id', 'conversations.task_id')
        .select([
          'subject.title as subject_title',
          'subject.branch as subject_branch',
          'conversations.purpose',
        ])
        .where('messages.task_id', '=', row.taskId)
        .executeTakeFirst();
      // The workspace's own agents, so a drafted automation (D111) or a proposed task (D169)
      // can pick one.
      const agents = await this.db
        .selectFrom('agent_definitions')
        .select(['id', 'slug', 'name', 'role', 'description'])
        .where('organization_id', '=', row.org_id)
        .where('custom', '=', 1)
        .orderBy('name')
        .limit(30)
        .execute();
      const clone = await cloneRunFor(this.db, row.taskId);
      chat = {
        agents,
        taskTitle: clone?.title ?? about?.subject_title ?? null,
        baseBranch: clone?.branch ?? about?.subject_branch ?? null,
        clone: clone?.instructions ?? null,
        request: about?.purpose === 'request',
        study: about?.purpose === 'study',
        kit: about?.purpose === 'kit',
        // Drafting an agent (D100) or an automation (D110) with the AI.
        designing:
          about?.purpose === 'agent' || about?.purpose === 'automation' ? about.purpose : null,
      };
    }

    // A custom agent (D73) does the task in place of the role's built-in agent. If it was
    // deleted, the built-in agent takes over.
    const custom = row.agent_id
      ? await this.db
          .selectFrom('agent_definitions')
          .select(['name', 'instructions', 'allowed_tools', 'max_turns', 'thinking'])
          .where('id', '=', row.agent_id)
          .where('organization_id', '=', row.org_id)
          .executeTakeFirst()
      : undefined;
    // Who answers a question (D111): a custom agent, or a role's built-in specialist; the
    // Manager answers as itself. Never while drafting an agent or an automation.
    const answerRole = agentRoleSchema.parse(row.role);
    const specialist =
      row.kind !== 'chat' || chat?.clone
        ? null
        : custom
          ? {
              name: custom.name,
              instructions: custom.instructions,
              thinking: custom.thinking,
              maxTurns: custom.max_turns,
            }
          : answerRole !== 'manager'
            ? {
                name: AGENT_ROLE_LABELS[answerRole],
                instructions: row.instructions,
                thinking: row.thinking,
                maxTurns: row.max_turns,
              }
            : null;
    const thinking = (t: string | null) => (t === 'deep' ? 'deep' : 'normal') as 'normal' | 'deep';

    // Flow for the agent (D75), as the person who asked (or the workspace).
    // Someone asking for work (D218) reaches no connected service and no other project's code.
    const bare =
      check !== null || chat?.request === true || chat?.study === true || chat?.kit === true;
    const flow = bare
      ? null
      : ((await this.flowFor?.(row.executionId, row.org_id, row.goal_creator ?? row.created_by)) ??
        null);

    // Connected services (D92): read-only, plus changes where an owner allowed them.
    const connectors = bare
      ? []
      : ((await this.connectorsFor?.({
          executionId: row.executionId,
          orgId: row.org_id,
          kind: row.kind,
        })) ?? []);

    // Project memory (D70): what the team has learned, for every run in this project.
    // With it: its brand guide, and what an AI wrote down after reading it all (D248).
    const memory = [
      await knowledgeBlock(this.db, row.projectId),
      await memoryBlock(this.db, row.projectId),
    ]
      .filter(Boolean)
      .join('\n\n');
    // Changes in Flow (D112): a workspace setting; which runs may use it (D168, D169).
    const flowAllowed =
      !!flow &&
      (
        await this.db
          .selectFrom('organizations')
          .select('flow_write')
          .where('id', '=', row.org_id)
          .executeTakeFirst()
      )?.flow_write === 1;
    // Changes from chat (D169): the workspace decides what a chat may change.
    const chatChanges = row.kind === 'chat' ? await chatChangesOf(this.db, row.org_id) : 'suggest';
    const flowWrite = flowAllowed && mayChangeServices(row.kind, chatChanges);
    const flowInstruction = flowInstructionFor(row.kind, flowAllowed, chatChanges);
    const withMemory = (instructions: string) =>
      [
        instructions,
        flow && flowInstruction,
        connectorInstruction(connectors, row.kind === 'chat' ? chatChanges : null),
        // Only work someone accepts can suggest memory (D165): not chats, plans or checks.
        row.kind === 'work' && Number(row.plan_only) !== 1 && REMEMBER_INSTRUCTION,
        memory,
      ]
        .filter(Boolean)
        .join('\n\n');

    // Work tasks in a goal get their acceptance criteria and the goal for context.
    let description = row.description;
    const criteria = JSON.parse(row.acceptance_criteria) as string[];
    if (criteria.length) {
      description += `\n\n## Acceptance criteria\n${criteria.map((c) => `- ${c}`).join('\n')}`;
    }
    if (row.kind === 'work' && row.goal_title) {
      description += `\n\n## Context\nThis task is one part of the goal "${row.goal_title}". Other agents handle the other parts; stay within this task.`;
      // What was decided before the goal started (D183), so no task rediscovers it.
      if (row.goal_brief?.trim()) {
        description += `\n\n## Decisions for this goal\nAgreed before the work started. Follow them; if one can't work, say so in your result instead of choosing differently.\n\n${row.goal_brief.trim()}`;
      }
    }
    // A skill session (D176): run the /command, and ask the person by ending with a question.
    const command = skillCommand(row.description);
    if (row.kind === 'work' && Number(row.plan_only) !== 1) {
      // Worklyn's own kickoff (D177) needs no harness.
      const skill = command && (row.harness_enabled === 1 || isBuiltinCommand(command));
      description += `\n\n${skill ? skillSessionNote(command) : QUESTION_NOTE}`;
    }
    // A check of the goal's work ends with a verdict (D261).
    if (isCheck({ ...row, goalId: row.goal_id }) && Number(row.plan_only) !== 1) {
      description += `\n\n${VERDICT_NOTE}`;
    }
    // What the tasks it waits for did, so it doesn't rediscover it (D106).
    if (row.kind === 'work' && row.goal_id) {
      const handoff = await handoffBlock(
        this.db,
        row.goal_id,
        JSON.parse(row.depends_on || '[]') as string[],
      );
      if (handoff) description += `\n\n${handoff}`;
    }
    if (row.kind === 'work' && row.attempt > 1) {
      const earlier = await earlierRounds(this.db, row.taskId, row.attempt, row.feedback);
      if (earlier) description += `\n\n${earlier}`;
    }
    // The draft of a request (D219): the chat changes it, and every agent builds from it.
    const agreed =
      row.kind === 'chat' || row.kind === 'check'
        ? null
        : await draftForWork(this.db, { taskId: row.taskId, goalId: row.goal_id });
    if (agreed) description += `\n\n${AGREED_DRAFT_NOTE}`;
    const draft =
      agreed ??
      (chat?.request
        ? await draftForChat(this.db, row.taskId)
        : chat
          ? await draftForDiscussion(this.db, row.taskId)
          : null);
    // The UI kit (D254): the one being drawn, or the approved ones a draft is made from.
    const kitChat = chat?.kit ? await kitOfChat(this.db, row.taskId) : null;
    const kits = chat?.request ? await approvedKits(this.db, row.projectId) : [];
    const asker = row.goal_creator ?? row.created_by;
    // Someone else handles it now (D213): moved to their machine, or assigned to them.
    const handler = row.pinned_user_id ?? row.assignee_id ?? row.goal_assignee;
    return {
      // Set in dispatch when a chat continues its earlier session (D137).
      resume: null,
      // The project's approved commands (D144).
      scripts: approvedScripts(row.project_scripts),
      // Only for runs that do the work (D147): chat answers and checks don't need them.
      secrets:
        row.kind === 'chat' || row.kind === 'check'
          ? {}
          : ((await this.secretsFor?.(row.projectId)) ?? {}),
      executionId: row.executionId,
      taskId: row.taskId,
      attempt: row.attempt,
      title: row.title,
      description,
      branch: row.branch,
      // Work tasks build on the goal branch; planning runs and tasks outside a goal on the
      // branch they start from, when it isn't the default; a task's chat reads that task's branch.
      // The project keeps its own default branch: what agents may connect to is read there.
      goalBranch: chat ? chat.baseBranch : buildsOn(row),
      // A plan-first attempt only reads (D155).
      readOnly: row.kind === 'chat' || row.kind === 'check' || Number(row.plan_only) === 1,
      planOnly: Number(row.plan_only) === 1,
      check,
      timeLimitMs,
      // Automations' work runs at lower priority, so the machine stays responsive (D110).
      background: row.automation_id !== null,
      flow: flow && { ...flow, write: flowWrite },
      connectors,
      // Reference projects (D163): read-only copies for the agent; checks need none.
      references: bare ? [] : ((await this.referencesFor?.(row.projectId, owner)) ?? []),
      attachments: [
        ...(row.attachments
          ? await this.loadAttachments(row.org_id, JSON.parse(row.attachments) as string[])
          : []),
        ...(draft ? [draft] : []),
        ...(kitChat?.files ?? kitFiles(kits)),
      ],
      feedback: row.feedback,
      syncBranch: row.sync_branch,
      project: { id: row.projectId, repoUrl: row.repo_url, defaultBranch: row.default_branch },
      requestedBy: await coAuthorFor(this.db, asker),
      handledBy: handler && handler !== asker ? await coAuthorFor(this.db, handler) : null,
      harness: {
        enabled: row.harness_enabled === 1 && !chat?.request,
        mcpServers: chat?.request ? [] : (JSON.parse(row.harness_mcp_servers) as string[]),
        plugins: chat?.request ? [] : (JSON.parse(row.harness_plugins) as string[]),
      },
      agent: chat
        ? {
            role: agentRoleSchema.parse(row.role),
            instructions: chat.clone
              ? chat.clone
              : chat.designing === 'agent'
                ? agentDesignerInstructions(row.project_name)
                : chat.designing === 'automation'
                  ? automationDesignerInstructions(row.project_name, chat.agents)
                  : chat.study || kitChat
                    ? [
                        kitChat
                          ? kitInstructions(row.project_name, kitChat.app)
                          : studyInstructions(row.project_name),
                        memory,
                      ]
                        .filter(Boolean)
                        .join('\n\n')
                    : chat.request
                      ? [
                          requestInstructions(row.project_name),
                          kitNote(kits),
                          await languageLine(this.db, row.created_by),
                          memory,
                        ]
                          .filter(Boolean)
                          .join('\n\n')
                      : withMemory(
                          [
                            chatInstructions(
                              row.project_name,
                              chat.taskTitle ? { title: chat.taskTitle } : null,
                              chat.agents,
                              chatChanges,
                              // The project's skills and plugins load only with its harness on (D175).
                              row.harness_enabled === 1,
                            ),
                            // A specialist answering (D111): its know-how, still read-only.
                            specialist &&
                              `## Answer as ${specialist.name}\n\nUse this expertise for the answer. You only read here: never change files.\n\n${specialist.instructions}`,
                          ]
                            .filter(Boolean)
                            .join('\n\n'),
                        ),
            allowedTools: ['Read', 'Grep', 'Glob'],
            // A draft needs only a quick look at the repo.
            maxTurns: chat.study
              ? STUDY_TURNS
              : chat.kit
                ? KIT_TURNS
                : chat.clone
                  ? 12
                  : chat.designing
                    ? 12
                    : specialist
                      ? Math.min(Math.max(specialist.maxTurns, CHAT_TURNS), CHAT_CHANGE_TURNS)
                      : // Room for a few changes in a service (D169); bigger work becomes a task.
                        chatChanges !== 'suggest' && (flowWrite || connectors.some((c) => c.write))
                        ? CHAT_CHANGE_TURNS
                        : CHAT_TURNS,
            engine,
            model,
            thinking: specialist ? thinking(specialist.thinking) : ('normal' as const),
          }
        : custom
          ? {
              role: agentRoleSchema.parse(row.role),
              instructions: withMemory(
                combineInstructions({ base: custom.instructions, common: COMMON, imported: null }),
              ),
              allowedTools: JSON.parse(custom.allowed_tools) as string[],
              maxTurns: custom.max_turns,
              engine,
              model,
              thinking: thinking(custom.thinking),
            }
          : {
              role: agentRoleSchema.parse(row.role),
              instructions: withMemory(
                combineInstructions({
                  base: row.instructions,
                  common: COMMON,
                  imported:
                    row.pa_name && row.pa_source && row.pa_instructions && row.pa_mode
                      ? {
                          name: row.pa_name,
                          sourcePath: row.pa_source,
                          instructions: row.pa_instructions,
                          mode: row.pa_mode,
                        }
                      : null,
                }),
              ),
              allowedTools:
                row.pa_use_tools === 1 && row.pa_tools
                  ? (JSON.parse(row.pa_tools) as string[])
                  : (JSON.parse(row.allowed_tools) as string[]),
              maxTurns: row.max_turns,
              engine,
              model,
              thinking: thinking(row.thinking),
            },
    };
  }

  /** Executions whose worker stopped heartbeating become "lost" (never auto-retried). */
  async sweepLeases() {
    const expired = await this.db
      .selectFrom('executions')
      .select('id')
      .where('status', 'in', ['leased', 'running'])
      .where('lease_expires_at', '<', nowIso())
      .execute();
    for (const e of expired) await this.markLost(e.id, 'Worker stopped responding');
  }

  private async markLost(executionId: string, reason: string) {
    await this.finish(executionId, 'lost', 'failed', reason);
  }

  /**
   * Take back a run that was declared lost while its machine kept working (D94). Only when
   * it is still the task's latest attempt, or the only newer one is an automatic
   * continuation that has not started (it is dropped). Returns whether the run is live again.
   */
  private async revive(workerId: string, executionId: string): Promise<boolean> {
    const e = await this.db
      .selectFrom('executions')
      .select(['id', 'task_id', 'organization_id', 'status', 'started_at', 'attempt'])
      .where('id', '=', executionId)
      .where('worker_id', '=', workerId)
      .executeTakeFirst();
    if (!e || e.status !== 'lost') return false;
    const task = await this.db
      .selectFrom('tasks')
      .select('status')
      .where('id', '=', e.task_id)
      .executeTakeFirst();
    const newer = await this.db
      .selectFrom('executions')
      .select(['id', 'status'])
      .where('task_id', '=', e.task_id)
      .where('attempt', '>', e.attempt)
      .execute();
    const waitingOnly = newer.every((n) => n.status === 'queued');
    const taskFree =
      task && (task.status === 'failed' || (newer.length > 0 && task.status === 'ready'));
    if (!taskFree || !waitingOnly) return false;
    const now = nowIso();
    await this.db.transaction().execute(async (trx) => {
      if (newer.length) {
        await trx
          .deleteFrom('executions')
          .where(
            'id',
            'in',
            newer.map((n) => n.id),
          )
          .execute();
      }
      await trx
        .updateTable('executions')
        .set({
          status: e.started_at ? 'running' : 'leased',
          ended_at: null,
          exit_reason: null,
          lease_expires_at: this.leaseUntil(),
          agent_state: 'thinking',
        })
        .where('id', '=', e.id)
        .execute();
      await trx
        .updateTable('tasks')
        .set({ status: 'running', updated_at: now })
        .where('id', '=', e.task_id)
        .execute();
    });
    void this.logTask(e.task_id, (t) => this.log.success(`Picked up again: ${t.title}`));
    this.bus.publish(e.organization_id, { type: 'task.updated', taskId: e.task_id });
    return true;
  }

  private async failExecution(executionId: string, reason: string) {
    await this.finish(executionId, 'failed', 'failed', reason);
  }

  private async finish(
    executionId: string,
    status: string,
    taskStatus: string,
    reason: string | null,
  ) {
    const e = await this.db
      .selectFrom('executions')
      .select(['id', 'task_id', 'organization_id', 'worker_id', 'status'])
      .where('id', '=', executionId)
      .executeTakeFirst();
    if (!e || (TERMINAL_EXECUTION as readonly string[]).includes(e.status)) return;
    const now = nowIso();
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('executions')
        .set({
          status,
          ended_at: now,
          lease_expires_at: null,
          exit_reason: reason,
          agent_state: status === 'cancelled' ? 'idle' : 'failed',
        })
        .where('id', '=', e.id)
        .execute();
      await trx
        .updateTable('tasks')
        .set({ status: taskStatus, updated_at: now })
        .where('id', '=', e.task_id)
        .execute();
    });
    if (e.worker_id) this.conns.get(e.worker_id)?.running.delete(e.id);
    if (status !== 'cancelled') {
      void this.logTask(e.task_id, (t) =>
        this.log.error(`${status === 'lost' ? 'Lost' : 'Failed'}: ${t.title}`, undefined, {
          reason: clipReason(reason),
        }),
      );
    }
    this.bus.publish(e.organization_id, { type: 'task.updated', taskId: e.task_id });
    if (status === 'lost' && reason) {
      let resumed = false;
      try {
        resumed = await this.onInterrupted(e.task_id, reason);
      } catch (err) {
        this.log.error('Could not continue an interrupted task', err, { task: e.task_id });
      }
      if (resumed) {
        void this.logTask(e.task_id, (t) =>
          this.log.info(`Continuing after an interruption: ${t.title}`),
        );
        this.bus.publish(e.organization_id, { type: 'task.updated', taskId: e.task_id });
        void this.dispatch();
        return;
      }
    }
    await this.settled(e.task_id);
  }

  /** Cancel the latest active execution of a task. */
  /** Runs being stopped to move (D139): resolved once their result is recorded. */
  private readonly stopping = new Map<string, () => void>();

  /**
   * Stop a running run and have its worker save the work so far on the task branch first
   * (D139). Resolves true once the result is recorded; false when there was no live run to
   * stop that way (then it is simply cancelled) or the worker didn't answer in time.
   */
  async stopAndSave(executionId: string, timeoutMs = 3 * 60_000): Promise<boolean> {
    const e = await this.db
      .selectFrom('executions')
      .select(['id', 'status', 'worker_id'])
      .where('id', '=', executionId)
      .executeTakeFirst();
    if (!e || !(ACTIVE_EXECUTION as readonly string[]).includes(e.status)) return false;
    const conn = e.worker_id ? this.conns.get(e.worker_id) : undefined;
    if (e.status === 'queued' || !conn) {
      await this.cancel(executionId);
      return false;
    }
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.stopping.delete(executionId);
        void this.cancel(executionId).finally(() => resolve(false));
      }, timeoutMs);
      this.stopping.set(executionId, () => {
        clearTimeout(timer);
        resolve(true);
      });
      conn.socket.send(
        JSON.stringify({ type: 'cancel', executionId, save: true } satisfies ServerToWorker),
      );
    });
  }

  async cancel(executionId: string): Promise<void> {
    const e = await this.db
      .selectFrom('executions')
      .select(['id', 'status', 'worker_id'])
      .where('id', '=', executionId)
      .executeTakeFirst();
    if (!e || !(ACTIVE_EXECUTION as readonly string[]).includes(e.status)) return;
    const conn = e.worker_id ? this.conns.get(e.worker_id) : undefined;
    if (e.status !== 'queued' && conn) {
      // The worker stops the agent and reports a "cancelled" result.
      conn.socket.send(
        JSON.stringify({ type: 'cancel', executionId: e.id, save: false } satisfies ServerToWorker),
      );
    } else {
      await this.finish(e.id, 'cancelled', 'cancelled', null);
    }
  }
}
