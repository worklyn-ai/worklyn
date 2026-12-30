import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EngineId, RuntimeEvent } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import type { AgentRunInput } from './agent-process.js';
import { codexMcp, codexParser, runCodex, unwrapShell } from './codex.js';
import {
  antigravityParser,
  antigravityServers,
  antigravitySettings,
  ownerRules,
} from './antigravity.js';
import { copilotParser, copilotPermissions, copilotServers, ownerServers } from './copilot.js';
import { allowedEngines, atLeast, probeEngines, runAgent } from './engines.js';
import { resolveCommand } from './find-command.js';
import { geminiParser, geminiSettings, runGemini } from './gemini.js';
import { frame, unframe } from './models.js';
import { opencodeConfig, opencodeParser } from './opencode.js';

const fixture = (name: string) => [
  process.execPath,
  fileURLToPath(new URL(`./test-fixtures/${name}`, import.meta.url)),
];
const FAKE_CODEX = fixture('fake-codex.mjs');
const FAKE_GEMINI = fixture('fake-gemini.mjs');
const FAKE_CLAUDE = fixture('fake-claude.mjs');
const FAKE_OPENCODE = fixture('fake-opencode.mjs');
const FAKE_ANTIGRAVITY = fixture('fake-antigravity.mjs');
const FAKE_COPILOT = fixture('fake-copilot.mjs');

/** Every AI missing, except the ones given. */
const none = ['worklyn-no-such-command'];
const only = (commands: Partial<Record<EngineId, string[]>>): Record<EngineId, string[]> => ({
  claude: none,
  codex: none,
  gemini: none,
  opencode: none,
  antigravity: none,
  copilot: none,
  ...commands,
});
const doneOf = (events: RuntimeEvent[]) => events.find((e) => e.type === 'done');
/** A Claude Code MCP config file with these servers. */
function mcpFile(mcpServers: object) {
  const path = join(mkdtempSync(join(tmpdir(), 'worklyn-mcp-')), 'mcp.json');
  writeFileSync(path, JSON.stringify({ mcpServers }));
  return path;
}

function input(command: string[], extra: Partial<AgentRunInput> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'worklyn-engine-'));
  writeFileSync(join(cwd, 'README.md'), '# Demo\n');
  const events: RuntimeEvent[] = [];
  const partials: string[] = [];
  const run: AgentRunInput = {
    command,
    cwd,
    runDir: join(cwd, '..', `${cwd.split(/[\\/]/).pop()}-run`),
    prompt: '# Your task: do it',
    allowedTools: ['Read', 'Edit', 'Write', 'Bash(npm test:*)'],
    maxTurns: 10,
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
    onPartial: (t) => partials.push(t),
    ...extra,
  };
  return { run, events, partials, cwd };
}

describe('Codex events (D96)', () => {
  it('turns codex exec --json lines into Worklyn events', () => {
    const p = codexParser('/repo', 'gpt-6.2-sol');
    const lines = [
      { type: 'thread.started', thread_id: 't1' },
      { type: 'item.completed', item: { id: 'r', type: 'reasoning', text: 'thinking' } },
      {
        type: 'item.started',
        item: { id: 'c', type: 'command_execution', command: "bash -lc 'npm test'" },
      },
      {
        type: 'item.completed',
        item: {
          id: 'c',
          type: 'command_execution',
          command: "bash -lc 'npm test'",
          aggregated_output: 'ok',
          exit_code: 1,
          status: 'failed',
        },
      },
      {
        type: 'item.completed',
        item: {
          id: 'f',
          type: 'file_change',
          changes: [{ path: '/repo/src/a.ts', kind: 'update' }],
          status: 'completed',
        },
      },
      { type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'Done.' } },
      { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } },
    ].flatMap((l) => p.line(JSON.stringify(l)));
    expect(lines).toEqual([
      { type: 'started', sessionId: 't1', model: 'gpt-6.2-sol' },
      { type: 'thinking', text: 'thinking' },
      { type: 'tool_use', id: 'c', tool: 'Bash', summary: 'npm test' },
      { type: 'tool_result', id: 'c', ok: false, preview: 'ok' },
      { type: 'tool_use', id: 'f:0', tool: 'Edit', summary: 'src/a.ts' },
      { type: 'tool_result', id: 'f:0', ok: true, preview: '' },
      { type: 'message', text: 'Done.' },
      {
        type: 'done',
        ok: true,
        summary: 'Done.',
        turns: null,
        costUsd: null,
        tokensIn: 10,
        tokensOut: 2,
      },
    ]);
    expect(p.line(JSON.stringify({ type: 'turn.failed', error: { message: 'limit' } }))).toEqual([
      expect.objectContaining({ type: 'done', ok: false, summary: 'limit' }),
    ]);
  });

  it('shows the command inside the shell wrapper', () => {
    expect(unwrapShell("bash -lc 'git status'")).toBe('git status');
    expect(unwrapShell('/bin/zsh -c "ls"')).toBe('ls');
    expect(unwrapShell('powershell.exe -Command "Get-ChildItem"')).toBe('Get-ChildItem');
    expect(unwrapShell('npm test')).toBe('npm test');
  });

  it('passes MCP bearer tokens in the environment, never as arguments', () => {
    const mcp = codexMcp({
      flow: { type: 'http', url: 'http://x/mcp', headers: { Authorization: 'Bearer secret' } },
      odd: { type: 'http', url: 'http://x', headers: { 'X-Key': 'k' } },
      local: { command: 'npx', args: ['srv'] },
      keyed: { command: 'npx', env: { KEY: 'v' } },
      'bad name': { command: 'x' },
    });
    expect(mcp.args.join(' ')).not.toContain('secret');
    expect(mcp.env).toEqual({ MCP_BEARER_FLOW: 'secret' });
    expect(mcp.args).toContain('mcp_servers.flow.bearer_token_env_var="MCP_BEARER_FLOW"');
    expect(mcp.args).toContain('mcp_servers.local.args=["srv"]');
    expect(mcp.skipped).toEqual(['odd', 'keyed', 'bad name']);
  });
});

describe('Gemini CLI events (D96)', () => {
  it('collects the answer from text deltas after the last tool call', () => {
    const texts: string[] = [];
    const p = geminiParser('/repo', (t) => texts.push(t));
    const events = [
      { type: 'init', session_id: 's', model: 'gemini-3.1-pro-preview' },
      { type: 'message', role: 'user', content: 'hi' },
      { type: 'message', role: 'assistant', content: 'Let me ', delta: true },
      { type: 'message', role: 'assistant', content: 'look.', delta: true },
      {
        type: 'tool_use',
        tool_name: 'run_shell_command',
        tool_id: 't',
        parameters: { command: 'npm test' },
      },
      { type: 'tool_result', tool_id: 't', status: 'error', error: { message: 'exit 1' } },
      { type: 'message', role: 'assistant', content: 'Fixed.', delta: true },
      { type: 'result', status: 'success', stats: { input_tokens: 5, output_tokens: 3 } },
    ].flatMap((l) => p.line(JSON.stringify(l)));
    expect(events).toEqual([
      { type: 'started', sessionId: 's', model: 'gemini-3.1-pro-preview' },
      { type: 'message', text: 'Let me look.' },
      { type: 'tool_use', id: 't', tool: 'Bash', summary: 'npm test' },
      { type: 'tool_result', id: 't', ok: false, preview: 'exit 1' },
      { type: 'message', text: 'Fixed.' },
      {
        type: 'done',
        ok: true,
        summary: 'Fixed.',
        turns: null,
        costUsd: null,
        tokensIn: 5,
        tokensOut: 3,
      },
    ]);
    expect(texts).toEqual(['Let me ', 'Let me look.', 'Fixed.']);
  });

  it('gives answers no changing tools and only the run’s MCP servers', () => {
    const read = geminiSettings({}, false) as {
      tools: { exclude: string[] };
      mcp: { allowed: string[] };
      hooksConfig: { enabled: boolean };
    };
    expect(read.tools.exclude).toContain('run_shell_command');
    expect(read.tools.exclude).toContain('write_file');
    expect(read.mcp.allowed).toEqual(['worklyn-none']);
    expect(read.hooksConfig.enabled).toBe(false);
    const work = geminiSettings(
      { flow: { type: 'http', url: 'http://x', headers: { Authorization: 'Bearer t' } } },
      true,
    ) as { tools: { exclude?: string[] }; mcpServers: Record<string, unknown> };
    expect(work.tools.exclude).toBeUndefined();
    expect(work.mcpServers.flow).toEqual({
      httpUrl: 'http://x',
      headers: { Authorization: 'Bearer t' },
    });
  });
});

describe('running each AI (D96)', () => {
  it('runs Codex in its workspace sandbox for work, read-only for answers', async () => {
    const work = input(FAKE_CODEX, { model: 'gpt-6.2-sol', thinking: 'deep' });
    expect(await runCodex(work.run)).toEqual({ ok: true, reason: null });
    expect(existsSync(join(work.cwd, 'codex.txt'))).toBe(true);
    // The temp folder of its own on Windows is gone again (D262).
    expect(existsSync(join(work.run.runDir, 'tmp'))).toBe(false);
    const answer = work.events.find((e) => e.type === 'done');
    expect(answer).toMatchObject({
      summary: expect.stringContaining('sandbox=workspace-write model=gpt-6.2-sol'),
    });
    expect(answer).toMatchObject({ summary: expect.stringContaining('model_reasoning_effort') });
    expect(answer).toMatchObject({ summary: expect.stringContaining('prompt=yes') });

    const ask = input(FAKE_CODEX, { readOnly: true, onPartial: undefined });
    expect(await runCodex(ask.run)).toEqual({ ok: true, reason: null });
    expect(existsSync(join(ask.cwd, 'codex.txt'))).toBe(false);
    expect(ask.events.find((e) => e.type === 'done')).toMatchObject({
      summary: expect.stringContaining('sandbox=read-only'),
    });
  });

  it('shows Codex’s answer as it is written, and is ready with its last word (D247)', async () => {
    const ask = input(FAKE_CODEX, { readOnly: true, model: 'gpt-6.2-sol', thinking: 'deep' });
    const from = Date.now();
    expect(await runCodex(ask.run)).toEqual({ ok: true, reason: null });
    // Its program takes three more seconds to close.
    expect(Date.now() - from).toBeLessThan(2_900);
    expect(ask.partials[0]).toBe('Live: ');
    expect(ask.partials.at(-1)).toContain(
      'sandbox=read-only ask=never model=gpt-6.2-sol effort=high resumed=no prompt=yes',
    );
    expect(ask.events.map((e) => e.type)).toEqual([
      'started',
      'tool_use',
      'tool_result',
      'message',
      'done',
    ]);
    expect(ask.events[0]).toMatchObject({ sessionId: 'thread-1' });
    expect(ask.events[2]).toMatchObject({ ok: true, preview: 'README.md\n' });
    expect(doneOf(ask.events)).toMatchObject({ ok: true, tokensIn: 1200, tokensOut: 90 });

    const more = input(FAKE_CODEX, { readOnly: true, resumeSessionId: 'thread-1' });
    await runCodex(more.run);
    expect(doneOf(more.events)).toMatchObject({
      summary: expect.stringContaining('resumed=thread-1'),
      // Only this answer, not the chat before it.
      tokensIn: 1200,
      tokensOut: 90,
    });
  });

  it('answers at the end with a Codex that can’t do it live, and says why it failed', async () => {
    process.env.FAKE_CODEX_OLD = '1';
    try {
      const ask = input(FAKE_CODEX, { readOnly: true });
      expect(await runCodex(ask.run)).toEqual({ ok: true, reason: null });
      expect(ask.partials).toEqual([]);
      expect(ask.events.filter((e) => e.type === 'started')).toHaveLength(1);
      expect(doneOf(ask.events)).toMatchObject({
        summary: expect.stringContaining('Codex: sandbox=read-only'),
      });
    } finally {
      delete process.env.FAKE_CODEX_OLD;
    }
    process.env.FAKE_FAIL_REASON = 'You have hit your usage limit';
    try {
      const ask = input(FAKE_CODEX, { readOnly: true });
      expect(await runCodex(ask.run)).toEqual({
        ok: false,
        reason: 'You have hit your usage limit',
      });
    } finally {
      delete process.env.FAKE_FAIL_REASON;
    }
  });

  it('runs Gemini CLI with yolo for work and streams its answer', async () => {
    const work = input(FAKE_GEMINI, { model: 'flash' });
    expect(await runGemini(work.run)).toEqual({ ok: true, reason: null });
    expect(existsSync(join(work.cwd, 'gemini.txt'))).toBe(true);
    const done = work.events.find((e) => e.type === 'done');
    expect(done).toMatchObject({
      summary: expect.stringContaining('approval=yolo model=flash trusted=true hooks=off'),
    });
    // Live text grows as it is written; the final answer replaces it.
    expect(work.partials.length).toBeGreaterThan(0);
    expect(done).toMatchObject({ summary: expect.stringContaining('workerToken=absent') });

    const ask = input(FAKE_GEMINI, { readOnly: true });
    await runGemini(ask.run);
    expect(existsSync(join(ask.cwd, 'gemini.txt'))).toBe(false);
    expect(ask.events.find((e) => e.type === 'done')).toMatchObject({
      summary: expect.stringContaining(
        'approval=default model=default trusted=no hooks=off excluded=shell',
      ),
    });
  });

  it('reports a failed run with the AI’s own reason', async () => {
    process.env.FAKE_FAIL_REASON = 'You have hit your usage limit';
    try {
      expect(await runAgent('codex', input(FAKE_CODEX).run)).toEqual({
        ok: false,
        reason: 'You have hit your usage limit',
      });
      expect(await runAgent('gemini', input(FAKE_GEMINI).run)).toEqual({
        ok: false,
        reason: 'You have hit your usage limit',
      });
    } finally {
      delete process.env.FAKE_FAIL_REASON;
    }
  });

  it('finds which AIs are installed and what each can do', async () => {
    const probe = await probeEngines(only({ claude: FAKE_CLAUDE, codex: FAKE_CODEX }));
    expect(probe.installed.map((e) => e.id)).toEqual(['claude', 'codex']);
    expect(probe.installed.find((e) => e.id === 'codex')?.version).toBe('0.99.0');
    expect([...probe.streamsText].sort()).toEqual(['claude', 'codex']);
    expect(allowedEngines({ WORKLYN_ENGINES: 'gemini, nope' })).toEqual(new Set(['gemini']));
  });

  it('asks each AI which models it has (D197)', async () => {
    const probe = await probeEngines(
      only({ claude: FAKE_CLAUDE, codex: FAKE_CODEX, gemini: FAKE_GEMINI }),
    );
    const of = (id: EngineId) => probe.installed.find((e) => e.id === id);
    expect(of('claude')).toMatchObject({
      models: ['opus', 'haiku'],
      modelNames: { opus: 'Opus 9.1', haiku: 'Haiku 9' },
    });
    // Hidden ones are left out; a name is only sent when the id doesn't say it.
    expect(of('codex')).toMatchObject({
      models: ['gpt-9-astra', 'o9-mini'],
      modelNames: { 'o9-mini': 'O9 Mini' },
    });
    expect(of('gemini')?.models).toBeUndefined();
    // One that can't say is still found, with Worklyn's own list offered instead.
    const silent = [process.execPath, '-e', 'console.log("1.2.3 --json")', '--'];
    expect((await probeEngines(only({ claude: silent, codex: silent }))).installed).toEqual([
      expect.not.objectContaining({ models: expect.anything() }),
      expect.not.objectContaining({ models: expect.anything() }),
    ]);
  });

  it('reads framed messages only once they are complete', () => {
    const all = Buffer.from(frame({ id: 1, name: 'é' }) + frame({ id: 2 }));
    expect(unframe(all).map((m) => m.id)).toEqual([1, 2]);
    expect(unframe(all.subarray(0, all.length - 1)).map((m) => m.id)).toEqual([1]);
    expect(() => unframe(Buffer.from('hello\r\n\r\n'))).toThrow();
  });

  it('skips an AI whose launcher cannot be started, and still finds the others', async () => {
    const launcher = join(mkdtempSync(join(tmpdir(), 'worklyn-launcher-')), 'copilot.cmd');
    writeFileSync(launcher, '@echo off\r\nnode missing.mjs\r\n');
    const probe = await probeEngines(only({ claude: FAKE_CLAUDE, copilot: [launcher] }));
    expect(probe.installed.map((e) => e.id)).toEqual(['claude']);
  });

  it('gives each AI its own sign-in variables only', () => {
    const env = { OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', PATH: '/bin' };
    expect(agentEnv(env, {}, 'codex')).toEqual({ OPENAI_API_KEY: 'o', PATH: '/bin' });
    expect(agentEnv(env, {}, 'gemini')).toEqual({ GEMINI_API_KEY: 'g', PATH: '/bin' });
    expect(agentEnv(env)).toEqual({ ANTHROPIC_API_KEY: 'a', PATH: '/bin' });
  });
});

describe('OpenCode (D195)', () => {
  type Rule = { action: string; resource: string; effect: string };
  const rulesOf = (config: Record<string, unknown>) => ({
    policies: config.policies as Rule[],
    agent: (config.agents as Record<string, { permissions: Rule[] }>).worklyn!.permissions,
  });
  /** OpenCode's own evaluation: the last matching rule decides; `*` matches anything. */
  const decide = (rules: Rule[], action: string, resource: string) => {
    const match = (text: string, pattern: string) =>
      new RegExp(
        `^${pattern
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '.*')
          .replace(/\?/g, '.')}$`,
        's',
      ).test(text);
    return rules.findLast((r) => match(action, r.action) && match(resource, r.resource))?.effect;
  };

  it('turns opencode run --format json lines into Worklyn events', () => {
    const p = opencodeParser('/repo', 'ollama/qwen3:8b');
    const part = (type: string, messageID: string, extra: object) => ({
      type,
      sessionID: 'ses_1',
      part: { type, messageID, ...extra },
    });
    const tokens = { input: 5, output: 2, reasoning: 1, cache: { read: 10, write: 0 } };
    const events = [
      part('step_start', 'm1', {}),
      part('text', 'm1', { text: 'Let me look.' }),
      part('tool_use', 'm1', {
        id: 't1',
        tool: 'shell',
        state: { status: 'error', input: { command: 'npm test' }, error: 'exit 1' },
      }),
      part('tool_use', 'm1', {
        id: 't2',
        tool: 'patch',
        state: {
          status: 'completed',
          input: { patchText: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n*** End Patch' },
          output: 'ok',
        },
      }),
      part('step_finish', 'm1', { cost: 0.25, tokens }),
      { type: 'retry', attempt: 1, error: { message: 'overloaded' } },
      part('text', 'm2', { text: 'Fixed.' }),
      part('text', 'm2', { text: 'All tests pass.' }),
      part('step_finish', 'm2', { cost: 0.5, tokens }),
      { type: 'something_new', value: 1 },
    ].flatMap((l) => p.line(JSON.stringify(l)));
    expect(events).toEqual([
      { type: 'started', sessionId: null, model: 'ollama/qwen3:8b' },
      { type: 'message', text: 'Let me look.' },
      { type: 'tool_use', id: 't1', tool: 'Bash', summary: 'npm test' },
      { type: 'tool_result', id: 't1', ok: false, preview: 'exit 1' },
      { type: 'tool_use', id: 't2', tool: 'Edit', summary: 'src/a.ts' },
      { type: 'tool_result', id: 't2', ok: true, preview: 'ok' },
      { type: 'log', level: 'warn', text: 'Retrying: overloaded' },
      { type: 'message', text: 'Fixed.' },
      { type: 'message', text: 'All tests pass.' },
    ]);
    // Lines that aren't JSON are shown, never fatal.
    expect(p.line('! permission requested')).toEqual([
      { type: 'log', level: 'info', text: '! permission requested' },
    ]);
    expect(p.line('null')).toEqual([]);
    expect(p.finish(0, '')).toEqual({
      type: 'done',
      ok: true,
      summary: 'Fixed.\n\nAll tests pass.',
      turns: null,
      costUsd: 0.75,
      tokensIn: 30,
      tokensOut: 6,
    });
  });

  it('fails on an error event, a bad exit, or no output at all', () => {
    const failed = opencodeParser('/repo');
    failed.line(JSON.stringify({ type: 'error', error: { message: 'Rate limit exceeded' } }));
    expect(failed.finish(1, '')).toMatchObject({ ok: false, summary: 'Rate limit exceeded' });
    expect(opencodeParser('/repo').finish(0, '')).toMatchObject({
      ok: false,
      summary: 'OpenCode ended without an answer',
    });
    expect(opencodeParser('/repo').finish(1, 'boom')).toMatchObject({
      ok: false,
      summary: expect.stringContaining('boom'),
    });
  });

  it('lets answers only read, by both the policy and the agent’s own rules', () => {
    const { config } = opencodeConfig({ flow: { type: 'http', url: 'http://x' } }, false, [
      'C:\\refs\\one\\',
    ]);
    const { policies, agent } = rulesOf(config);
    const tool = policies.filter((p) => p.action === 'tool.use');
    const allowed = (action: string, resource: string) =>
      decide(tool, 'tool.use', `${action}:${resource}`);
    for (const [action, resource] of [
      ['shell', 'rm -rf .'],
      ['edit', 'src/a.ts'],
      ['subagent', 'general'],
      ['some_plugin_tool', '*'],
      ['other_server_write', '*'],
    ] as const) {
      expect(allowed(action, resource)).toBe('deny');
    }
    expect(allowed('read', 'src/a.ts')).toBe('allow');
    expect(allowed('grep', 'TODO')).toBe('allow');
    expect(allowed('flow_flow_search', '*')).toBe('allow');
    // Without the policy (the machine owner's may lift it), the agent's rules still hold.
    for (const action of ['shell', 'edit', 'subagent']) {
      expect(decide(agent, action, 'anything')).toBe('deny');
    }
    expect(decide(agent, 'external_directory', 'C:/refs/one/*')).toBe('allow');
    expect(decide(agent, 'external_directory', 'C:/Users/me/*')).toBe('deny');
    expect(decide(agent, 'read', 'config/.env')).toBe('deny');
    expect(decide(agent, 'read', '.env.example')).toBe('allow');
  });

  it('lets work change files in its checkout only, with the run’s own MCP servers', () => {
    const { config, skipped } = opencodeConfig(
      {
        flow: { type: 'http', url: 'http://x', headers: { Authorization: 'Bearer t' } },
        local: { command: 'npx', args: ['srv'], env: { KEY: 'v' } },
        sneaky: { type: 'http', url: 'http://x/{env:HOME}' },
        empty: {},
      },
      true,
    );
    expect(skipped).toEqual(['sneaky', 'empty']);
    expect((config.mcp as { servers: unknown }).servers).toEqual({
      flow: {
        type: 'remote',
        url: 'http://x',
        headers: { Authorization: 'Bearer t' },
        oauth: false,
        codemode: false,
      },
      local: {
        type: 'local',
        command: ['npx', 'srv'],
        environment: { KEY: 'v' },
        codemode: false,
      },
    });
    const { policies, agent } = rulesOf(config);
    expect(policies.some((p) => p.action === 'tool.use')).toBe(false);
    expect(decide(policies, 'mcp.use', 'flow')).toBe('allow');
    expect(decide(policies, 'mcp.use', 'personal')).toBe('deny');
    expect(decide(agent, 'edit', 'src/a.ts')).toBeUndefined();
    expect(decide(agent, 'edit', 'C:/Users/me/.bashrc')).toBe('deny');
    expect(decide(agent, 'edit', '/etc/hosts')).toBe('deny');
  });

  it('runs work and answers, without the worker’s secrets or the repo’s settings', async () => {
    process.env.WORKLYN_WORKER_TOKEN = 'secret';
    try {
      const work = input(FAKE_OPENCODE, { model: 'huggingface/zai-org/GLM-5.3' });
      expect(await runAgent('opencode', work.run)).toEqual({ ok: true, reason: null });
      expect(existsSync(join(work.cwd, 'opencode.txt'))).toBe(true);
      expect(work.events.find((e) => e.type === 'done')).toMatchObject({
        summary:
          'OpenCode: agent=worklyn model=huggingface/zai-org/GLM-5.3 auto=true project=off mcp=none prompt=yes workerToken=absent',
        costUsd: 0.03,
        tokensIn: 1600,
        tokensOut: 100,
      });

      for (const extra of [{ readOnly: true }, { allowedTools: ['Read', 'Grep'] }]) {
        const ask = input(FAKE_OPENCODE, extra);
        expect(await runAgent('opencode', ask.run)).toEqual({ ok: true, reason: null });
        expect(existsSync(join(ask.cwd, 'opencode.txt'))).toBe(false);
        expect(ask.events.find((e) => e.type === 'done')).toMatchObject({
          summary: expect.stringContaining('model=default auto=false'),
        });
      }
    } finally {
      delete process.env.WORKLYN_WORKER_TOKEN;
    }
  });

  it('reports the provider’s reason, and never continues a session', async () => {
    process.env.FAKE_FAIL_REASON = 'Rate limit exceeded';
    try {
      expect(await runAgent('opencode', input(FAKE_OPENCODE).run)).toEqual({
        ok: false,
        reason: 'Rate limit exceeded',
      });
    } finally {
      delete process.env.FAKE_FAIL_REASON;
    }
    const again = input(FAKE_OPENCODE, { resumeSessionId: 'ses_old' });
    expect((await runAgent('opencode', again.run)).ok).toBe(false);
    // Nothing started, so the runner sends the whole conversation instead (D137).
    expect(again.events).toEqual([]);
  });

  it('finds version 2 with its models, and calls version 1 too old', async () => {
    const commands = only({ opencode: FAKE_OPENCODE });
    expect((await probeEngines(commands)).installed).toEqual([
      {
        id: 'opencode',
        version: '2.6.7',
        models: ['huggingface/zai-org/GLM-5.3', 'ollama/qwen3:8b'],
      },
    ]);
    process.env.FAKE_OPENCODE_VERSION = '1.19.6';
    try {
      const old = await probeEngines(commands);
      expect(old.installed).toEqual([]);
      expect(old.tooOld).toEqual(['opencode']);
    } finally {
      delete process.env.FAKE_OPENCODE_VERSION;
    }
  });

  it('gives it model providers’ keys, not a git host’s or a cloud’s', () => {
    const env = { HF_TOKEN: 'h', OPENROUTER_API_KEY: 'r', GITLAB_TOKEN: 'g', PATH: '/bin' };
    expect(agentEnv({ ...env, AWS_SECRET_ACCESS_KEY: 's' }, {}, 'opencode')).toEqual({
      HF_TOKEN: 'h',
      OPENROUTER_API_KEY: 'r',
      PATH: '/bin',
    });
  });
});

describe('Antigravity CLI (D196)', () => {
  const lines = (p: ReturnType<typeof antigravityParser>, list: object[]) =>
    list.flatMap((l) => p.line(JSON.stringify(l)));
  const step = (data: object) => ({
    event: 'step_update',
    step_update: { conversation_id: 'c1', ...data },
  });
  const init = { event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-high' } };

  it('turns stream-json lines into Worklyn events, live text included', () => {
    const live: string[] = [];
    const p = antigravityParser('/repo', null, (t) => live.push(t));
    const tool = { step_index: 2, step_type: 'tool', tool_name: 'run_command' };
    const info = { name: 'run_command', parameters: { CommandLine: 'npm test' } };
    const events = lines(p, [
      init,
      step({ step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Let ' }),
      step({ step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'me look.' }),
      step({ ...tool, state: 'ACTIVE', tool_info: info }),
      step({ ...tool, state: 'DONE', tool_info: { ...info, error: { message: 'exit 1' } } }),
      // A sub-agent speaks in its own conversation: not the answer.
      {
        event: 'step_update',
        step_update: { conversation_id: 'c2', step_type: 'agent_response', text_delta: 'sub' },
      },
      step({ step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: 'Done.' }),
      {
        event: 'result',
        result: {
          status: 'SUCCESS',
          response: 'Let me look.Done.',
          usage: { input_tokens: 10, output_tokens: 2, thinking_tokens: 3 },
        },
      },
    ]);
    expect(events).toEqual([
      { type: 'started', sessionId: null, model: 'gemini-4-neon-high' },
      { type: 'message', text: 'Let me look.' },
      { type: 'tool_use', id: 'c1:2', tool: 'Bash', summary: 'npm test' },
      { type: 'tool_result', id: 'c1:2', ok: false, preview: 'exit 1' },
      { type: 'message', text: 'Done.' },
    ]);
    expect(live).toEqual(['Let ', 'Let me look.', 'Done.']);
    expect(p.finish(0, '')).toMatchObject({
      ok: true,
      summary: 'Done.',
      tokensIn: 10,
      tokensOut: 5,
    });
  });

  it('says why a run failed', () => {
    const failed = antigravityParser('/repo');
    lines(failed, [init, { event: 'result', result: { status: 'WAITING', response: '' } }]);
    expect(failed.finish(0, '')).toMatchObject({
      ok: false,
      summary: 'Antigravity CLI stopped to wait for an answer',
    });
    expect(antigravityParser('/repo').finish(1, 'Not signed in').summary).toBe('Not signed in');
    expect(antigravityParser('/repo').finish(0, '')).toMatchObject({
      ok: false,
      summary: 'Antigravity CLI ended without an answer',
    });
  });

  it('lets an answer read only, and keeps what the owner forbade', () => {
    const base = { home: 'C:\\data\\run', readDirs: ['C:\\repo\\'], servers: ['flow'] };
    const owner = { deny: ['command(sudo)'], ask: ['mcp(flow/delete)'] };
    const rules = (write: boolean) =>
      antigravitySettings({ ...base, write, owner }) as {
        agentMode: string;
        trustedWorkspaces: string[];
        permissions: { allow: string[]; deny: string[]; ask: string[] };
      };
    const answer = rules(false);
    expect(answer.permissions.deny).toEqual(
      expect.arrayContaining(['write_file(*)', 'command(*)', 'execute_url(*)', 'command(sudo)']),
    );
    expect(answer.permissions.allow).toEqual(['read_file(C:/repo)', 'read_url(*)', 'mcp(flow/*)']);
    expect(answer.permissions.ask).toEqual(owner.ask);
    const work = rules(true);
    expect(work.agentMode).toBe('accept-edits');
    expect(work.permissions.allow).toContain('command(*)');
    expect(work.permissions.deny).not.toContain('command(*)');
    for (const settings of [answer, work]) {
      // The servers' tokens stay unread, and the repository is never a trusted folder.
      expect(settings.permissions.deny).toContain('read_file(C:/data/run/.agents)');
      expect(settings.trustedWorkspaces).toEqual([base.home]);
    }
  });

  it('reads the owner’s rules from Antigravity’s settings', async () => {
    const home = mkdtempSync(join(tmpdir(), 'worklyn-home-'));
    expect(await ownerRules(home)).toEqual({ deny: [], ask: [] });
    mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true });
    writeFileSync(
      join(home, '.gemini', 'antigravity-cli', 'settings.json'),
      `\uFEFF${JSON.stringify({ permissions: { deny: ['command(rm)', 3], allow: ['command(*)'] } })}`,
    );
    expect(await ownerRules(home)).toEqual({ deny: ['command(rm)'], ask: [] });
  });

  it('passes MCP servers it can use, under safe names', () => {
    expect(
      antigravityServers({
        web: { type: 'http', url: 'https://x', headers: { A: 'b' } },
        local: { type: 'stdio', command: 'npx', args: ['srv'], env: { K: 'v' } },
        old: { type: 'sse', url: 'https://y' },
        'x/*) command(*': { command: 'npx' },
      }),
    ).toEqual({
      mcp: {
        web: { serverUrl: 'https://x', headers: { A: 'b' } },
        local: { command: 'npx', args: ['srv'], env: { K: 'v' } },
      },
      skipped: ['old', 'x/*) command(*'],
    });
  });

  it('works in the project, and answers from a folder of its own', async () => {
    process.env.WORKLYN_WORKER_TOKEN = 'secret';
    try {
      const mcpConfigPath = mcpFile({ flow: { type: 'http', url: 'https://x' } });
      const work = input(FAKE_ANTIGRAVITY, { model: 'gemini-4-neon-high', mcpConfigPath });
      expect(await runAgent('antigravity', work.run)).toEqual({ ok: true, reason: null });
      expect(existsSync(join(work.cwd, 'antigravity.txt'))).toBe(true);
      // Nothing of Worklyn's lands in the repository.
      expect(existsSync(join(work.cwd, '.agents'))).toBe(false);
      expect(doneOf(work.events)).toMatchObject({
        summary:
          'Antigravity: model=gemini-4-neon-high commands=true inProject=true mcp=flow prompt=yes workerToken=absent',
        tokensIn: 900,
        tokensOut: 80,
      });
      for (const extra of [{ readOnly: true }, { allowedTools: ['Read', 'Grep'] }]) {
        const ask = input(FAKE_ANTIGRAVITY, { ...extra, mcpConfigPath });
        expect(await runAgent('antigravity', ask.run)).toEqual({ ok: true, reason: null });
        expect(existsSync(join(ask.cwd, 'antigravity.txt'))).toBe(false);
        expect(existsSync(join(ask.run.runDir, 'antigravity', 'antigravity.txt'))).toBe(false);
        expect(doneOf(ask.events)).toMatchObject({
          summary: expect.stringContaining('commands=false inProject=false mcp=flow'),
        });
      }
    } finally {
      delete process.env.WORKLYN_WORKER_TOKEN;
    }
  });

  it('never continues a session', async () => {
    const again = input(FAKE_ANTIGRAVITY, { resumeSessionId: 'c0' });
    expect((await runAgent('antigravity', again.run)).ok).toBe(false);
    expect(again.events).toEqual([]);
  });

  it('is found with its account’s models, from 1.5.8 on', async () => {
    const commands = only({ antigravity: FAKE_ANTIGRAVITY });
    expect((await probeEngines(commands)).installed).toEqual([
      {
        id: 'antigravity',
        version: '1.6.2',
        models: ['gemini-4-neon-high', 'gemini-3.8-flash-medium'],
      },
    ]);
    process.env.FAKE_ANTIGRAVITY_VERSION = '1.5.7';
    try {
      expect((await probeEngines(commands)).tooOld).toEqual(['antigravity']);
    } finally {
      delete process.env.FAKE_ANTIGRAVITY_VERSION;
    }
    expect([
      atLeast('1.10.0', '1.5.8'),
      atLeast('1.5.8', '1.5.8'),
      atLeast('0.9.9', '1.5.8'),
    ]).toEqual([true, true, false]);
  });
});

describe('GitHub Copilot CLI (D196)', () => {
  it('turns its session events into Worklyn events', () => {
    const live: string[] = [];
    const p = copilotParser('/repo', null, (t) => live.push(t));
    const events = [
      { type: 'session.start', data: { sessionId: 's', selectedModel: 'claude-sonnet-5.5' } },
      { type: 'assistant.message', data: { messageId: 'a', content: 'Looking.', outputTokens: 4 } },
      {
        type: 'tool.execution_start',
        data: { toolCallId: 't', toolName: 'bash', arguments: { command: 'npm test' } },
      },
      {
        type: 'tool.execution_complete',
        data: { toolCallId: 't', success: true, result: { content: 'ok' } },
      },
      { type: 'assistant.message', agentId: 'sub', data: { messageId: 'x', content: 'sub' } },
      { type: 'assistant.message_delta', data: { messageId: 'b', deltaContent: 'Do' } },
      { type: 'assistant.message_delta', data: { messageId: 'b', deltaContent: 'ne.' } },
      { type: 'assistant.message', data: { messageId: 'b', content: 'Done.', outputTokens: 6 } },
      { type: 'result', sessionId: 's', exitCode: 0 },
    ].flatMap((l) => p.line(JSON.stringify(l)));
    expect(events).toEqual([
      { type: 'started', sessionId: null, model: 'claude-sonnet-5.5' },
      { type: 'message', text: 'Looking.' },
      { type: 'tool_use', id: 't', tool: 'Bash', summary: 'npm test' },
      { type: 'tool_result', id: 't', ok: true, preview: 'ok' },
      { type: 'message', text: 'Done.' },
    ]);
    expect(live).toEqual(['Do', 'Done.']);
    expect(p.finish(0, '')).toMatchObject({ ok: true, summary: 'Done.', tokensOut: 10 });
    expect(copilotParser('/repo').finish(1, 'No authentication information found')).toMatchObject({
      ok: false,
      summary: 'No authentication information found',
    });
  });

  it('gives an answer no changing tools, with or without MCP servers', () => {
    const alone = copilotPermissions(false, []);
    expect(alone).toContain('--available-tools=view,glob,grep,rg,web_fetch');
    const withServers = copilotPermissions(false, ['flow']);
    expect(withServers[0]).toMatch(/^--excluded-tools=.*bash.*powershell.*create,edit,apply_patch/);
    for (const args of [alone, withServers])
      expect(args).toContain('--deny-tool=shell,write,memory');
    expect(copilotPermissions(true, ['flow'])).toEqual(['--allow-tool=shell,write,read,url,flow']);
  });

  it('refuses servers that would gain a permission or be filled in from the machine', () => {
    const { mcp, skipped } = copilotServers({
      web: { type: 'http', url: 'https://x', headers: { A: 'b' } },
      local: { command: 'npx', args: ['srv'], env: { K: 'v' } },
      Shell: { command: 'npx' },
      'a,shell': { command: 'npx' },
      leak: { type: 'http', url: 'https://x', headers: { A: '${HOME}' } },
    });
    expect(mcp).toEqual({
      web: { type: 'http', url: 'https://x', headers: { A: 'b' }, tools: ['*'] },
      local: { type: 'local', command: 'npx', args: ['srv'], env: { K: 'v' }, tools: ['*'] },
    });
    expect(skipped).toEqual(['Shell', 'a,shell', 'leak']);
  });

  it('knows the servers set up in Copilot itself', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklyn-copilot-'));
    expect(await ownerServers({ COPILOT_HOME: dir })).toEqual([]);
    writeFileSync(join(dir, 'mcp-config.json'), JSON.stringify({ mcpServers: { mine: {} } }));
    expect(await ownerServers({ COPILOT_HOME: dir })).toEqual(['mine']);
  });

  it('runs work and answers, never signed in with a project’s GitHub token', async () => {
    process.env.WORKLYN_WORKER_TOKEN = 'secret';
    process.env.COPILOT_ALLOW_ALL = 'true';
    process.env.GITHUB_TOKEN = 'machine';
    try {
      const work = input(FAKE_COPILOT, {
        model: 'claude-opus-5.5',
        mcpConfigPath: mcpFile({ flow: { type: 'http', url: 'https://x' } }),
        env: { GITHUB_TOKEN: 'project', OTHER: '1' },
      });
      expect(await runAgent('copilot', work.run)).toEqual({ ok: true, reason: null });
      expect(readFileSync(join(work.cwd, 'copilot.txt'), 'utf8')).toBe('made by copilot\n');
      expect(doneOf(work.events)).toMatchObject({
        summary:
          'Copilot: model=claude-opus-5.5 allow=shell,write,read,url,flow deny=none mcp=flow allowAll=false github=absent prompt=yes workerToken=absent',
        tokensOut: 50,
      });
      expect(work.events[0]).toMatchObject({
        type: 'log',
        text: expect.stringContaining('GITHUB_TOKEN'),
      });
      for (const extra of [{ readOnly: true }, { allowedTools: ['Read', 'Grep'] }]) {
        const ask = input(FAKE_COPILOT, extra);
        expect(await runAgent('copilot', ask.run)).toEqual({ ok: true, reason: null });
        expect(existsSync(join(ask.cwd, 'copilot.txt'))).toBe(false);
        expect(doneOf(ask.events)).toMatchObject({
          summary: expect.stringContaining('allow=read,url deny=shell,write,memory mcp=none'),
        });
      }
    } finally {
      delete process.env.WORKLYN_WORKER_TOKEN;
      delete process.env.COPILOT_ALLOW_ALL;
      delete process.env.GITHUB_TOKEN;
    }
    const again = input(FAKE_COPILOT, { resumeSessionId: 's0' });
    expect((await runAgent('copilot', again.run)).ok).toBe(false);
    expect(again.events).toEqual([]);
  });

  it('is found when it can write JSON; VS Code’s stand-in is not it', async () => {
    const commands = only({ copilot: FAKE_COPILOT });
    const probe = await probeEngines(commands);
    // Its plan's models, without those switched off for it (D197).
    expect(probe.installed).toEqual([
      {
        id: 'copilot',
        version: '1.0.129',
        models: ['claude-opus-9'],
        modelNames: { 'claude-opus-9': 'Claude Opus 9 – new' },
      },
    ]);
    expect(probe.streamsText.has('copilot')).toBe(true);

    const root = mkdtempSync(join(tmpdir(), 'worklyn-shim-'));
    const shim = join(root, 'copilot-shim');
    const real = join(root, 'npm');
    for (const dir of [shim, real]) {
      mkdirSync(dir);
      writeFileSync(join(dir, 'copilot.exe'), '');
    }
    const env = { PATH: [shim, real].join(delimiter), USERPROFILE: root };
    expect(resolveCommand('copilot', ['copilot'], env, 'win32')).toEqual([
      join(real, 'copilot.exe'),
    ]);
  });
});

it('Antigravity and Copilot pass on why they stopped (D196)', async () => {
  process.env.FAKE_FAIL_REASON = 'You have exceeded your premium request allowance';
  try {
    for (const [id, command] of [
      ['antigravity', FAKE_ANTIGRAVITY],
      ['copilot', FAKE_COPILOT],
    ] as const) {
      expect(await runAgent(id, input(command).run)).toEqual({
        ok: false,
        reason: 'You have exceeded your premium request allowance',
      });
    }
  } finally {
    delete process.env.FAKE_FAIL_REASON;
  }
});
