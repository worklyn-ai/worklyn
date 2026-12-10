import { flatten, type FlowStep } from '@worklyn/shared';

/*
 * A flow's steps as a tree (D117): edits by step id, and the canvas layout. Plain functions, so
 * the canvas and its tests share them.
 */

export const COL = 340;
export const ROW = 210;

/* ---------- Editing the tree by id ---------- */

export function mapStep(steps: FlowStep[], id: string, fn: (s: FlowStep) => FlowStep): FlowStep[] {
  return steps.map((s) => {
    if (s.id === id) return fn(s);
    if (s.kind === 'if')
      return { ...s, then: mapStep(s.then, id, fn), else: mapStep(s.else, id, fn) };
    return s;
  });
}

export function removeStep(steps: FlowStep[], id: string): FlowStep[] {
  return steps
    .filter((s) => s.id !== id)
    .map((s) =>
      s.kind === 'if' ? { ...s, then: removeStep(s.then, id), else: removeStep(s.else, id) } : s,
    );
}

/** Put a step right after another one, in the same list. */
export function insertAfter(steps: FlowStep[], id: string, step: FlowStep): FlowStep[] {
  const i = steps.findIndex((s) => s.id === id);
  if (i >= 0) return [...steps.slice(0, i + 1), step, ...steps.slice(i + 1)];
  return steps.map((s) =>
    s.kind === 'if'
      ? { ...s, then: insertAfter(s.then, id, step), else: insertAfter(s.else, id, step) }
      : s,
  );
}

/** Put a step first in one of an If's branches. */
export function insertInto(
  steps: FlowStep[],
  ifId: string,
  branch: 'then' | 'else',
  step: FlowStep,
) {
  return mapStep(steps, ifId, (s) =>
    s.kind === 'if' ? { ...s, [branch]: [step, ...s[branch]] } : s,
  );
}

/** Steps that run before this one (and so can be used in it). */
export function earlierThan(
  steps: FlowStep[],
  id: string,
  before: FlowStep[] = [],
): FlowStep[] | null {
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const prior = [...before, ...flatten(steps.slice(0, i))];
    if (s.id === id) return prior;
    if (s.kind === 'if') {
      for (const branch of ['then', 'else'] as const) {
        const found = earlierThan(s[branch], id, [...prior, s]);
        if (found) return found;
      }
    }
  }
  return null;
}

/* ---------- Layout: left to right ---------- */

export interface Exit {
  from: string;
  label?: string;
}

export interface Placed {
  step: FlowStep;
  x: number;
  y: number;
}

/**
 * Lays a list out from a column and row. Returns how many columns and rows it used and the
 * ways out of it, which join whatever comes next.
 */
export function layout(
  steps: FlowStep[],
  col: number,
  row: number,
  enter: Exit[],
  placed: Placed[],
  links: { from: string; to: string; label?: string }[],
): { cols: number; rows: number; exits: Exit[] } {
  let c = col;
  let rows = 1;
  let exits = enter;
  for (const step of steps) {
    placed.push({ step, x: c * COL, y: row * ROW });
    for (const e of exits)
      links.push({ from: e.from, to: step.id, ...(e.label && { label: e.label }) });
    if (step.kind !== 'if') {
      exits = [{ from: step.id }];
      c += 1;
      continue;
    }
    // Only Yes has steps: No goes straight on and Yes drops a row, so no line runs under a
    // card. Otherwise Yes stays on the row and No goes below it.
    const detour = step.then.length > 0 && step.else.length === 0;
    const yes = layout(
      step.then,
      c + 1,
      detour ? row + 1 : row,
      [{ from: step.id, label: 'Yes' }],
      placed,
      links,
    );
    const yesRows = step.then.length ? yes.rows + (detour ? 1 : 0) : 1;
    const no = layout(
      step.else,
      c + 1,
      row + yesRows,
      [{ from: step.id, label: 'No' }],
      placed,
      links,
    );
    const noRows = step.else.length ? no.rows : 0;
    rows = Math.max(rows, yesRows + noRows);
    exits = [...yes.exits, ...no.exits];
    c += 1 + Math.max(step.then.length ? yes.cols : 0, step.else.length ? no.cols : 0);
  }
  return { cols: c - col, rows, exits };
}

export function findStep(steps: FlowStep[], id: string): FlowStep | null {
  return flatten(steps).find((s) => s.id === id) ?? null;
}
