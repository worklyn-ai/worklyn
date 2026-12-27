import { mkdir, writeFile } from 'node:fs/promises';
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

/* ---------- gemini --output-format stream-json → RuntimeEvent (D96) ---------- */

/** Gemini CLI's tools under the names Worklyn shows for every AI (Claude Code's). */
const TOOL_NAMES: Record<string, string> = {
  read_file: 'Read',
  read_many_files: 'Read',
  write_file: 'Write',
  replace: 'Edit',
  edit: 'Edit',
  run_shell_command: 'Bash',
  glob: 'Glob',
  list_directory: 'Glob',
  search_file_content: 'Grep',
  grep_search: 'Grep',
  web_fetch: 'WebFetch',
  google_web_search: 'WebSearch',
  write_todos: 'TodoWrite',
};

/** The tool's parameters in the shape toolSummary reads. */
function toolInput(name: string, p: Json): Json {
  const path = str(p.file_path) || str(p.absolute_path) || str(p.path) || str(p.dir_path);
  switch (name) {
    case 'read_many_files': {
      const paths = Array.isArray(p.paths) ? p.paths : Array.isArray(p.include) ? p.include : [];
      return { file_path: paths.map(String).join(', ') };
    }
    case 'list_directory':
      return { path };
    case 'web_fetch':
      return { url: str(p.url) || str(p.prompt) };
    default:
      return { ...p, file_path: path, command: str(p.command), pattern: str(p.pattern) };
  }
}

/**
 * Follows one Gemini CLI run. Its answer arrives as assistant text deltas between tool calls;
 * the text after the last tool call is the answer (like Claude Code's result).
 */
export function geminiParser(cwd: string, onText?: (text: string) => void) {
  let block = '';
  let answer = '';
  let lastError = '';

  /** End the text the agent was writing: it becomes a message event. */
  const flush = (): RuntimeEvent[] => {
    const text = block;
    block = '';
    if (!text.trim()) return [];
    answer = text;
    return [{ type: 'message', text: clip(text, MAX_TEXT) }];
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
      switch (msg.type) {
        case 'init':
          return [
            {
              type: 'started',
              sessionId: str(msg.session_id) || null,
              model: str(msg.model) || null,
            },
          ];
        case 'message':
          if (msg.role !== 'assistant') return [];
          block = msg.delta === true ? block + str(msg.content) : str(msg.content);
          onText?.(block);
          return [];
        case 'tool_use': {
          const name = str(msg.tool_name);
          const tool = TOOL_NAMES[name] ?? name;
          const params = isObj(msg.parameters) ? msg.parameters : {};
          return [
            ...flush(),
            {
              type: 'tool_use',
              id: str(msg.tool_id),
              tool,
              summary: toolSummary(tool, toolInput(name, params), cwd),
            },
          ];
        }
        case 'tool_result': {
          const error = isObj(msg.error) ? str(msg.error.message) : '';
          return [
            {
              type: 'tool_result',
              id: str(msg.tool_id),
              ok: msg.status === 'success',
              preview: clip(str(msg.output) || error, MAX_OUTPUT),
            },
          ];
        }
        case 'error':
          if (msg.severity === 'error') lastError = str(msg.message);
          return [
            {
              type: 'log',
              level: msg.severity === 'error' ? 'error' : 'warn',
              text: clip(str(msg.message), MAX_PREVIEW),
            },
          ];
        case 'result': {
          const events = flush();
          const ok = msg.status === 'success';
          const error = isObj(msg.error) ? str(msg.error.message) : '';
          const stats = isObj(msg.stats) ? msg.stats : {};
          return [
            ...events,
            {
              type: 'done',
              ok,
              summary: clip(
                ok ? answer : error || lastError || 'Gemini CLI reported an error',
                MAX_RESULT,
              ),
              turns: null,
              costUsd: null,
              tokensIn: num(stats.input_tokens),
              tokensOut: num(stats.output_tokens),
            },
          ];
        }
        default:
          return [];
      }
    },
    get lastError() {
      return lastError;
    },
  };
}

/* ---------- Running Gemini CLI ---------- */

/** Tools that change files, run commands or write memory: never in an answer-only run. */
const CHANGING_TOOLS = [
  'run_shell_command',
  'write_file',
  'replace',
  'edit',
  'save_memory',
  'write_todos',
];

/** A Claude Code MCP entry as Gemini CLI's (http → httpUrl, sse → url; stdio unchanged). */
function geminiServer(raw: Json): Json {
  const headers = isObj(raw.headers) ? { headers: raw.headers } : {};
  if (str(raw.url)) {
    return raw.type === 'sse'
      ? { url: str(raw.url), ...headers }
      : { httpUrl: str(raw.url), ...headers };
  }
  const rest = { ...raw };
  delete rest.type;
  return rest;
}

/**
 * The settings Worklyn gives Gemini CLI for one run, as its system settings (the highest
 * precedence, D96): only this run's MCP servers, no hooks or tool discovery commands from repo
 * settings, and no changing tools at all for an answer.
 */
export function geminiSettings(servers: Json, write: boolean): Json {
  const names = Object.keys(servers);
  return {
    hooksConfig: { enabled: false },
    tools: {
      discoveryCommand: '',
      callCommand: '',
      allowed: [],
      ...(!write && { exclude: CHANGING_TOOLS }),
    },
    // An allow-list naming nothing real lets no server start.
    mcp: { allowed: names.length ? names : ['worklyn-none'] },
    mcpServers: Object.fromEntries(
      Object.entries(servers).flatMap(([name, raw]) =>
        isObj(raw) ? [[name, geminiServer(raw)]] : [],
      ),
    ),
  };
}

/**
 * Runs Gemini CLI headless (`--output-format stream-json`). Work runs approve their own tool
 * calls in the task's worktree (yolo); answers and plans can only read. The prompt goes on
 * stdin, followed by a fixed instruction passed with -p (which makes the run headless).
 */
export async function runGemini(input: AgentRunInput): Promise<AgentRunResult> {
  await mkdir(input.runDir, { recursive: true });
  const write = !input.readOnly && canChange(input.allowedTools);
  const servers = await readMcpServers(input.mcpConfigPath);
  const settingsPath = join(input.runDir, 'gemini-settings.json');
  await writeFile(settingsPath, JSON.stringify(geminiSettings(servers, write), null, 2));

  const model = input.model && MODEL_ID.test(input.model) ? input.model : null;
  const names = Object.keys(servers);
  const args = [
    '--output-format',
    'stream-json',
    '--approval-mode',
    write ? 'yolo' : 'default',
    ...(model ? ['--model', model] : []),
    ...(names.length ? ['--allowed-mcp-server-names', names.join(',')] : []),
    // Reference projects (D163): more folders it may read.
    ...(input.readDirs?.length ? ['--include-directories', input.readDirs.join(',')] : []),
    // Continue the chat's earlier session (D137).
    ...(input.resumeSessionId ? ['--resume', input.resumeSessionId] : []),
    '-p',
    'Do the task described above.',
  ];

  const live = liveText(input.onPartial);
  const parser = geminiParser(input.cwd, input.onPartial ? (t) => live.set(t) : undefined);
  let done: RuntimeEvent | null = null;
  return runCli({
    label: 'Gemini CLI',
    command: input.command,
    args,
    cwd: input.cwd,
    env: agentEnv(
      process.env,
      {
        ...input.env,
        GEMINI_CLI_SYSTEM_SETTINGS_PATH: settingsPath,
        // A folder Gemini doesn't trust silently drops yolo; an answer stays untrusted, so the
        // repo's own .gemini settings are not loaded at all.
        ...(write && { GEMINI_CLI_TRUST_WORKSPACE: 'true' }),
      },
      'gemini',
    ),
    stdin: input.prompt,
    signal: input.signal,
    background: input.background ?? false,
    onLine: (line) => {
      for (const event of parser.line(line)) {
        if (event.type === 'done') done = event;
        input.onEvent(event);
      }
    },
    answered: () => !!input.readOnly && done !== null,
    onClose: (code, stderr) => {
      live.stop();
      const result = done as RuntimeEvent | null;
      if (result?.type === 'done') {
        return {
          ok: result.ok,
          reason: result.ok ? null : clip(result.summary || 'Agent reported an error', 300),
        };
      }
      return {
        ok: false,
        reason: failureReason('Gemini CLI', code, parser.lastError || stderr),
      };
    },
  });
}
