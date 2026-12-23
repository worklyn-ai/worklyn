import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MODEL_ID, type RuntimeEvent } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import {
  canChange,
  clip,
  failureReason,
  isObj,
  liveText,
  MAX_OUTPUT,
  MAX_PREVIEW,
  MAX_RESULT,
  MAX_TEXT,
  num,
  readMcpServers,
  runCli,
  str,
  toolSummary,
  type AgentRunInput,
  type AgentRunResult,
  type Json,
} from './agent-process.js';

/* ---------- copilot --output-format json → RuntimeEvent (D196) ---------- */

/** Copilot's tools under the names Worklyn shows for every AI (Claude Code's). */
const TOOL_NAMES: Record<string, string> = {
  view: 'Read',
  create: 'Write',
  edit: 'Edit',
  apply_patch: 'Edit',
  bash: 'Bash',
  powershell: 'PowerShell',
  glob: 'Glob',
  grep: 'Grep',
  rg: 'Grep',
  web_fetch: 'WebFetch',
  skill: 'Skill',
  task: 'Agent',
};

/**
 * Follows one Copilot CLI run: its session events, one per line. `finish` makes the "done" event
 * once the process has ended.
 */
export function copilotParser(
  cwd: string,
  model: string | null = null,
  onText?: (text: string) => void,
) {
  let started = false;
  let answer = '';
  let error = '';
  let exitCode: number | null = null;
  let tokensOut: number | null = null;
  let live = '';
  let liveId = '';

  return {
    line(line: string): RuntimeEvent[] {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        // It masks secrets after writing the JSON, which can leave a line broken.
        return line.trim() ? [{ type: 'log', level: 'info', text: clip(line, MAX_PREVIEW) }] : [];
      }
      if (!isObj(msg)) return [];
      if (msg.type === 'result') {
        exitCode = num(msg.exitCode);
        return [];
      }
      const data = isObj(msg.data) ? msg.data : {};
      const events: RuntimeEvent[] = [];
      if (!started && msg.type !== 'session.error') {
        started = true;
        // No session id: a chat always sends the whole conversation (see runCopilot).
        events.push({ type: 'started', sessionId: null, model: str(data.selectedModel) || model });
      }
      // A sub-agent's own text is not the answer.
      const own = !str(msg.agentId) && !str(data.parentToolCallId);
      switch (msg.type) {
        case 'assistant.message_delta':
          if (!own) break;
          if (str(data.messageId) !== liveId) {
            liveId = str(data.messageId);
            live = '';
          }
          live += str(data.deltaContent);
          onText?.(live);
          break;
        case 'assistant.message': {
          const used = num(data.outputTokens);
          if (used !== null) tokensOut = (tokensOut ?? 0) + used;
          const text = str(data.content);
          if (!own || !text.trim()) break;
          answer = text;
          events.push({ type: 'message', text: clip(text, MAX_TEXT) });
          break;
        }
        case 'assistant.reasoning':
          if (own && str(data.content).trim()) {
            events.push({ type: 'thinking', text: clip(str(data.content), MAX_TEXT) });
          }
          break;
        case 'tool.execution_start': {
          // The answer is what it says after its last tool call.
          if (own) answer = '';
          const name = str(data.toolName);
          const tool = TOOL_NAMES[name] ?? name;
          const args = isObj(data.arguments) ? data.arguments : {};
          const summary = toolSummary(
            tool,
            { ...args, file_path: str(args.path), subagent_type: str(args.agent_type) },
            cwd,
          );
          events.push({ type: 'tool_use', id: str(data.toolCallId), tool, summary });
          break;
        }
        case 'tool.execution_complete': {
          const result = isObj(data.result) ? str(data.result.content) : '';
          const failed = isObj(data.error) ? str(data.error.message) : '';
          events.push({
            type: 'tool_result',
            id: str(data.toolCallId),
            ok: data.success === true,
            preview: clip(result || failed, MAX_OUTPUT),
          });
          break;
        }
        case 'session.error':
          if (own) error = str(data.message) || 'Copilot CLI reported an error';
          events.push({ type: 'log', level: 'error', text: clip(str(data.message), MAX_PREVIEW) });
          break;
        default:
      }
      return events;
    },
    /** The closing event, once the process has ended. */
    finish(code: number | null, stderr: string): Extract<RuntimeEvent, { type: 'done' }> {
      // An error it recovered from ends with 0 and an answer.
      const ok = code === 0 && (exitCode ?? 0) === 0 && started && (!error || !!answer);
      const reason =
        error ||
        (code === 0 && !stderr
          ? 'Copilot CLI ended without an answer'
          : failureReason('Copilot CLI', code, stderr));
      return {
        type: 'done',
        ok,
        summary: clip(ok ? answer : reason, MAX_RESULT),
        turns: null,
        // Copilot counts premium requests, not money or the tokens it read.
        costUsd: null,
        tokensIn: null,
        tokensOut,
      };
    },
  };
}

/* ---------- Running Copilot CLI ---------- */

/** All an answer may use, besides the run's own MCP servers. */
const READING_TOOLS = ['view', 'glob', 'grep', 'rg', 'web_fetch'];
/** Tools that change files, run commands or start agents. */
const CHANGING_TOOLS = [
  ...['bash', 'read_bash', 'write_bash', 'stop_bash', 'list_bash'],
  ...['powershell', 'read_powershell', 'write_powershell', 'stop_powershell', 'list_powershell'],
  ...['create', 'edit', 'apply_patch', 'task', 'write_agent', 'run_program', 'skill'],
];

/** A name that can't change the meaning of the option it is put into. */
const SERVER_NAME = /^[\w.-]+$/;
/** Copilot's own permission kinds: a server with such a name would be given that permission. */
const KINDS = new Set(['shell', 'write', 'read', 'url', 'memory']);

/** `$VAR` and `${VAR}` are filled in by Copilot: never in values that came from elsewhere. */
const literal = (value: unknown) => !/\$(?:\{|[A-Za-z_])/.test(JSON.stringify(value) ?? '');

/** This run's MCP servers in Copilot's format, and the ones that can't be passed on safely. */
export function copilotServers(servers: Json): { mcp: Record<string, Json>; skipped: string[] } {
  const mcp: Record<string, Json> = {};
  const skipped: string[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    const usable =
      isObj(raw) &&
      (str(raw.url) || str(raw.command)) &&
      SERVER_NAME.test(name) &&
      !KINDS.has(name.toLowerCase()) &&
      literal([raw.headers, raw.env]);
    if (!usable) {
      skipped.push(name);
      continue;
    }
    mcp[name] = str(raw.url)
      ? {
          type: raw.type === 'sse' ? 'sse' : 'http',
          url: str(raw.url),
          ...(isObj(raw.headers) && { headers: raw.headers }),
          tools: ['*'],
        }
      : {
          type: 'local',
          command: str(raw.command),
          args: Array.isArray(raw.args) ? raw.args.map(String) : [],
          ...(isObj(raw.env) && { env: raw.env }),
          tools: ['*'],
        };
  }
  return { mcp, skipped };
}

/**
 * What a run may do. Copilot refuses what isn't allowed, as nobody is there to ask. An answer
 * gets no changing tools, and deny rules on top, which outrank every allow rule, saved ones of
 * the machine owner included.
 */
export function copilotPermissions(write: boolean, servers: string[]): string[] {
  if (write) return [`--allow-tool=${['shell', 'write', 'read', 'url', ...servers].join(',')}`];
  return [
    // The names of a server's tools aren't known here, so with servers it lists what is left out.
    servers.length
      ? `--excluded-tools=${CHANGING_TOOLS.join(',')}`
      : `--available-tools=${READING_TOOLS.join(',')}`,
    `--allow-tool=${['read', 'url', ...servers].join(',')}`,
    '--deny-tool=shell,write,memory',
  ];
}

/** The MCP servers set up in Copilot itself, which a run doesn't get. */
export async function ownerServers(env: NodeJS.ProcessEnv, home = homedir()): Promise<string[]> {
  const dir = env.COPILOT_HOME || join(home, '.copilot');
  try {
    const parsed = JSON.parse(await readFile(join(dir, 'mcp-config.json'), 'utf8')) as unknown;
    const servers = isObj(parsed) && isObj(parsed.mcpServers) ? parsed.mcpServers : {};
    return Object.keys(servers).filter((n) => SERVER_NAME.test(n));
  } catch {
    return [];
  }
}

/** Nothing from the machine's environment may widen what a run is allowed, or load repo code. */
export const STRICT_ENV = {
  COPILOT_ALLOW_ALL: 'false',
  COPILOT_ASSISTED_APPROVAL: 'false',
  COPILOT_AUTO_UPDATE: 'false',
  COPILOT_PLAN_THEN_AUTOPILOT: 'false',
  GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS: 'false',
  GITHUB_COPILOT_PROMPT_MODE_REPO_HOOKS: 'false',
  GITHUB_COPILOT_PROMPT_MODE_WORKSPACE_MCP: 'false',
};

/** Copilot would sign in with these instead of its owner's account. */
const GITHUB_SIGN_IN = ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];

/**
 * Runs GitHub Copilot CLI headless (`--output-format json`), with the prompt on stdin. It uses
 * the account its owner signed in with (`copilot login`).
 */
export async function runCopilot(input: AgentRunInput): Promise<AgentRunResult> {
  // Never continued: an unknown session id can open a new, empty session without saying so. The
  // runner then sends the whole conversation.
  if (input.resumeSessionId) return { ok: false, reason: 'Copilot sessions are not continued' };
  await mkdir(input.runDir, { recursive: true });
  const write = !input.readOnly && canChange(input.allowedTools);
  const warn = (text: string) => input.onEvent({ type: 'log', level: 'warn', text });

  const { mcp, skipped } = copilotServers(await readMcpServers(input.mcpConfigPath));
  if (skipped.length) warn(`Copilot CLI can't use these MCP servers: ${skipped.join(', ')}`);
  const names = Object.keys(mcp);
  const mcpPath = join(input.runDir, 'copilot-mcp.json');
  if (names.length) {
    await writeFile(mcpPath, JSON.stringify({ mcpServers: mcp }, null, 2), { mode: 0o600 });
  }

  const projectEnv = { ...input.env };
  const dropped = GITHUB_SIGN_IN.filter((k) => k in projectEnv);
  for (const key of dropped) delete projectEnv[key];
  if (dropped.length) {
    warn(`Not given to Copilot CLI, which would sign in with it: ${dropped.join(', ')}`);
  }

  const model = input.model && MODEL_ID.test(input.model) ? input.model : null;
  const own = (await ownerServers(process.env)).filter((n) => !names.includes(n));
  // A folder that doesn't exist stops it from starting.
  const dirs = [...(input.readDirs ?? []), join(input.runDir, 'attachments')].filter((d) =>
    existsSync(d),
  );
  const args = [
    '--output-format=json',
    '--stream=on',
    '--no-ask-user',
    '--no-auto-update',
    '--no-color',
    '--sync-session=off',
    ...copilotPermissions(write, names),
    '--disable-builtin-mcps',
    ...['computer-use', ...own].map((n) => `--disable-mcp-server=${n}`),
    ...(names.length ? [`--additional-mcp-config=@${mcpPath}`] : []),
    ...dirs.map((d) => `--add-dir=${d}`),
    ...(model ? [`--model=${model}`] : []),
  ];

  const live = liveText(input.onPartial);
  const parser = copilotParser(input.cwd, model, input.onPartial ? (t) => live.set(t) : undefined);
  return runCli({
    label: 'Copilot CLI',
    command: input.command,
    args,
    cwd: input.cwd,
    env: agentEnv(process.env, { ...projectEnv, ...STRICT_ENV }, 'copilot'),
    // A message that begins with "/" would be taken for a command.
    stdin: input.prompt.startsWith('/') ? `Message: ${input.prompt}` : input.prompt,
    signal: input.signal,
    background: input.background ?? false,
    onLine: (line) => {
      for (const event of parser.line(line)) input.onEvent(event);
    },
    onClose: (code, stderr) => {
      live.stop();
      const done = parser.finish(code, stderr);
      if (!input.signal.aborted) input.onEvent(done);
      return { ok: done.ok, reason: done.ok ? null : clip(done.summary, 300) };
    },
  });
}
