import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPlanLimits } from './limits.js';

const fake = (name: string) => [
  process.execPath,
  fileURLToPath(new URL(`./test-fixtures/fake-${name}.mjs`, import.meta.url)),
];

afterEach(() => vi.unstubAllEnvs());

describe('plan limits (D199)', () => {
  it('reads what Claude Code says, and leaves out a limit it does not name', async () => {
    const resetsAt = '2099-01-01T06:20:00.000Z';
    expect(await readPlanLimits('claude', fake('claude'))).toEqual([
      { kind: 'session', name: null, usedPercent: 36, resetsAt },
      { kind: 'weekly', name: null, usedPercent: 40, resetsAt },
      { kind: 'weekly', name: 'Opus', usedPercent: 12, resetsAt },
    ]);
  });

  it('knows an account without a plan from one it could not read', async () => {
    vi.stubEnv('FAKE_NO_PLAN', '1');
    vi.stubEnv('FAKE_CODEX_LIMITS_ERROR', 'chatgpt authentication required to read rate limits');
    expect(await readPlanLimits('claude', fake('claude'))).toEqual([]);
    expect(await readPlanLimits('codex', fake('codex'))).toEqual([]);
    vi.stubEnv('FAKE_CODEX_LIMITS_ERROR', 'failed to fetch codex rate limits: timed out');
    expect(await readPlanLimits('codex', fake('codex'))).toBeNull();
    expect(await readPlanLimits('claude', ['worklyn-no-such-program'])).toBeNull();
  });

  it('reads Codex’s windows by their length, never over 100%', async () => {
    const resetsAt = '2099-01-01T06:20:00.000Z';
    expect(await readPlanLimits('codex', fake('codex'))).toEqual([
      { kind: 'session', name: null, usedPercent: 2, resetsAt },
      { kind: 'weekly', name: null, usedPercent: 0, resetsAt },
      { kind: 'daily', name: 'Mini', usedPercent: 100, resetsAt },
    ]);
  });

  it('counts Copilot’s monthly requests, without its unlimited ones', async () => {
    expect(await readPlanLimits('copilot', fake('copilot'))).toEqual([
      {
        kind: 'monthly',
        name: 'Premium requests',
        usedPercent: 25,
        resetsAt: '2099-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('says nothing for an AI that has no documented way to ask', async () => {
    expect(await readPlanLimits('antigravity', fake('antigravity'))).toBeNull();
    expect(await readPlanLimits('opencode', fake('opencode'))).toBeNull();
  });
});
