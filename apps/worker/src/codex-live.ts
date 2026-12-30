/**
 * Codex's answers word by word (D247). `codex exec` tells its answer only when it is complete;
 * the app server, which Codex's own editor extensions use, tells it as it is written.
 */
import type { RuntimeEvent } from '@worklyn/shared';
import {
  clip,
  failureReason,
  isObj,
  liveText,
  runCli,
  str,
  type AgentRunInput,
  type AgentRunResult,
  type Json,
} from './agent-process.js';
import type { codexParser } from './codex.js';

/** The app server's words for what `codex exec --json` calls the same thing. */
const TYPES: Record<string, string> = {
  agentMessage: 'agent_message',
  commandExecution: 'command_execution',
  mcpToolCall: 'mcp_tool_call',
  webSearch: 'web_search',
  fileChange: 'file_change',
  reasoning: 'reasoning',
};

/** An item as `codex exec --json` would give it, so one parser reads both. */
export function execItem(item: Json): Json {
  return {
    ...item,
    type: TYPES[str(item.type)] ?? '',
    ...(item.type === 'commandExecution' && {
      aggregated_output: item.aggregatedOutput,
      exit_code: item.exitCode,
    }),
    ...(item.type === 'reasoning' && {
      text: Array.isArray(item.summary) ? item.summary.map(str).join('\n') : '',
    }),
    ...(item.type === 'fileChange' &&
      Array.isArray(item.changes) && {
        changes: item.changes.filter(isObj).map((c) => ({
          ...c,
          kind: isObj(c.kind) ? c.kind.type : c.kind,
        })),
      }),
  };
}

/**
 * Answers a question, read-only, never asking for more rights. Null: this Codex can't do it this
 * way, and nothing was asked of the AI yet.
 */
export async function answerLive(
  input: AgentRunInput,
  opts: {
    configArgs: string[];
    env: NodeJS.ProcessEnv;
    model: string | null;
    parser: ReturnType<typeof codexParser>;
  },
): Promise<AgentRunResult | null> {
  const { parser, model } = opts;
  const live = liveText(input.onPartial);
  let done: Extract<RuntimeEvent, { type: 'done' }> | null = null;
  let asked = false;
  let refused = false;
  let writing = '';
  let usage: Json = {};
  let turnId = '';
  /** What the chat used before this answer: Codex counts the whole session (D262). */
  let earlier: { input: number; output: number } | null = null;
  let say: (message: Json) => void = () => undefined;
  let hangUp: () => void = () => undefined;
  const exec = (message: Json) => {
    for (const event of parser.message(message)) {
      if (event.type === 'done') done = event;
      input.onEvent(event);
    }
  };
  const settings = {
    cwd: input.cwd,
    sandbox: 'read-only',
    approvalPolicy: 'never',
    ...(model && { model }),
  };

  const result = await runCli({
    label: 'Codex',
    command: input.command,
    args: ['app-server', ...opts.configArgs],
    cwd: input.cwd,
    env: opts.env,
    signal: input.signal,
    background: input.background ?? false,
    stdin: (stdin) => {
      say = (message) => void stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
      hangUp = () => void stdin.end();
      const clientInfo = { name: 'worklyn', title: 'Worklyn', version: '1' };
      say({ id: 1, method: 'initialize', params: { clientInfo } });
    },
    // It stays open for more questions; this run has only one.
    answered: () => done !== null || refused,
    onLine: (line) => {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (!isObj(msg) || done || refused) return;
      const params = isObj(msg.params) ? msg.params : {};
      if (msg.id !== undefined && msg.method === undefined) {
        if (isObj(msg.error)) {
          if (asked) exec({ type: 'turn.failed', error: msg.error });
          else refused = true;
          return hangUp();
        }
        if (msg.id === 1) {
          say({ method: 'initialized' });
          const threadId = input.resumeSessionId;
          say(
            threadId
              ? { id: 2, method: 'thread/resume', params: { threadId, ...settings } }
              : { id: 2, method: 'thread/start', params: settings },
          );
        } else if (msg.id === 2) {
          const thread = isObj(msg.result) && isObj(msg.result.thread) ? msg.result.thread : {};
          const threadId = str(thread.id);
          if (!threadId) {
            refused = true;
            return hangUp();
          }
          asked = true;
          exec({ type: 'thread.started', thread_id: threadId });
          say({
            id: 3,
            method: 'turn/start',
            params: {
              threadId,
              input: [{ type: 'text', text: input.prompt, text_elements: [] }],
              ...(input.thinking === 'deep' && { effort: 'high' }),
            },
          });
        } else if (msg.id === 3) {
          const turn = isObj(msg.result) && isObj(msg.result.turn) ? msg.result.turn : {};
          turnId = str(turn.id);
        }
        return;
      }
      // It asks for something, e.g. more rights: nobody is there, and an answer only reads.
      if (msg.id !== undefined) {
        const error = { code: -32601, message: 'Not available in Worklyn' };
        return say({ id: msg.id, error });
      }
      switch (msg.method) {
        case 'item/agentMessage/delta': {
          const id = str(params.itemId);
          live.set((id === writing ? live.text : '') + str(params.delta));
          writing = id;
          return;
        }
        case 'item/started':
        case 'item/completed':
          if (isObj(params.item))
            exec({
              type: msg.method === 'item/started' ? 'item.started' : 'item.completed',
              item: execItem(params.item),
            });
          return;
        case 'thread/tokenUsage/updated': {
          const { total, last } = isObj(params.tokenUsage) ? params.tokenUsage : ({} as Json);
          if (!isObj(total)) return;
          const now = { input: Number(total.inputTokens), output: Number(total.outputTokens) };
          // A resumed chat first repeats where it was, for its last turn.
          if (params.turnId !== turnId) {
            earlier = now;
            return;
          }
          const step = input.resumeSessionId && isObj(last) ? last : total;
          earlier ??= {
            input: now.input - Number(step.inputTokens),
            output: now.output - Number(step.outputTokens),
          };
          usage = {
            input_tokens: now.input - earlier.input,
            output_tokens: now.output - earlier.output,
          };
          return;
        }
        case 'error':
          return exec({
            type: 'error',
            message: isObj(params.error) ? str(params.error.message) : '',
          });
        case 'turn/completed': {
          const turn = isObj(params.turn) ? params.turn : {};
          exec(
            turn.status === 'completed'
              ? { type: 'turn.completed', usage }
              : { type: 'turn.failed', error: turn.error },
          );
          return hangUp();
        }
      }
    },
    onClose: (code, stderr) => {
      live.stop();
      const end = done as Extract<RuntimeEvent, { type: 'done' }> | null;
      if (end) {
        return {
          ok: end.ok,
          reason: end.ok ? null : clip(end.summary || 'Agent reported an error', 300),
        };
      }
      return { ok: false, reason: failureReason('Codex', code, parser.lastError || stderr) };
    },
  });
  return asked || input.signal.aborted ? result : null;
}
