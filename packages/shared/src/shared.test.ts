import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLE_LABELS,
  AGENT_ROLES,
  AUTOMATIC_ENGINES,
  engineNames,
  healthResponseSchema,
  installCommand,
  modelLabel,
  runModel,
} from './index.js';

describe('healthResponseSchema', () => {
  it('accepts a valid health payload', () => {
    const parsed = healthResponseSchema.parse({
      status: 'ok',
      version: '0.1.4',
      uptimeSeconds: 3,
    });
    expect(parsed.status).toBe('ok');
  });

  it('rejects a non-ok status', () => {
    expect(() =>
      healthResponseSchema.parse({
        status: 'down',
        version: '0',
        uptimeSeconds: 0,
      }),
    ).toThrow();
  });
});

describe('agent roles', () => {
  it('has a label for every MVP role', () => {
    expect(AGENT_ROLES).toHaveLength(5);
    for (const role of AGENT_ROLES) expect(AGENT_ROLE_LABELS[role]).toBeTruthy();
  });
});

describe('runModel (D107)', () => {
  const quick = { task: true, attempt: 1, enabled: true };
  it("runs a quick task's first attempt on the AI's fastest model", () => {
    expect(runModel('claude', null, quick)).toBe('haiku');
    expect(runModel('gemini', null, quick)).toBe('flash-lite');
    // OpenCode's models depend on the machine: its own default (D195).
    expect(runModel('opencode', null, quick)).toBeNull();
  });
  it('leaves the fastest model out when the machine no longer has it (D197)', () => {
    expect(runModel('codex', null, quick, ['gpt-9-astra'])).toBeNull();
    expect(runModel('codex', null, quick, ['gpt-6-luna'])).toBe('gpt-6-luna');
    expect(runModel('codex', null, quick, [])).toBe('gpt-6-luna');
    expect(runModel('codex', 'gpt-reserve', quick, ['gpt-9-astra'])).toBe('gpt-reserve');
  });
  it('keeps a chosen model, and the default for rework, other tasks or when switched off', () => {
    expect(runModel('claude', 'opus', quick)).toBe('opus');
    expect(runModel('claude', null, { ...quick, attempt: 2 })).toBeNull();
    expect(runModel('claude', null, { ...quick, task: false })).toBeNull();
    expect(runModel('claude', null, { ...quick, enabled: false })).toBeNull();
  });
});

describe('names of models newer than Worklyn (D197)', () => {
  it('are written from their ids', () => {
    const names = ['gpt-6.3-astra', 'gpt-6.1-codex-max', 'gpt-7', 'o9-mini'];
    expect(names.map((m) => modelLabel('codex', m))).toEqual([
      'GPT-6.3 Astra',
      'GPT-6.1 Codex Max',
      'GPT-7',
      'o9-mini',
    ]);
    const claude = ['fable', 'claude-opus-5-6', 'claude-haiku-4-5-20251001', 'claude-opus-5-5[1m]'];
    expect(claude.map((m) => modelLabel('claude', m))).toEqual([
      'Fable',
      'Opus 5.6',
      'Haiku 4.5',
      'claude-opus-5-5[1m]',
    ]);
  });
});

describe('OpenCode models (D195)', () => {
  it('shows the model without its provider, and is never automatic', () => {
    expect(modelLabel('opencode', 'huggingface/zai-org/GLM-5.3')).toBe('GLM-5.3');
    expect(modelLabel('claude', 'opus')).toBe('Opus');
    expect(AUTOMATIC_ENGINES).not.toContain('opencode');
  });
});

describe('Antigravity and Copilot (D196)', () => {
  it('are named, installed per system, and never automatic', () => {
    expect(engineNames(['antigravity', 'copilot'])).toBe('Antigravity CLI or GitHub Copilot CLI');
    expect(engineNames(['copilot'])).toBe('GitHub Copilot CLI');
    expect(installCommand('antigravity', true)).toContain('install.ps1');
    expect(installCommand('antigravity', false)).toContain('install.sh');
    expect(installCommand('copilot', true)).toBe('npm install -g @github/copilot');
    expect(AUTOMATIC_ENGINES).toEqual(['claude', 'codex', 'gemini']);
  });
});
