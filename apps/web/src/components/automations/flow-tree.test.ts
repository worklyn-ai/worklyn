import { describe, expect, it } from 'vitest';
import { flowSchema, type FlowStep } from '@worklyn/shared';
import {
  COL,
  ROW,
  earlierThan,
  insertAfter,
  insertInto,
  layout,
  removeStep,
  type Placed,
} from './flow-tree';

const flow = flowSchema.parse([
  { id: 's1', kind: 'agent', mode: 'job', role: 'backend', prompt: 'Build it' },
  {
    id: 's2',
    kind: 'if',
    when: { step: 's1', is: 'failure' },
    then: [{ id: 's3', kind: 'approval', message: 'Look' }],
    else: [],
  },
  { id: 's4', kind: 'notify', title: 'Done' },
]) as FlowStep[];
const note = (id: string): FlowStep => ({ id, kind: 'notify', title: id, body: '' });

describe('the flow canvas (D117)', () => {
  it('lays steps out left to right, with an If splitting and joining again', () => {
    const placed: Placed[] = [];
    const links: { from: string; to: string; label?: string }[] = [];
    const out = layout(flow, 1, 0, [{ from: 'start' }], placed, links);
    const at = Object.fromEntries(placed.map((p) => [p.step.id, [p.x / COL, p.y]]));
    // Only Yes has a step: it drops a row, and No runs straight on to s4.
    expect(at).toEqual({ s1: [1, 0], s2: [2, 0], s3: [3, ROW], s4: [4, 0] });
    expect(links).toEqual([
      { from: 'start', to: 's1' },
      { from: 's1', to: 's2' },
      { from: 's2', to: 's3', label: 'Yes' },
      // Yes ends, and an empty No goes straight on: both join s4.
      { from: 's3', to: 's4' },
      { from: 's2', to: 's4', label: 'No' },
    ]);
    expect(out).toEqual({ cols: 4, rows: 2, exits: [{ from: 's4' }] });
  });

  it('adds, removes and knows what ran before, anywhere in the tree', () => {
    const withYes = insertAfter(flow, 's3', note('s5'));
    expect((withYes[1] as Extract<FlowStep, { kind: 'if' }>).then.map((s) => s.id)).toEqual([
      's3',
      's5',
    ]);
    const withNo = insertInto(flow, 's2', 'else', note('s6'));
    expect((withNo[1] as Extract<FlowStep, { kind: 'if' }>).else.map((s) => s.id)).toEqual(['s6']);
    expect(earlierThan(withNo, 's6')?.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(earlierThan(flow, 's4')?.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    const gone = removeStep(flow, 's3');
    expect((gone[1] as Extract<FlowStep, { kind: 'if' }>).then).toEqual([]);
  });
});
