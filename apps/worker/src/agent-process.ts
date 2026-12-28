import { spawn } from 'node:child_process';
import { setPriority } from 'node:os';
import { isAbsolute, relative } from 'node:path';
import { createInterface } from 'node:readline';
import type { Writable } from 'node:stream';
import type { RuntimeEvent } from '@worklyn/shared';
import { killTree } from './process.js';

/* ---------- What every coding AI run gets (D96) ---------- */

export interface AgentRunInput {
  /** Command prefix, e.g. ['claude'] or ['node', 'fake-claude.mjs'] in tests. */
  command: string[];
  cwd: string;
  /** Scratch dir outside the worktree for generated files. */
  runDir: string;
  prompt: string;
  /** Claude Code tool names; other AIs get the closest they offer (read-only or not). */
  allowedTools: string[];
  /** Reference projects (D163): folders outside the worktree the agent may read, never change. */
  readDirs?: string[];
  /** Generated MCP config (Claude Code's format) with the servers this run may use; null = none. */
  mcpConfigPath?: string | null;
  /**
   * Load the repo's own .claude settings (skills, sub-agents: the project harness, D58).
   * Off by default: those files are repo content, which an agent or a hostile repo controls.
   */
  repoSettings?: boolean;
  /** Installed plugins to switch on (D60). Personal settings stay off, so list them here. */
  enabledPlugins?: string[];
  maxTurns: number;
  /** Model alias or id (D73, D96); null/absent = the AI's default. */
  model?: string | null;
  /** "deep" gives the agent a large thinking budget (D73). */
  thinking?: 'normal' | 'deep';
  /** Continue this earlier session of the AI (D137); the prompt is then only the new message. */
  resumeSessionId?: string | null;
  /** Answer only (chat, D69): the agent may read but not change anything. */
  readOnly?: boolean;
  /** Started by an automation (D110): runs at lower priority. */
  background?: boolean;
  /** The project's secrets (D147), as environment variables. */
  env?: Record<string, string>;
  signal: AbortSignal;
  onEvent: (event: RuntimeEvent) => void;
  /** The answer as it is being written (D95), a few times a second, when the AI can stream. */
  onPartial?: (text: string) => void;
}

export interface AgentRunResult {
  ok: boolean;
  reason: string | null;
}

/* ---------- Small JSON helpers ---------- */

export type Json = Record<string, unknown>;
export const isObj = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export const MAX_TEXT = 4000;
/** The final answer can carry structured output (e.g. the Manager's plan JSON). */
export const MAX_RESULT = 320_000;
export const MAX_PREVIEW = 400;
/** A tool's output, folded in the console (D124): enough to read a test failure. */
export const MAX_OUTPUT = 3_000;
/** Live text (D95) is the whole answer so far, so it may be long. */
export const MAX_LIVE = 60_000;

/** One line of tool activity, e.g. "src/app.ts" for Read or the command for Bash. */
export function toolSummary(tool: string, input: Json, cwd: string): string {
  const rel = (p: string) => {
    if (!p) return p;
    const r = isAbsolute(p) ? relative(cwd, p) : p;
    return r.startsWith('..') ? p : r.replaceAll('\\', '/');
  };
  switch (tool) {
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return rel(str(input.file_path) || str(input.notebook_path));
    case 'Bash':
    case 'PowerShell':
      return clip(str(input.command).split('\n')[0] ?? '', 200);
    case 'Grep':
    case 'Glob':
      return clip(str(input.pattern) || rel(str(input.path)), 200);
    case 'WebFetch':
      return clip(str(input.url), 200);
    case 'WebSearch':
      return str(input.query);
    case 'Skill':
      return clip(str(input.skill) || str(input.command), 200);
    case 'Agent':
    case 'Task': {
      const who = str(input.subagent_type);
      const what = str(input.description);
      return clip(who && what ? `${who}: ${what}` : who || what, 200);
    }
    case 'TodoWrite':
      return clip(str(input.description), 200);
    default:
      return '';
  }
}

/** How much edited text one tool call may carry to the console (D123). */
export const MAX_CHANGE = 6_000;

/**
 * What a file edit replaced, for the console's diff (D123): Edit and MultiEdit give old and new
 * text, Write gives new text only. Clipped to MAX_CHANGE in all, so the log stays small.
 */
export function toolChanges(tool: string, input: Json): { old: string; new: string }[] | null {
  let pairs: { old: string; new: string }[];
  if (tool === 'Edit') {
    pairs = [{ old: str(input.old_string), new: str(input.new_string) }];
  } else if (tool === 'MultiEdit' && Array.isArray(input.edits)) {
    pairs = input.edits
      .filter(isObj)
      .map((e) => ({ old: str(e.old_string), new: str(e.new_string) }));
  } else if (tool === 'Write') {
    pairs = [{ old: '', new: str(input.content) }];
  } else {
    return null;
  }
  let budget = MAX_CHANGE;
  const out: { old: string; new: string }[] = [];
  for (const p of pairs.filter((x) => x.old || x.new).slice(0, 20)) {
    if (budget <= 0) break;
    const old = clip(p.old, Math.max(0, Math.floor(budget / 2)));
    budget -= old.length;
    const next = clip(p.new, Math.max(0, budget));
    budget -= next.length;
    out.push({ old, new: next });
  }
  return out.length ? out : null;
}

/* ---------- Live text ---------- */

/** How often live text is passed on while the agent writes. */
export const PARTIAL_MS = 120;

/** Passes the text so far on at once, then at most every PARTIAL_MS (D95) until it settles. */
export function liveText(onPartial: ((text: string) => void) | undefined) {
  let text = '';
  let sent = '';
  let timer: NodeJS.Timeout | undefined;
  const flush = () => {
    timer = undefined;
    if (text === sent) return;
    sent = text;
    onPartial?.(clip(text, MAX_LIVE));
    timer = setTimeout(flush, PARTIAL_MS);
  };
  return {
    get text() {
      return text;
    },
    set(next: string) {
      text = next;
      if (!onPartial || timer) return;
      // A message that has only begun has nothing to show yet.
      if (text) flush();
      else timer = setTimeout(flush, PARTIAL_MS);
    },
    stop() {
      clearTimeout(timer);
    },
  };
}

/* ---------- Running a CLI agent ---------- */

/** How long an AI's program may take to close after its answer. */
const CLOSE_MS = 30_000;

/**
 * Start an AI's command without a shell, write the prompt on stdin, hand each stdout line to
 * onLine and let onClose decide the outcome. Security: every argument is fixed or a path we
 * generated; user text only travels on stdin.
 */
export function runCli(opts: {
  /** For messages, e.g. "Claude Code". */
  label: string;
  command: string[];
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** The prompt; or a function that talks to the AI, and ends the input itself. */
  stdin: string | ((stdin: Writable) => void);
  signal: AbortSignal;
  /** Lower priority (automations, D110); its child processes inherit it. */
  background?: boolean;
  onLine: (line: string) => void;
  /**
   * The answer is complete (D247): don't wait for the AI's program to close, which takes seconds.
   * Only for answers; work waits, as the program may still be writing files.
   */
  answered?: () => boolean;
  onClose: (code: number | null, stderr: string) => AgentRunResult;
}): Promise<AgentRunResult> {
  const [cmd, ...prefix] = opts.command;
  if (!cmd) return Promise.resolve({ ok: false, reason: `${opts.label} command is empty` });

  return new Promise<AgentRunResult>((resolve) => {
    const child = spawn(cmd, [...prefix, ...opts.args], {
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: opts.env,
    });
    if (opts.background) lowerPriority(child.pid);

    let stderr = '';
    let settled = false;
    const finish = (result: AgentRunResult) => {
      if (settled) return;
      settled = true;
      opts.signal.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => {
      if (child.pid) killTree(child.pid);
      finish({ ok: false, reason: 'cancelled' });
    };
    if (opts.signal.aborted) return onAbort();
    opts.signal.addEventListener('abort', onAbort);

    child.on('error', (err) =>
      finish({ ok: false, reason: `Could not start ${opts.label}: ${err.message}` }),
    );
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (settled) return;
      opts.onLine(line);
      if (!opts.answered?.()) return;
      finish(opts.onClose(0, ''));
      // It closes by itself, after saving its session; one that hangs is stopped.
      const { pid } = child;
      const hung = setTimeout(() => pid && killTree(pid), CLOSE_MS);
      hung.unref();
      child.on('close', () => clearTimeout(hung));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('close', (code) => {
      if (!settled) finish(opts.onClose(code, stderr.trim()));
    });

    child.stdin.on('error', () => undefined);
    if (typeof opts.stdin === 'string') child.stdin.end(opts.stdin);
    else opts.stdin(child.stdin);
  });
}

/**
 * Let a background process yield the CPU to everything else (D110): below normal on Windows,
 * nice 10 elsewhere. Best effort: a refusal changes nothing.
 */
export function lowerPriority(pid: number | undefined): void {
  if (!pid) return;
  try {
    setPriority(pid, 10);
  } catch {
    /* not allowed here: runs at normal priority */
  }
}

/** The last useful line of an AI's error output, for a failure reason. */
export function failureReason(label: string, code: number | null, stderr: string): string {
  return clip(stderr || `${label} exited with code ${code ?? 'unknown'}`, 300);
}

/** MCP servers from a generated config (Claude Code's format: { mcpServers: {...} }). */
export async function readMcpServers(path: string | null | undefined): Promise<Json> {
  if (!path) return {};
  const { readFile } = await import('node:fs/promises');
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as unknown;
    return isObj(parsed) && isObj(parsed.mcpServers) ? parsed.mcpServers : {};
  } catch {
    return {};
  }
}

/** Whether a Claude Code allow-list lets the agent change things (edit files or run commands). */
export const canChange = (tools: string[]) =>
  tools.some((t) => /^(Edit|MultiEdit|Write|NotebookEdit|Bash|PowerShell)\b/.test(t));
