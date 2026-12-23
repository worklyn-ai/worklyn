/**
 * Which models each coding AI has on this machine (D197), asked of the AI itself so a new one
 * shows up without a Worklyn update. Nothing here sends a prompt or starts a session. An AI that
 * can't say (an older version, or not signed in) reports nothing, and Worklyn's own short list
 * is offered instead.
 */
import { execFile, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { MAX_REPORTED_MODELS, MODEL_ID, modelLabel, type EngineId } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import { isObj, str, type Json } from './agent-process.js';
import { STRICT_ENV } from './copilot.js';
import { OPENCODE_NO_PROJECT } from './opencode.js';
import { killTree } from './process.js';

const MAX_BYTES = 4 * 1024 * 1024;

export interface ModelList {
  models: string[];
  /** The AI's own names for them, where Worklyn could not tell from the id. */
  modelNames: Record<string, string>;
}

/** What a command prints; null when it fails, is missing or takes too long. */
export function output(
  command: string[],
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const [cmd, ...prefix] = command;
  if (!cmd) return Promise.resolve(null);
  return new Promise<string | null>((resolve) => {
    execFile(
      cmd,
      [...prefix, ...args],
      { timeout: 15_000, windowsHide: true, maxBuffer: MAX_BYTES, env },
      (err, stdout) => resolve(err ? null : stdout),
    );
    // Windows refuses some launchers outright (EINVAL): that AI is missing, nothing more.
  }).catch(() => null);
}

/**
 * Talk to a command until `read` has its answer, then stop it. `read` gets everything printed so
 * far; undefined means "not yet". Null when it ends or takes too long without one.
 */
export function converse<T>(
  command: string[],
  args: string[],
  env: NodeJS.ProcessEnv,
  start: (stdin: NodeJS.WritableStream) => void,
  read: (all: Buffer, stdin: NodeJS.WritableStream) => T | undefined,
): Promise<T | null> {
  const [cmd, ...prefix] = command;
  if (!cmd) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    // Never in a project's folder: nothing of a repository is read.
    const child = spawn(cmd, [...prefix, ...args], {
      cwd: tmpdir(),
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let all = Buffer.alloc(0);
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.pid && child.exitCode === null) killTree(child.pid);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 10_000);
    child.on('error', () => finish(null));
    child.on('close', () => finish(null));
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      all = Buffer.concat([all, chunk]);
      try {
        const answer = read(all, child.stdin);
        if (answer !== undefined) finish(answer);
        else if (all.length > MAX_BYTES) finish(null);
      } catch {
        finish(null);
      }
    });
    start(child.stdin);
  }).catch(() => null);
}

export const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
export const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** A clean list: usable ids once each, with the names that say more than the id does. */
function modelList(found: { id: string; name?: string }[]): ModelList {
  const list: ModelList = { models: [], modelNames: {} };
  for (const m of found) {
    if (!MODEL_ID.test(m.id) || list.models.includes(m.id)) continue;
    if (list.models.length >= MAX_REPORTED_MODELS) break;
    list.models.push(m.id);
    const name = m.name?.trim().slice(0, 80);
    if (name) list.modelNames[m.id] = name;
  }
  return list;
}

/** Claude Code's answer to the SDK's "initialize", which comes before any prompt. */
async function claudeModels(command: string[]): Promise<ModelList> {
  const args =
    '-p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config --no-session-persistence';
  const found = await converse(
    command,
    [...args.split(' '), '--setting-sources', ''],
    agentEnv(process.env, { CLAUDE_CODE_ENTRYPOINT: 'worklyn' }),
    (stdin) =>
      stdin.end(
        `${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`,
      ),
    (all) => {
      for (const line of all.toString('utf8').split('\n').slice(0, -1)) {
        const message = parse(line);
        if (!isObj(message) || message.type !== 'control_response') continue;
        const outer = isObj(message.response) ? message.response : {};
        return objects(isObj(outer.response) ? outer.response.models : null);
      }
      return undefined;
    },
  );
  // "default" is Worklyn's own Default: no model given.
  return modelList(
    (found ?? [])
      .map((m) => ({ id: str(m.value), name: str(m.displayName) }))
      .filter((m) => m.id !== 'default'),
  );
}

/** Codex's own catalog for the account, without the models it hides from its picker. */
async function codexModels(command: string[]): Promise<ModelList> {
  const listed = parse(
    (await output(command, ['debug', 'models'], agentEnv(process.env, {}, 'codex'))) ?? '',
  );
  return modelList(
    objects(isObj(listed) ? listed.models : null)
      .filter((m) => m.visibility === 'list')
      .map((m) => {
        const id = str(m.slug);
        // "GPT-6.3 Astra" is written from the id, the same everywhere.
        return { id, ...(modelLabel('codex', id) === id && { name: str(m.display_name) }) };
      }),
  );
}

/** One JSON-RPC message, framed the way Copilot's SDK does. */
export const frame = (message: object): string => {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
};

/** The complete JSON-RPC messages in what was received so far. */
export function unframe(all: Buffer): Json[] {
  const out: Json[] = [];
  for (let at = 0; ;) {
    const head = all.indexOf('\r\n\r\n', at);
    if (head < 0) return out;
    const length = Number(
      /Content-Length: *(\d+)/i.exec(all.toString('latin1', at, head))?.[1] ?? NaN,
    );
    if (!Number.isInteger(length)) throw new Error('not a framed message');
    const end = head + 4 + length;
    if (end > all.length) return out;
    const message = parse(all.toString('utf8', head + 4, end));
    if (isObj(message)) out.push(message);
    at = end;
  }
}

/** Copilot's list for the signed-in plan, over the connection its SDK uses (models.list). */
async function copilotModels(command: string[]): Promise<ModelList> {
  let asked = false;
  const found = await converse(
    command,
    ['--headless', '--no-auto-update', '--stdio'],
    agentEnv(process.env, STRICT_ENV, 'copilot'),
    (stdin) => stdin.write(frame({ id: 1, method: 'connect', params: {} })),
    (all, stdin) => {
      // Its own requests to us carry a method; only the answers matter.
      const answers = unframe(all).filter((m) => m.method === undefined);
      // Older versions refuse "connect" and can be asked right away.
      if (!asked && answers.some((m) => m.id === 1)) {
        asked = true;
        stdin.write(frame({ id: 2, method: 'models.list', params: {} }));
      }
      const answer = answers.find((m) => m.id === 2);
      return answer && objects(isObj(answer.result) ? answer.result.models : null);
    },
  );
  return modelList(
    (found ?? [])
      .filter((m) => !(isObj(m.policy) && m.policy.state === 'disabled'))
      .map((m) => ({ id: str(m.id), name: str(m.name) })),
  );
}

/**
 * The models OpenCode can use here (D195), from its own providers and sign-ins. Asked of a
 * private server, with what a run gets, so no background one is left running and nothing of
 * the folder Worklyn started in is read.
 */
async function opencodeModels(command: string[]): Promise<ModelList> {
  const listed = await output(
    command,
    ['models', '--standalone'],
    agentEnv(process.env, OPENCODE_NO_PROJECT, 'opencode'),
  );
  const ids = (listed ?? '').split(/\r?\n/).map((l) => l.trim());
  return modelList(ids.filter((id) => id.includes('/')).map((id) => ({ id })));
}

/** The models this machine's Google account has in Antigravity (D196): "slug  Label" lines. */
async function antigravityModels(command: string[]): Promise<ModelList> {
  const listed = await output(command, ['models'], agentEnv(process.env, {}, 'antigravity'));
  const ids = (listed ?? '').split(/\r?\n/).map((l) => l.trim().split(/\s/)[0] ?? '');
  return modelList(ids.filter((id) => /^[a-z0-9.]+(-[a-z0-9.]+)+$/.test(id)).map((id) => ({ id })));
}

/** The models an AI has here; empty when it can't say. */
export function reportedModels(id: EngineId, command: string[]): Promise<ModelList> {
  switch (id) {
    case 'claude':
      return claudeModels(command);
    case 'codex':
      return codexModels(command);
    case 'opencode':
      return opencodeModels(command);
    case 'antigravity':
      return antigravityModels(command);
    case 'copilot':
      return copilotModels(command);
    // Gemini CLI has no way to list them; its "pro" and "flash" always mean the newest.
    case 'gemini':
      return Promise.resolve({ models: [], modelNames: {} });
  }
}
