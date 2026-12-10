import { describe, expect, it } from 'vitest';
import { AGENT_ROLE_LABELS, AGENT_ROLES, healthResponseSchema, runModel } from './index.js';

describe('healthResponseSchema', () => {
  it('accepts a valid health payload', () => {
    const parsed = healthResponseSchema.parse({
      status: 'ok',
      version: '0.1.0',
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
  });
  it('keeps a chosen model, and the default for rework, other tasks or when switched off', () => {
    expect(runModel('claude', 'opus', quick)).toBe('opus');
    expect(runModel('claude', null, { ...quick, attempt: 2 })).toBeNull();
    expect(runModel('claude', null, { ...quick, task: false })).toBeNull();
    expect(runModel('claude', null, { ...quick, enabled: false })).toBeNull();
  });
});
