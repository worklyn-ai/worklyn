import { describe, expect, it } from 'vitest';
import {
  enterBranch,
  fillTemplate,
  flowSchema,
  newStepId,
  nextPath,
  previousAgentStep,
  stepAt,
  type FlowStep,
} from './flows.js';

const flow = flowSchema.parse([
  { id: 's1', kind: 'agent', mode: 'job', role: 'backend', prompt: 'Build it' },
  { id: 's2', kind: 'review', criteria: 'Tests pass' },
  {
    id: 's3',
    kind: 'if',
    when: { step: 's2', is: 'failure' },
    then: [
      { id: 's4', kind: 'approval', message: 'Look at it' },
      { id: 's5', kind: 'notify', title: 'Checked by a person' },
    ],
    else: [],
  },
  { id: 's6', kind: 'notify', title: 'Done: {{steps.s1.summary}}' },
]) as FlowStep[];

describe('flows (D116)', () => {
  it('walks steps in order, into and out of If branches', () => {
    expect(nextPath(flow, [0])).toEqual([1]);
    expect(stepAt(flow, [2, 'then', 1])?.id).toBe('s5');
    expect(enterBranch(flow, [2], 'then')).toEqual([2, 'then', 0]);
    // An empty branch goes on after the If.
    expect(enterBranch(flow, [2], 'else')).toEqual([3]);
    expect(nextPath(flow, [2, 'then', 0])).toEqual([2, 'then', 1]);
    // The end of a branch carries on after its If.
    expect(nextPath(flow, [2, 'then', 1])).toEqual([3]);
    // The end of the flow.
    expect(nextPath(flow, [3])).toBeNull();
    expect(previousAgentStep(flow, 's2')).toBe('s1');
  });

  it('fills placeholders from what happened and earlier steps', () => {
    const filled = fillTemplate(
      '{{trigger.item.key}}: {{steps.s1.summary}} ({{steps.s9.status}})',
      {
        trigger: { label: 'New issue', details: '', item: { key: 'WEB-142' } },
        steps: { s1: { summary: 'Added export', status: 'success', verdict: null, link: null } },
      },
    );
    expect(filled).toBe('WEB-142: Added export ()');
  });

  it('refuses duplicate ids and references to later steps', () => {
    const dup = flowSchema.safeParse([
      { id: 's1', kind: 'notify', title: 'A' },
      { id: 's1', kind: 'notify', title: 'B' },
    ]);
    expect(dup.success).toBe(false);
    const later = flowSchema.safeParse([
      { id: 's1', kind: 'if', when: { step: 's2', is: 'success' }, then: [], else: [] },
      { id: 's2', kind: 'notify', title: 'B' },
    ]);
    expect(later.success).toBe(false);
    expect(newStepId(flow)).toBe('s7');
  });
});
