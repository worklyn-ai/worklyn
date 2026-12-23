import { mkdir } from 'node:fs/promises';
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

/* ---------- opencode run --format json → RuntimeEvent (D195) ---------- */

/** OpenCode's tools under the names Worklyn shows for every AI (Claude Code's). */
const TOOL_NAMES: Record<string, string> = {
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  patch: 'Edit',
  shell: 'Bash',
  glob: 'Glob',
  grep: 'Grep',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  skill: 'Skill',
  subagent: 'Agent',
};

/** The files a patch touches, from its "*** Update File: path" lines. */
const patchedFiles = (patch: string) =>
  [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]!.trim());

/** The tool's input in the shape toolSummary reads. */
function toolInput(name: string, p: Json): Json {
  if (name === 'patch') return { file_path: patchedFiles(str(p.patchText)).join(', ') };
  return { ...p, file_path: str(p.path) };
}

/**
 * Follows one OpenCode run. It reports whole text parts and finished tool calls, and has no
 * closing event: the run is over when the process ends, so `finish` makes the "done" event.
 */
export function opencodeParser(cwd: string, model: string | null = null) {
  let started = false;
  let answer = '';
  let answerMessage = '';
  let error = '';
  let cost = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let counted = false;

  const partEvents = (msg: Json, part: Json): RuntimeEvent[] => {
    switch (msg.type) {
      case 'text': {
        const text = str(part.text);
        if (!text.trim()) return [];
        // One message can hold several text parts: together they are the answer.
        const id = str(part.messageID);
        answer = answer && id === answerMessage ? `${answer}\n\n${text}` : text;
        answerMessage = id;
        return [{ type: 'message', text: clip(text, MAX_TEXT) }];
      }
      case 'reasoning':
        return str(part.text).trim()
          ? [{ type: 'thinking', text: clip(str(part.text), MAX_TEXT) }]
          : [];
      case 'tool_use': {
        // The answer is what it says after its last tool call.
        answer = '';
        const name = str(part.tool);
        const tool = TOOL_NAMES[name] ?? name;
        const state = isObj(part.state) ? part.state : {};
        const input = isObj(state.input) ? state.input : {};
        const id = str(part.id);
        return [
          { type: 'tool_use', id, tool, summary: toolSummary(tool, toolInput(name, input), cwd) },
          {
            type: 'tool_result',
            id,
            ok: state.status === 'completed',
            preview: clip(str(state.output) || str(state.error), MAX_OUTPUT),
          },
        ];
      }
      case 'step_finish': {
        const tokens = isObj(part.tokens) ? part.tokens : {};
        const cache = isObj(tokens.cache) ? tokens.cache : {};
        cost += num(part.cost) ?? 0;
        tokensIn += (num(tokens.input) ?? 0) + (num(cache.read) ?? 0) + (num(cache.write) ?? 0);
        tokensOut += (num(tokens.output) ?? 0) + (num(tokens.reasoning) ?? 0);
        counted = true;
        return [];
      }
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
      if (!isObj(msg)) return [];
      if (msg.type === 'error') {
        error = (isObj(msg.error) ? str(msg.error.message) : '') || 'OpenCode reported an error';
        return [{ type: 'log', level: 'error', text: clip(error, MAX_PREVIEW) }];
      }
      const events: RuntimeEvent[] = [];
      if (!started) {
        started = true;
        // No session id: OpenCode silently opens an empty session when asked for one that is
        // gone, so chats always send it the whole conversation instead of resuming (D137).
        events.push({ type: 'started', sessionId: null, model });
      }
      if (msg.type === 'retry') {
        const reason = isObj(msg.error) ? str(msg.error.message) : '';
        events.push({ type: 'log', level: 'warn', text: clip(`Retrying: ${reason}`, MAX_PREVIEW) });
      } else if (isObj(msg.part)) {
        events.push(...partEvents(msg, msg.part));
      }
      return events;
    },
    /** The closing event, once the process has ended. */
    finish(code: number | null, stderr: string): Extract<RuntimeEvent, { type: 'done' }> {
      const ok = code === 0 && !error && started;
      const reason =
        error ||
        (code === 0 ? 'OpenCode ended without an answer' : failureReason('OpenCode', code, stderr));
      return {
        type: 'done',
        ok,
        summary: clip(ok ? answer : reason, MAX_RESULT),
        turns: null,
        // 0 for local models and subscriptions: nothing was charged per use, so say nothing.
        costUsd: cost > 0 ? cost : null,
        tokensIn: counted ? tokensIn : null,
        tokensOut: counted ? tokensOut : null,
      };
    },
  };
}

/* ---------- Running OpenCode ---------- */

/** The agent Worklyn defines for its runs; its rules come after everyone else's. */
export const OPENCODE_AGENT = 'worklyn';

type Rule = { action: string; resource: string; effect: 'allow' | 'deny' };
const deny = (action: string, resource = '*'): Rule => ({ action, resource, effect: 'deny' });
const allow = (action: string, resource = '*'): Rule => ({ action, resource, effect: 'allow' });

/** Tools that change files, run commands, start agents or wait for a person. */
const CHANGING_ACTIONS = ['shell', 'edit', 'subagent', 'generate_image', 'question'];
/** All an answer may use, besides the run's own MCP servers. */
const READING_ACTIONS = ['read', 'glob', 'grep', 'webfetch', 'websearch', 'external_directory'];

/** OpenCode's name for an MCP server in its tool names: <server>_<tool>. */
const serverPrefix = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_');

/** `{env:X}` and `{file:x}` are filled in by OpenCode: never in values that came from elsewhere. */
const literal = (value: string) => !/\{(?:env|file):/i.test(value);

/** A Claude Code MCP entry as OpenCode's; null when it can't be passed on safely. */
function opencodeServer(raw: Json): Json | null {
  // Tools directly, not through OpenCode's "Code Mode", so each call is shown and checked.
  const shared = { codemode: false };
  if (str(raw.url)) {
    const headers = isObj(raw.headers) ? raw.headers : {};
    return { type: 'remote', url: str(raw.url), headers, oauth: false, ...shared };
  }
  if (!str(raw.command)) return null;
  const args = Array.isArray(raw.args) ? raw.args.map(String) : [];
  return {
    type: 'local',
    command: [str(raw.command), ...args],
    ...(isObj(raw.env) && { environment: raw.env }),
    ...shared,
  };
}

const slashes = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '');

/**
 * The settings of one run, passed inline (OPENCODE_CONFIG_CONTENT). An answer may only read, by
 * two rules: a policy refuses every tool that isn't on the reading list, tools of plugins
 * included, and the agent's own permissions refuse the changing ones. Both are needed: the
 * machine owner's policies outrank ours (so what they block stays blocked, but a blanket allow
 * of theirs would lift our policy), while nothing comes after the agent's permissions.
 */
export function opencodeConfig(
  servers: Json,
  write: boolean,
  readDirs: string[] = [],
): { config: Json; skipped: string[] } {
  const mcp: Record<string, Json> = {};
  const skipped: string[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    const server = isObj(raw) ? opencodeServer(raw) : null;
    if (server && literal(JSON.stringify(server))) mcp[name] = server;
    else skipped.push(name);
  }
  const names = Object.keys(mcp);
  const permissions: Rule[] = write
    ? [
        deny('question'),
        // Files inside the checkout have relative paths; absolute ones are somewhere else.
        deny('edit', '/*'),
        deny('edit', '?:/*'),
      ]
    : [
        ...CHANGING_ACTIONS.map((a) => deny(a)),
        deny('external_directory'),
        ...readDirs.flatMap((d) => [
          allow('external_directory', slashes(d)),
          allow('external_directory', `${slashes(d)}/*`),
        ]),
      ];
  const secrets = [deny('read', '*.env'), deny('read', '*.env.*'), allow('read', '*.env.example')];
  const policies: Rule[] = [
    // Only this run's MCP servers, not the ones set up on the machine.
    deny('mcp.use'),
    ...names.map((n) => allow('mcp.use', n)),
    ...(write
      ? []
      : [
          deny('tool.use'),
          ...READING_ACTIONS.map((a) => allow('tool.use', `${a}:*`)),
          ...names.map((n) => allow('tool.use', `${serverPrefix(n)}_*`)),
        ]),
  ];
  return {
    skipped,
    config: {
      share: 'disabled',
      mcp: { servers: mcp },
      policies,
      agents: {
        [OPENCODE_AGENT]: {
          description: 'Runs work for Worklyn',
          mode: 'primary',
          permissions: [...permissions, ...secrets],
        },
      },
    },
  };
}

/** Settings files in the repository are repo content, plugins (code) included: never loaded. */
export const OPENCODE_NO_PROJECT = {
  OPENCODE_CONFIG_PROJECT_DISABLE: '1',
  OPENCODE_DISABLE_CLAUDE_CODE: '1',
};

/**
 * Runs OpenCode headless (`opencode run --format json`) with a private server for this run, so
 * the run's settings can't mix with an OpenCode already open on the machine. The prompt goes on
 * stdin. It uses the model and keys its owner set up with `opencode auth login`.
 */
export async function runOpencode(input: AgentRunInput): Promise<AgentRunResult> {
  // Never continued (see `started` above): the runner then sends the whole conversation.
  if (input.resumeSessionId) return { ok: false, reason: 'OpenCode sessions are not continued' };
  await mkdir(input.runDir, { recursive: true });
  const write = !input.readOnly && canChange(input.allowedTools);
  const { config, skipped } = opencodeConfig(await readMcpServers(input.mcpConfigPath), write, [
    ...(input.readDirs ?? []),
    join(input.runDir, 'attachments'),
  ]);
  if (skipped.length) {
    input.onEvent({
      type: 'log',
      level: 'warn',
      text: `OpenCode can't use these MCP servers: ${skipped.join(', ')}`,
    });
  }
  const model = input.model && MODEL_ID.test(input.model) ? input.model : null;
  const args = [
    'run',
    '--standalone',
    '--format',
    'json',
    '--archived',
    '--agent',
    OPENCODE_AGENT,
    ...(model ? ['--model', model] : []),
    // Work approves its own tool calls; what is denied stays denied. An answer never does.
    ...(write ? ['--auto'] : []),
  ];

  const parser = opencodeParser(input.cwd, model);
  return runCli({
    label: 'OpenCode',
    command: input.command,
    args,
    cwd: input.cwd,
    env: agentEnv(
      process.env,
      {
        ...input.env,
        ...OPENCODE_NO_PROJECT,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      },
      'opencode',
    ),
    stdin: input.prompt,
    signal: input.signal,
    background: input.background ?? false,
    onLine: (line) => {
      for (const event of parser.line(line)) input.onEvent(event);
    },
    onClose: (code, stderr) => {
      const done = parser.finish(code, stderr);
      if (!input.signal.aborted) input.onEvent(done);
      return { ok: done.ok, reason: done.ok ? null : clip(done.summary, 300) };
    },
  });
}
