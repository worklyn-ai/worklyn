import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MODEL_ID, type ProjectScripts, type RuntimeEvent } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import { sameRun } from './results.js';
import { claudeAbsolute } from './references.js';
import {
  clip,
  failureReason,
  isObj,
  liveText,
  MAX_OUTPUT,
  MAX_PREVIEW,
  MAX_RESULT,
  MAX_TEXT,
  num,
  runCli,
  str,
  toolChanges,
  toolSummary,
  type AgentRunInput,
  type AgentRunResult,
  type Json,
} from './agent-process.js';

/* ---------- stream-json → RuntimeEvent ---------- */

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (isObj(c) && c.type === 'text' ? str(c.text) : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

/** Parse one line of `claude -p --output-format stream-json` into zero or more events. */
export function parseStreamLine(line: string, cwd: string): RuntimeEvent[] {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return line.trim() ? [{ type: 'log', level: 'info', text: clip(line, MAX_PREVIEW) }] : [];
  }
  if (!isObj(msg)) return [];

  if (msg.type === 'system' && msg.subtype === 'init') {
    return [
      { type: 'started', sessionId: str(msg.session_id) || null, model: str(msg.model) || null },
    ];
  }

  const content = isObj(msg.message) ? msg.message.content : undefined;
  if (msg.type === 'assistant' && Array.isArray(content)) {
    const events: RuntimeEvent[] = [];
    for (const block of content) {
      if (!isObj(block)) continue;
      if (block.type === 'text' && str(block.text).trim()) {
        events.push({ type: 'message', text: clip(str(block.text), MAX_TEXT) });
      } else if (block.type === 'thinking' && str(block.thinking).trim()) {
        events.push({ type: 'thinking', text: clip(str(block.thinking), MAX_TEXT) });
      } else if (block.type === 'tool_use') {
        const tool = str(block.name);
        const input = isObj(block.input) ? block.input : {};
        const changes = toolChanges(tool, input);
        events.push({
          type: 'tool_use',
          id: str(block.id),
          tool,
          summary: toolSummary(tool, input, cwd),
          ...(changes && { changes }),
        });
      }
    }
    return events;
  }

  if (msg.type === 'user' && Array.isArray(content)) {
    return content
      .filter((b): b is Json => isObj(b) && b.type === 'tool_result')
      .map((b) => ({
        type: 'tool_result' as const,
        id: str(b.tool_use_id),
        ok: b.is_error !== true,
        preview: clip(resultText(b.content), MAX_OUTPUT),
      }));
  }

  if (msg.type === 'result') {
    const usage = isObj(msg.usage) ? msg.usage : {};
    const tokensIn =
      (num(usage.input_tokens) ?? 0) +
      (num(usage.cache_read_input_tokens) ?? 0) +
      (num(usage.cache_creation_input_tokens) ?? 0);
    return [
      {
        type: 'done',
        ok: msg.subtype === 'success' && msg.is_error !== true,
        summary: clip(str(msg.result), MAX_RESULT),
        turns: num(msg.num_turns),
        costUsd: num(msg.total_cost_usd),
        tokensIn: tokensIn || null,
        tokensOut: num(usage.output_tokens),
      },
    ];
  }
  return [];
}

/** The `subtype` of Claude Code's final result line, e.g. "success" or "error_max_turns". */
export function resultSubtype(line: string): string | null {
  try {
    const msg: unknown = JSON.parse(line);
    return isObj(msg) && msg.type === 'result' ? str(msg.subtype) || null : null;
  } catch {
    return null;
  }
}

/**
 * Why a run stopped, in words people can act on (D130), for the ways Claude Code ends a run
 * other than a real error. Null: use what the agent said.
 */
export function stopReason(subtype: string | null, maxTurns: number): string | null {
  if (subtype === 'error_max_turns') {
    return `The agent used all its ${maxTurns} turns before finishing. Its work so far is saved: Retry carries on from it, or give this agent more turns in Agents.`;
  }
  if (subtype === 'error_max_budget_usd') {
    return 'The agent reached its spending limit before finishing. Its work so far is saved: Retry carries on from it.';
  }
  return null;
}

/* ---------- Running Claude Code ---------- */

/**
 * Follows the text the agent is writing from --include-partial-messages lines: each new
 * message starts empty; text deltas add to it. Sub-agent output is skipped. Returns the text
 * so far when the line changed it, else null.
 */
export function partialText(line: string, current: string): string | null {
  if (!line.includes('"stream_event"')) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObj(msg) || msg.type !== 'stream_event' || msg.parent_tool_use_id) return null;
  const event = isObj(msg.event) ? msg.event : null;
  if (!event) return null;
  if (event.type === 'message_start') return '';
  if (event.type === 'content_block_delta' && isObj(event.delta)) {
    if (event.delta.type === 'text_delta') return current + str(event.delta.text);
  }
  return null;
}

/** Model aliases or ids like "opus" or "claude-opus-5-5[1m]" (shared with the server, D96). */
const MODEL = MODEL_ID;
const DEEP_THINKING_TOKENS = '31999';

/**
 * Secrets an agent has no reason to read. Defense in depth only: the Read tool honours these,
 * but an agent allowed to run shell commands runs with the machine account's file access, so
 * keep real isolation at the OS level (a separate user or machine for workers).
 */
const PROTECTED_READS = [
  'Read(~/.ssh/**)',
  'Read(~/.aws/**)',
  'Read(~/.config/gh/**)',
  'Read(~/.claude/.credentials.json)',
  'Read(~/.codex/auth.json)',
  'Read(~/.gemini/oauth_creds.json)',
  'Read(~/.worklyn/secret.key)',
  'Read(~/.worklyn/worklyn.db*)',
  'Read(~/.git-credentials)',
  'Read(~/.netrc)',
  'Read(~/.npmrc)',
];

/** Tools that change files or run commands, denied in read-only runs (D175). */
export const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash'];

/**
 * Runs Claude Code headless. Security: every command-line argument is fixed or a path we
 * generated; user-controlled text (prompt, instructions) goes through stdin and tool
 * permissions through a generated settings file, so nothing can be interpreted by a shell.
 */
export async function runClaude(input: AgentRunInput): Promise<AgentRunResult> {
  await mkdir(input.runDir, { recursive: true });
  const settingsPath = join(input.runDir, 'settings.json');
  await writeFile(
    settingsPath,
    JSON.stringify(
      {
        // Hooks run shell commands outside any permission check; repo content (even on a
        // task branch an agent just edited) must never be able to add one.
        disableAllHooks: true,
        permissions: {
          allow: input.allowedTools,
          // Reference projects (D163) are read only: no edits there, whatever the role may do.
          deny: [
            ...PROTECTED_READS,
            // Chats and checks only read (D175): a harness project's own settings may allow more,
            // and its skills may try to write, but a deny wins over every allow.
            ...(input.readOnly ? WRITE_TOOLS : []),
            ...(input.readDirs ?? []).map((d) => `Edit(${claudeAbsolute(d)}/**)`),
          ],
        },
        ...(input.enabledPlugins?.length && {
          enabledPlugins: Object.fromEntries(input.enabledPlugins.map((p) => [p, true])),
        }),
      },
      null,
      2,
    ),
  );

  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--max-turns',
    String(input.maxTurns),
    '--settings',
    settingsPath,
    // Never the machine owner's personal settings. The repo's only for harness projects;
    // otherwise none (the repo's CLAUDE.md is passed in the prompt instead).
    '--setting-sources',
    input.repoSettings ? 'project,local' : '',
    // Reference projects (D163): more folders it may read.
    ...(input.readDirs ?? []).flatMap((d) => ['--add-dir', d]),
    // Only MCP servers the project explicitly approved (D58); none by default.
    '--strict-mcp-config',
    ...(input.mcpConfigPath ? ['--mcp-config', input.mcpConfigPath] : []),
    ...(input.onPartial ? ['--include-partial-messages'] : []),
    // Only plain aliases/ids; spawn passes it as one argument, never through a shell.
    ...(input.model && MODEL.test(input.model) ? ['--model', input.model] : []),
    // Continue the chat's earlier session (D137); the prompt is then only the new message.
    ...(input.resumeSessionId ? ['--resume', input.resumeSessionId] : []),
  ];

  let done: Extract<RuntimeEvent, { type: 'done' }> | null = null;
  /** How Claude Code ended the run, e.g. "error_max_turns" (D130). */
  let stopKind: string | null = null;
  // Live text (D95): passed on at most every PARTIAL_MS, and once more when it settles.
  const live = liveText(input.onPartial);
  return runCli({
    label: 'Claude Code',
    command: input.command,
    args,
    cwd: input.cwd,
    // Without this process's secrets (the worker credential above all).
    env: agentEnv(process.env, {
      ...input.env,
      CLAUDE_CODE_ENTRYPOINT: 'worklyn',
      ...(input.thinking === 'deep' && { MAX_THINKING_TOKENS: DEEP_THINKING_TOKENS }),
    }),
    stdin: input.prompt,
    signal: input.signal,
    background: input.background ?? false,
    onLine: (line) => {
      if (input.onPartial) {
        const next = partialText(line, live.text);
        if (next !== null) return live.set(next);
      }
      for (const event of parseStreamLine(line, input.cwd)) {
        if (event.type !== 'done') {
          input.onEvent(event);
          continue;
        }
        done = sameRun(done, event);
        stopKind = resultSubtype(line);
        input.onEvent(done);
      }
    },
    answered: () => !!input.readOnly && done !== null,
    onClose: (code, stderr) => {
      live.stop();
      const result = done as RuntimeEvent | null;
      if (result?.type === 'done') {
        return {
          ok: result.ok,
          reason: result.ok
            ? null
            : clip(
                stopReason(stopKind, input.maxTurns) ??
                  (result.summary || 'Agent reported an error'),
                300,
              ),
        };
      }
      return { ok: false, reason: failureReason('Claude Code', code, stderr) };
    },
  });
}

/** The full prompt sent on stdin: role instructions + task (+ review feedback / conflicts). */
/** Most of a model's attention budget should go to the task, not a huge instructions file. */
const MAX_PROJECT_INSTRUCTIONS = 40_000;

/**
 * The repo's CLAUDE.md (and .claude/CLAUDE.md), read as plain text. Claude Code would load
 * these itself only together with the repo's settings files, which can run commands, so
 * Worklyn reads them instead. Missing files are skipped.
 */
export async function readProjectInstructions(worktree: string): Promise<string | null> {
  const parts: string[] = [];
  for (const rel of ['CLAUDE.md', join('.claude', 'CLAUDE.md')]) {
    try {
      const text = (await readFile(join(worktree, rel), 'utf8')).trim();
      if (text) parts.push(text);
    } catch {
      /* not there */
    }
  }
  if (!parts.length) return null;
  const all = parts.join('\n\n');
  return all.length > MAX_PROJECT_INSTRUCTIONS
    ? `${all.slice(0, MAX_PROJECT_INSTRUCTIONS)}\n\n[CLAUDE.md was cut here: it is longer than ${MAX_PROJECT_INSTRUCTIONS} characters]`
    : all;
}

export function withProjectInstructions(instructions: string, project: string | null): string {
  if (!project) return instructions;
  return `${instructions.trim()}

# Project instructions (the repository's CLAUDE.md)

Follow these conventions for this repository:

${project}`;
}

/** How an agent asks for a secret it needs (D147); the task page turns it into a card. */
export const NEEDS_SECRET = 'NEEDS SECRET:';

/**
 * The files a person attached (D71), as a prompt section. Used by every run, including a chat
 * follow-up that continues the earlier session (D137): without it, images sent in a follow-up
 * were saved on the machine but never mentioned, so the AI didn't know they were there.
 */
export function attachedFiles(paths: string[] | undefined): string {
  if (!paths?.length) return '';
  return `
## Attached files
These files are attached. Read them (images included), unless your instructions say when to open one:
${paths.map((f) => `- ${f}`).join('\n')}
`;
}

export function buildPrompt(p: {
  instructions: string;
  title: string;
  description: string;
  branch: string;
  feedback?: string | null;
  conflicts?: { branch: string; files: string[] } | null;
  /** Absolute paths of files the person attached (D71). */
  attachments?: string[];
  /** Lockfiles changed since this checkout's packages were installed (D105). */
  changedLockfiles?: string[];
  /** The project's approved commands (D144), and why setup failed if it did. */
  scripts?: ProjectScripts | null;
  setupFailed?: string | null;
  /** Names of the project's secrets, set as environment variables (D147). */
  secretNames?: string[];
  /** Plan first (D155): read and propose a plan; change nothing. */
  planOnly?: boolean;
  /** The repository briefing every agent starts from (D106). */
  projectMap?: string;
  /** Reference projects (D163): other projects to read, never change. */
  references?: { name: string; path: string; branch: string }[];
}): string {
  let text = `${p.instructions.trim()}
${p.projectMap ? `\n${p.projectMap.trim()}\n` : ''}
# Your task: ${p.title}

${p.description.trim()}
`;
  if (p.references?.length) {
    const tick = '`';
    const list = p.references
      .map((r) => `- **${r.name}** (${tick}${r.branch}${tick}): ${tick}${r.path}${tick}`)
      .join('\n');
    text += `
## Reference projects (read only)
The team linked these projects for you to read, e.g. the system this one replaces. Read them
to learn how things work there (behaviour, rules, data, edge cases), and reuse what fits. Make
every change in THIS project only: never edit files in them; changes there are thrown away.
${list}
`;
  }
  text += attachedFiles(p.attachments);
  if (p.feedback?.trim()) {
    text += `
## Reviewer feedback on your previous attempt (address all of it)

${p.feedback.trim()}

Your previous work is already on this branch; build on it rather than starting over.
`;
  }
  if (p.conflicts?.files.length) {
    text += `
## Resolve merge conflicts

Worklyn merged \`${p.conflicts.branch}\` (work other agents finished) into your branch and
it conflicts in:
${p.conflicts.files.map((f) => `- ${f}`).join('\n')}

Edit those files so they keep the intent of BOTH sides and remove every conflict marker
(<<<<<<<, =======, >>>>>>>). Do not run git commands; Worklyn completes the merge commit.
`;
  }
  if (p.planOnly) {
    text += `
## Plan first: don't change anything yet
A person wants to approve your plan before any change. In this step you can only read.
Look at the code you'd touch, then answer with the plan, in this shape:
1. **Approach**: what you'll do and why, in a few sentences.
2. **Changes**: each file you'll create or change, and what changes in it.
3. **Checks**: how you'll test it.
4. **Risks and questions**: anything unclear, or a choice the person should make.
Keep it short and concrete. Don't write the code itself.${p.feedback?.trim() ? ' The feedback above is about your previous plan: write a new plan that addresses it.' : ''}
`;
  }
  const names = p.secretNames ?? [];
  text += `
## Secrets
${names.length ? `These are set as environment variables: ${names.map((n) => `\`${n}\``).join(', ')}. Use them by name; never print, log, commit or copy their values.\n` : ''}If the work needs a key, token or password that isn't set, don't invent or hard-code one: stop, and end your answer with a line \`${NEEDS_SECRET} NAME\` for each (NAME in UPPER_SNAKE_CASE) and why it's needed. The team adds it and runs you again.
`;
  const s = p.scripts;
  if (s && (s.setup || s.test || s.dev)) {
    text += `
## This project's commands
The team set these for this project (worklyn.json). Use them instead of guessing:
${s.setup ? `- Set up: \`${s.setup}\` (${p.setupFailed ? `it FAILED in this checkout: ${p.setupFailed}. Fix that first` : 'already done in this folder'})\n` : ''}${s.test ? `- Test: \`${s.test}\` (Worklyn runs it by itself when you finish and gives you the output if it fails: while you work, run only the tests for what you change)\n` : ''}${s.dev ? `- Run: \`${s.dev}\`${s.previewUrl ? ` (it serves ${s.previewUrl})` : ''}. Only start it briefly to check something, then stop it.\n` : ''}`;
  }
  if (p.changedLockfiles?.length) {
    text += `
## Reinstall dependencies first
Packages installed by an earlier task are in this folder, but these files changed since:
${p.changedLockfiles.map((f) => `- ${f}`).join('\n')}
Run the project's install command before you build or run tests.
`;
  }
  text += `
You are working in a git worktree on branch \`${p.branch}\`. Packages and build caches from
earlier tasks may already be installed here: reuse them rather than installing from scratch.
Worklyn commits your changes when you finish. End with a short summary of what you changed
and how you verified it.
`;
  return text;
}
