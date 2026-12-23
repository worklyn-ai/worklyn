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

/* ---------- agy --output-format stream-json → RuntimeEvent (D196) ---------- */

/** Antigravity's tools (older names too) under the names Worklyn shows for every AI. */
const TOOL_NAMES: Record<string, string> = {
  read_file: 'Read',
  view_file: 'Read',
  write_file: 'Write',
  write_to_file: 'Write',
  edit_file: 'Edit',
  replace_file_content: 'Edit',
  multi_replace_file_content: 'Edit',
  run_command: 'Bash',
  list_dir: 'Glob',
  find_by_name: 'Glob',
  grep_search: 'Grep',
  search_web: 'WebSearch',
  read_url_content: 'WebFetch',
  invoke_subagent: 'Agent',
};

/** The tool's parameters in the shape toolSummary reads. */
function toolInput(p: Json): Json {
  const path =
    str(p.Path) || str(p.AbsolutePath) || str(p.TargetFile) || str(p.DirectoryPath) || str(p.path);
  return {
    file_path: path,
    path: path || str(p.SearchPath) || str(p.SearchDirectory),
    command: str(p.CommandLine),
    pattern: str(p.Pattern) || str(p.Query),
    query: str(p.query),
    url: str(p.Url),
  };
}

/** What a run that didn't succeed says when it gives no error of its own. */
const STATUS_REASON: Record<string, string> = {
  CANCELED: 'Antigravity CLI was cancelled',
  INTERRUPTED: 'Antigravity CLI was interrupted',
  WAITING: 'Antigravity CLI stopped to wait for an answer',
};

/**
 * Follows one Antigravity CLI run. Text arrives as deltas per step; the text after the last tool
 * call is the answer. `finish` makes the "done" event once the process has ended.
 */
export function antigravityParser(
  cwd: string,
  model: string | null = null,
  onText?: (text: string) => void,
) {
  let conversation = '';
  let step: unknown = null;
  let block = '';
  let answer = '';
  let result: Json | null = null;
  const openTools = new Set<string>();

  /** End the text the agent was writing: it becomes a message event. */
  const flush = (): RuntimeEvent[] => {
    const text = block;
    block = '';
    if (!text.trim()) return [];
    answer = text;
    return [{ type: 'message', text: clip(text, MAX_TEXT) }];
  };

  const stepEvents = (s: Json): RuntimeEvent[] => {
    // A sub-agent's steps are its own conversation: its text is not the answer.
    const own = !str(s.conversation_id) || str(s.conversation_id) === conversation;
    if (s.step_type === 'agent_response') {
      if (!own) return [];
      const events = s.step_index === step ? [] : flush();
      step = s.step_index;
      const delta = str(s.text_delta);
      if (delta) {
        block += delta;
        onText?.(block);
      }
      return events;
    }
    if (s.step_type !== 'tool') return [];
    const info = isObj(s.tool_info) ? s.tool_info : {};
    const name = str(info.name) || str(s.tool_name);
    const tool = TOOL_NAMES[name] ?? name;
    const id = `${str(s.conversation_id)}:${String(s.step_index)}`;
    const events = own ? flush() : [];
    if (own) answer = '';
    if (!openTools.has(id)) {
      openTools.add(id);
      const params = isObj(info.parameters) ? info.parameters : {};
      const summary = toolSummary(tool, toolInput(params), cwd);
      events.push({ type: 'tool_use', id, tool, summary });
    }
    if (s.state === 'DONE') {
      openTools.delete(id);
      const error = isObj(info.error) ? str(info.error.message) || 'The tool failed' : '';
      events.push({
        type: 'tool_result',
        id,
        ok: !error,
        preview: clip(error || str(info.output), MAX_OUTPUT),
      });
    }
    return events;
  };

  return {
    line(line: string): RuntimeEvent[] {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        return line.trim() ? [{ type: 'log', level: 'info', text: clip(line, MAX_PREVIEW) }] : [];
      }
      if (!isObj(msg)) return [];
      if (msg.event === 'init') {
        conversation = str(msg.conversation_id);
        const init = isObj(msg.init) ? msg.init : {};
        // No session id: a chat always sends the whole conversation (see runAntigravity).
        return [{ type: 'started', sessionId: null, model: str(init.model) || model }];
      }
      if (msg.event === 'step_update' && isObj(msg.step_update)) return stepEvents(msg.step_update);
      if (msg.event === 'result' && isObj(msg.result)) {
        result = msg.result;
        return flush();
      }
      return [];
    },
    /** The closing event, once the process has ended. */
    finish(code: number | null, stderr: string): Extract<RuntimeEvent, { type: 'done' }> {
      const status = str(result?.status);
      const ok = status === 'SUCCESS';
      const usage = isObj(result?.usage) ? result.usage : {};
      const reason =
        str(result?.error) ||
        STATUS_REASON[status] ||
        (code === 0 && !stderr
          ? 'Antigravity CLI ended without an answer'
          : failureReason('Antigravity CLI', code, stderr));
      const output = num(usage.output_tokens);
      return {
        type: 'done',
        ok,
        summary: clip(ok ? answer || str(result?.response) : reason, MAX_RESULT),
        turns: null,
        costUsd: null,
        tokensIn: num(usage.input_tokens),
        tokensOut: output === null ? null : output + (num(usage.thinking_tokens) ?? 0),
      };
    },
  };
}

/* ---------- Running Antigravity CLI ---------- */

const slashes = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '');

/** A name that can't change the meaning of a permission rule it is put into. */
const SERVER_NAME = /^[\w.-]+$/;

/** A Claude Code MCP entry as Antigravity's; null when it has no equivalent (the old SSE kind). */
function antigravityServer(raw: Json): Json | null {
  if (str(raw.url)) {
    if (raw.type === 'sse') return null;
    return { serverUrl: str(raw.url), ...(isObj(raw.headers) && { headers: raw.headers }) };
  }
  if (!str(raw.command)) return null;
  return {
    command: str(raw.command),
    args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    ...(isObj(raw.env) && { env: raw.env }),
  };
}

/** This run's MCP servers in Antigravity's format, and the ones it can't use. */
export function antigravityServers(servers: Json): {
  mcp: Record<string, Json>;
  skipped: string[];
} {
  const mcp: Record<string, Json> = {};
  const skipped: string[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    const server = isObj(raw) && SERVER_NAME.test(name) ? antigravityServer(raw) : null;
    if (server) mcp[name] = server;
    else skipped.push(name);
  }
  return { mcp, skipped };
}

/**
 * The settings of one run (`--settings`, for this session only). What isn't allowed here would
 * ask, and headless that means refused, so everything a run may do is listed. Deny rules win in
 * every mode; the machine owner's own ones are kept.
 */
export function antigravitySettings(opts: {
  write: boolean;
  /** Worklyn's own folder for the run, which holds its MCP servers. */
  home: string;
  /** Folders it may read. */
  readDirs: string[];
  servers: string[];
  owner?: { deny: string[]; ask: string[] };
}): Json {
  const allow = [
    ...opts.readDirs.map((d) => `read_file(${slashes(d)})`),
    'read_url(*)',
    ...opts.servers.map((n) => `mcp(${n}/*)`),
    // The second form is for commands it only matches as a whole line: every one on Windows.
    ...(opts.write ? ['command(*)', 'command(regex:[\\s\\S]*)'] : []),
  ];
  const deny = [
    // Servers' tokens are in there; not reading it means not writing it either.
    `read_file(${slashes(opts.home)}/.agents)`,
    'execute_url(*)',
    'download_url(*)',
    ...(opts.write ? [] : ['write_file(*)', 'command(*)', 'command(regex:[\\s\\S]*)']),
    ...(opts.owner?.deny ?? []),
  ];
  return {
    // Set, because an unset one means "auto": Antigravity itself then approves commands.
    agentMode: opts.write ? 'accept-edits' : '',
    toolPermission: 'request-review',
    allowNonWorkspaceAccess: false,
    disableSlashCommands: true,
    // Only our folder: the repository's own hooks and MCP servers are repo content.
    trustedWorkspaces: [opts.home],
    permissions: { allow, deny, ask: opts.owner?.ask ?? [] },
  };
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/** What the machine's owner forbade in Antigravity's own settings: a run's settings replace them. */
export async function ownerRules(home = homedir()): Promise<{ deny: string[]; ask: string[] }> {
  try {
    const path = join(home, '.gemini', 'antigravity-cli', 'settings.json');
    const parsed = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as unknown;
    const rules = isObj(parsed) && isObj(parsed.permissions) ? parsed.permissions : {};
    return { deny: strings(rules.deny), ask: strings(rules.ask) };
  } catch {
    return { deny: [], ask: [] };
  }
}

/**
 * Runs Antigravity CLI headless, with the prompt as one JSON message on stdin.
 *
 * It loads hooks, MCP servers and agents from its workspace folders, which for a repository is
 * code someone else wrote. An answer therefore starts in a folder of Worklyn's own and only gets
 * leave to read the project. Work must start in the project (its commands run there), where the
 * agent runs the repository's code anyway. The same folder carries the run's MCP servers, since
 * there is no other way to pass them for one run.
 */
export async function runAntigravity(input: AgentRunInput): Promise<AgentRunResult> {
  // Never continued: an answer's folder is new each time. The runner sends the conversation.
  if (input.resumeSessionId) return { ok: false, reason: 'Antigravity chats are not continued' };
  const write = !input.readOnly && canChange(input.allowedTools);
  const home = join(input.runDir, 'antigravity');
  await mkdir(join(home, '.agents'), { recursive: true });

  const { mcp, skipped } = antigravityServers(await readMcpServers(input.mcpConfigPath));
  if (skipped.length) {
    input.onEvent({
      type: 'log',
      level: 'warn',
      text: `Antigravity CLI can't use these MCP servers: ${skipped.join(', ')}`,
    });
  }
  const settingsPath = join(input.runDir, 'antigravity-settings.json');
  const settings = antigravitySettings({
    write,
    home,
    readDirs: [input.cwd, ...(input.readDirs ?? []), join(input.runDir, 'attachments')],
    servers: Object.keys(mcp),
    owner: await ownerRules(),
  });
  await Promise.all([
    writeFile(
      join(home, '.agents', 'mcp_config.json'),
      JSON.stringify({ mcpServers: mcp }, null, 2),
      { mode: 0o600 },
    ),
    writeFile(settingsPath, JSON.stringify(settings, null, 2)),
  ]);

  const model = input.model && MODEL_ID.test(input.model) ? input.model : null;
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--settings',
    settingsPath,
    '--disable-slash-commands',
    ...(model ? ['--model', model] : []),
    ...(write ? ['--add-dir', home] : []),
  ];
  // Also keeps a message that begins with "/" from being taken for a command.
  const intro = write
    ? `The project is the current folder: ${input.cwd}`
    : `The project is in ${input.cwd}. Read its files there, by their full paths. You can only read: you cannot change files or run commands.`;
  const content = `${intro}\n\n${input.prompt}`;

  const live = liveText(input.onPartial);
  const parser = antigravityParser(
    input.cwd,
    model,
    input.onPartial ? (t) => live.set(t) : undefined,
  );
  return runCli({
    label: 'Antigravity CLI',
    command: input.command,
    args,
    cwd: write ? input.cwd : home,
    env: agentEnv(process.env, input.env, 'antigravity'),
    stdin: `${JSON.stringify({ event: 'user', message: { content } })}\n`,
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
