import { mkdir, readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MODEL_ID, type RuntimeEvent } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import {
  canChange,
  clip,
  failureReason,
  isObj,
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
import { answerLive } from './codex-live.js';

/* ---------- codex exec --json → RuntimeEvent (D96) ---------- */

/** "bash -lc 'npm test'" → "npm test"; PowerShell's -Command likewise. */
export function unwrapShell(command: string): string {
  const m =
    /^\S*?(?:bash|zsh|sh)(?:\.exe)?"?\s+-l?c\s+([\s\S]+)$/i.exec(command) ??
    /^\S*?(?:powershell|pwsh)(?:\.exe)?"?\s+(?:-NoProfile\s+)?-Command\s+([\s\S]+)$/i.exec(command);
  if (!m) return command;
  const inner = m[1]!.trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(inner);
  return quoted ? quoted[2]! : inner;
}

/** What a finished MCP tool call returned, as text. */
function mcpText(item: Json): string {
  if (isObj(item.error)) return str(item.error.message);
  const result = isObj(item.result) ? item.result : null;
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .map((c) => (isObj(c) && c.type === 'text' ? str(c.text) : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * Follows one Codex run's JSONL events. Codex reports each item (command, file change, MCP
 * call, message) when it starts and when it completes; the last agent message is the answer.
 */
export function codexParser(cwd: string, model: string | null = null) {
  const started = new Set<string>();
  let answer = '';
  let lastError = '';

  const toolUse = (id: string, tool: string, input: Json): RuntimeEvent => ({
    type: 'tool_use',
    id,
    tool,
    summary: toolSummary(tool, input, cwd),
  });

  const itemStart = (item: Json): RuntimeEvent[] => {
    const id = str(item.id);
    switch (item.type) {
      case 'command_execution':
        started.add(id);
        return [toolUse(id, 'Bash', { command: unwrapShell(str(item.command)) })];
      case 'mcp_tool_call':
        started.add(id);
        return [
          {
            type: 'tool_use',
            id,
            tool: `mcp__${str(item.server)}__${str(item.tool)}`,
            summary: '',
          },
        ];
      case 'web_search':
        started.add(id);
        return [toolUse(id, 'WebSearch', { query: str(item.query) })];
      default:
        return [];
    }
  };

  const itemDone = (item: Json): RuntimeEvent[] => {
    const id = str(item.id);
    const opening = started.has(id) ? [] : itemStart(item);
    switch (item.type) {
      case 'agent_message': {
        const text = str(item.text);
        if (!text.trim()) return [];
        answer = text;
        return [{ type: 'message', text: clip(text, MAX_TEXT) }];
      }
      case 'reasoning':
        return str(item.text).trim()
          ? [{ type: 'thinking', text: clip(str(item.text), MAX_TEXT) }]
          : [];
      case 'command_execution':
        return [
          ...opening,
          {
            type: 'tool_result',
            id,
            ok: item.status === 'completed' && (num(item.exit_code) ?? 0) === 0,
            preview: clip(str(item.aggregated_output), MAX_OUTPUT),
          },
        ];
      case 'mcp_tool_call':
        return [
          ...opening,
          {
            type: 'tool_result',
            id,
            ok: item.status === 'completed' && !isObj(item.error),
            preview: clip(mcpText(item), MAX_OUTPUT),
          },
        ];
      case 'web_search':
        return [...opening, { type: 'tool_result', id, ok: true, preview: '' }];
      case 'file_change': {
        const changes = Array.isArray(item.changes) ? item.changes.filter(isObj) : [];
        return changes.flatMap((c, i): RuntimeEvent[] => {
          const key = `${id}:${i}`;
          const tool = c.kind === 'add' ? 'Write' : c.kind === 'delete' ? 'Delete' : 'Edit';
          return [
            toolUse(key, tool, { file_path: str(c.path) }),
            { type: 'tool_result', id: key, ok: item.status !== 'failed', preview: '' },
          ];
        });
      }
      case 'error':
        return [{ type: 'log', level: 'warn', text: clip(str(item.message), MAX_PREVIEW) }];
      default:
        return [];
    }
  };

  return {
    line(line: string): RuntimeEvent[] {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        return line.trim() ? [{ type: 'log', level: 'info', text: clip(line, MAX_PREVIEW) }] : [];
      }
      return isObj(msg) ? this.message(msg) : [];
    },
    message(msg: Json): RuntimeEvent[] {
      const item = isObj(msg.item) ? msg.item : null;
      switch (msg.type) {
        case 'thread.started':
          return [{ type: 'started', sessionId: str(msg.thread_id) || null, model }];
        case 'item.started':
          return item ? itemStart(item) : [];
        case 'item.completed':
          return item ? itemDone(item) : [];
        case 'turn.completed': {
          const usage = isObj(msg.usage) ? msg.usage : {};
          return [
            {
              type: 'done',
              ok: true,
              summary: clip(answer, MAX_RESULT),
              turns: null,
              costUsd: null,
              tokensIn: num(usage.input_tokens),
              tokensOut: num(usage.output_tokens),
            },
          ];
        }
        case 'turn.failed': {
          const message = isObj(msg.error) ? str(msg.error.message) : '';
          return [
            {
              type: 'done',
              ok: false,
              summary: clip(message || lastError || 'Codex reported an error', MAX_RESULT),
              turns: null,
              costUsd: null,
              tokensIn: null,
              tokensOut: null,
            },
          ];
        }
        case 'error':
          lastError = str(msg.message);
          return [{ type: 'log', level: 'warn', text: clip(lastError, MAX_PREVIEW) }];
        default:
          return [];
      }
    },
    get lastError() {
      return lastError;
    },
  };
}

/* ---------- Running Codex ---------- */

const SERVER_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const toml = (v: string) => JSON.stringify(v);

/**
 * The run's MCP servers as Codex config overrides. Bearer tokens travel in environment
 * variables (bearer_token_env_var), never on the command line; a server that needs other
 * secrets in its config is skipped and said so.
 */
export function codexMcp(servers: Json): {
  args: string[];
  env: Record<string, string>;
  skipped: string[];
} {
  const args: string[] = [];
  const env: Record<string, string> = {};
  const skipped: string[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    if (!SERVER_NAME.test(name) || !isObj(raw)) {
      skipped.push(name);
      continue;
    }
    const key = `mcp_servers.${name}`;
    if (str(raw.url)) {
      const headers = isObj(raw.headers) ? raw.headers : {};
      const names = Object.keys(headers);
      const bearer = /^Bearer\s+(\S+)$/i.exec(str(headers.Authorization));
      if (names.length > (bearer ? 1 : 0)) {
        skipped.push(name);
        continue;
      }
      args.push('-c', `${key}.url=${toml(str(raw.url))}`);
      if (bearer) {
        const variable = `MCP_BEARER_${name.toUpperCase().replace(/-/g, '_')}`;
        env[variable] = bearer[1]!;
        args.push('-c', `${key}.bearer_token_env_var=${toml(variable)}`);
      }
    } else if (str(raw.command)) {
      if (isObj(raw.env) && Object.keys(raw.env).length) {
        skipped.push(name);
        continue;
      }
      const list = Array.isArray(raw.args) ? raw.args.map(String) : [];
      args.push('-c', `${key}.command=${toml(str(raw.command))}`);
      args.push('-c', `${key}.args=[${list.map(toml).join(',')}]`);
    } else {
      skipped.push(name);
    }
  }
  return { args, env, skipped };
}

/**
 * On Windows Codex refuses every command until it knows which sandbox to use, also reading a file
 * (D248): it then answers without having seen the project. "unelevated" needs no administrator;
 * what the person set for themselves stays.
 */
export async function windowsSandbox(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): Promise<string[]> {
  if (platform !== 'win32') return [];
  const home = env.CODEX_HOME ?? join(homedir(), '.codex');
  const own = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '');
  const table = /^\s*\[windows\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(own)?.[1] ?? '';
  if (/^\s*sandbox\s*=/m.test(table) || /^\s*windows\.sandbox\s*=/m.test(own)) return [];
  return ['-c', 'windows.sandbox="unelevated"'];
}

/**
 * On Windows Codex sets permissions on every file of the temp folder before a command may write.
 * With hundreds of thousands of files there it never got to the command and kept a core busy
 * (D262), so a run that writes gets a small temp folder of its own.
 */
export const ownTemp = (
  runDir: string,
  write: boolean,
  platform: NodeJS.Platform = process.platform,
): string | null => (write && platform === 'win32' ? join(runDir, 'tmp') : null);

/**
 * Runs Codex headless (`codex exec --json`). It works in Codex's own sandbox: read-only for
 * answers and plans, the workspace (the task's worktree) for work. The prompt goes on stdin.
 */
export async function runCodex(input: AgentRunInput): Promise<AgentRunResult> {
  await mkdir(input.runDir, { recursive: true });
  const write = !input.readOnly && canChange(input.allowedTools);
  const mcp = codexMcp(await readMcpServers(input.mcpConfigPath));
  if (mcp.skipped.length) {
    input.onEvent({
      type: 'log',
      level: 'warn',
      text: `Codex can't use these MCP servers safely (they need secrets in their settings): ${mcp.skipped.join(', ')}`,
    });
  }
  const model = input.model && MODEL_ID.test(input.model) ? input.model : null;
  const env = agentEnv(process.env, { ...input.env, ...mcp.env }, 'codex');
  const temp = ownTemp(input.runDir, write);
  if (temp) {
    await mkdir(temp, { recursive: true });
    // Windows names have no case: "Temp" and "TEMP" together would leave it open which one counts.
    for (const key of Object.keys(env)) if (/^(TEMP|TMP)$/i.test(key)) delete env[key];
    Object.assign(env, { TEMP: temp, TMP: temp });
  }
  const configArgs = [...(await windowsSandbox(env)), ...mcp.args];
  // An answer someone waits for shows as it is written; an older Codex tells it at the end.
  if (input.readOnly && input.onPartial) {
    const parser = codexParser(input.cwd, model);
    const answer = await answerLive(input, { configArgs, env, model, parser });
    if (answer) return answer;
  }
  const args = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--color',
    'never',
    '--sandbox',
    write ? 'workspace-write' : 'read-only',
    ...(model ? ['--model', model] : []),
    ...(input.thinking === 'deep' ? ['-c', 'model_reasoning_effort="high"'] : []),
    ...configArgs,
    // Continue the chat's earlier session (D137): codex exec [options] resume <id> -
    ...(input.resumeSessionId ? ['resume', input.resumeSessionId] : []),
    // The prompt is read from stdin.
    '-',
  ];

  const parser = codexParser(input.cwd, model);
  let done: RuntimeEvent | null = null;
  const run = runCli({
    label: 'Codex',
    command: input.command,
    args,
    cwd: input.cwd,
    env,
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
      const result = done as RuntimeEvent | null;
      if (result?.type === 'done') {
        return {
          ok: result.ok,
          reason: result.ok ? null : clip(result.summary || 'Agent reported an error', 300),
        };
      }
      return { ok: false, reason: failureReason('Codex', code, parser.lastError || stderr) };
    },
  });
  // A program the agent left running may still hold a file there: the clean-up takes it later.
  return run.finally(() => temp && rm(temp, { recursive: true, force: true }).catch(() => {}));
}
