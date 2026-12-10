import { describe, expect, it } from 'vitest';
import { extractPlanJson, planLevels, validatePlan } from './index.js';

const task = (key: string, dependsOn: string[] = [], role = 'backend') => ({
  key,
  title: `Task ${key}`,
  role,
  description: 'Do it',
  dependsOn,
});

describe('validatePlan', () => {
  it('accepts a valid DAG and applies defaults', () => {
    const r = validatePlan({
      tasks: [task('api'), task('ui', ['api'], 'frontend'), task('qa', ['api', 'ui'], 'qa')],
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.plan.tasks[0]!.acceptanceCriteria).toEqual([]);
  });

  it('rejects cycles, unknown/self dependencies and duplicate keys', () => {
    expect(validatePlan({ tasks: [task('a', ['b']), task('b', ['a'])] })).toEqual({
      ok: false,
      errors: ['Dependencies form a cycle'],
    });
    const r = validatePlan({ tasks: [task('a', ['a', 'zzz']), task('a')] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toEqual(
        expect.arrayContaining([
          'Duplicate task key "a"',
          'Task "a" depends on itself',
          'Task "a" depends on unknown task "zzz"',
        ]),
      );
    }
  });

  it('rejects the manager role and bad keys', () => {
    expect(validatePlan({ tasks: [task('a', [], 'manager')] }).ok).toBe(false);
    expect(validatePlan({ tasks: [task('Bad Key')] }).ok).toBe(false);
    expect(validatePlan({ tasks: [] }).ok).toBe(false);
  });
});

describe('planLevels', () => {
  it('computes dependency depth', () => {
    const levels = planLevels([
      task('a'),
      task('b', ['a']),
      task('c', ['a']),
      task('d', ['b', 'c']),
    ]);
    expect(Object.fromEntries(levels!)).toEqual({ a: 0, b: 1, c: 1, d: 2 });
  });
});

describe('extractPlanJson', () => {
  it('reads the last fenced json block', () => {
    const text =
      'Plan:\n```json\n{"tasks": []}\n```\nAnd final:\n```json\n{"summary": "x", "tasks": [1]}\n```';
    expect(extractPlanJson(text)).toEqual({ summary: 'x', tasks: [1] });
  });

  it('falls back to a bare object and fails clearly when none', () => {
    expect(extractPlanJson('Here you go {"tasks": []} done')).toEqual({ tasks: [] });
    expect(() => extractPlanJson('no json here')).toThrow(/No JSON plan/);
  });
});
