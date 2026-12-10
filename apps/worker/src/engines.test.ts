import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RuntimeEvent } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import type { AgentRunInput } from './agent-process.js';
import { codexMcp, codexParser, runCodex, unwrapShell } from './codex.js';
import { allowedEngines, probeEngines, runAgent } from './engines.js';
import { geminiParser, geminiSettings, runGemini } from './gemini.js';

const fixture = (name: string) => [
  process.execPath,
  fileURLToPath(new URL(`./test-fixtures/${name}`, import.meta.url)),
];
const FAKE_CODEX = fixture('fake-codex.mjs');
const FAKE_GEMINI = fixture('fake-gemini.mjs');
const FAKE_CLAUDE = fixture('fake-claude.mjs');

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
    const answer = work.events.find((e) => e.type === 'done');
    expect(answer).toMatchObject({
      summary: expect.stringContaining('sandbox=workspace-write model=gpt-6.2-sol'),
    });
    expect(answer).toMatchObject({ summary: expect.stringContaining('model_reasoning_effort') });
    expect(answer).toMatchObject({ summary: expect.stringContaining('prompt=yes') });

    const ask = input(FAKE_CODEX, { readOnly: true });
    expect(await runCodex(ask.run)).toEqual({ ok: true, reason: null });
    expect(existsSync(join(ask.cwd, 'codex.txt'))).toBe(false);
    expect(ask.events.find((e) => e.type === 'done')).toMatchObject({
      summary: expect.stringContaining('sandbox=read-only'),
    });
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
    const probe = await probeEngines({
      claude: FAKE_CLAUDE,
      codex: FAKE_CODEX,
      gemini: ['worklyn-no-such-command'],
    });
    expect(probe.installed.map((e) => e.id)).toEqual(['claude', 'codex']);
    expect(probe.installed.find((e) => e.id === 'codex')?.version).toBe('0.99.0');
    expect([...probe.streamsText]).toEqual(['claude']);
    expect(allowedEngines({ WORKLYN_ENGINES: 'gemini, nope' })).toEqual(new Set(['gemini']));
  });

  it('gives each AI its own sign-in variables only', () => {
    const env = { OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', PATH: '/bin' };
    expect(agentEnv(env, {}, 'codex')).toEqual({ OPENAI_API_KEY: 'o', PATH: '/bin' });
    expect(agentEnv(env, {}, 'gemini')).toEqual({ GEMINI_API_KEY: 'g', PATH: '/bin' });
    expect(agentEnv(env)).toEqual({ ANTHROPIC_API_KEY: 'a', PATH: '/bin' });
  });
});
