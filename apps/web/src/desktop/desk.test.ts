import { describe, expect, it } from 'vitest';
import {
  beside,
  close,
  firstDesk,
  fit,
  go,
  openTab,
  pack,
  placeOf,
  roomFor,
  show,
  step,
  unpack,
  type Desk,
} from './desk';

const paths = (d: Desk) => d.shown.map((s) => placeOf(d.tabs.find((t) => t.id === s)!).path);
const front = (d: Desk) => placeOf(d.tabs.find((t) => t.id === d.front)!).path;

describe('the desk (D231)', () => {
  it('moves inside a tab like a browser: back, forward, and no double steps', () => {
    let d = firstDesk();
    d = go(d, d.front, '/tasks');
    d = go(d, d.front, '/tasks');
    d = go(d, d.front, '/tasks/1');
    d = step(d, d.front, -1);
    expect(front(d)).toBe('/tasks');
    expect(front(step(d, d.front, 1))).toBe('/tasks/1');
    d = step(d, d.front, -1);
    expect(front(d)).toBe('/chat');
    expect(front(step(d, d.front, -1))).toBe('/chat');
    // A new way forgets the old one.
    d = go(d, d.front, '/goals');
    expect(front(step(d, d.front, 1))).toBe('/goals');
    d = go(d, d.front, '/goals/2', { replace: true });
    expect(front(step(d, d.front, -1))).toBe('/chat');
  });

  it('opens beside, keeps the front one when full, and never opens the same twice', () => {
    let d = beside(firstDesk(), '/tasks/1', 2);
    expect(paths(d)).toEqual(['/chat', '/tasks/1']);
    expect(front(d)).toBe('/tasks/1');
    d = beside(d, '/tasks/2', 2);
    expect(paths(d)).toEqual(['/tasks/2', '/tasks/1']);
    d = beside(d, '/tasks/1', 2);
    expect(front(d)).toBe('/tasks/1');
    expect(d.tabs).toHaveLength(3);
    // No room for two: it takes the only place, and the other stays as a tab.
    d = beside(firstDesk(), '/tasks/1', 1);
    expect(paths(d)).toEqual(['/tasks/1']);
    expect(d.tabs).toHaveLength(2);
  });

  it('shows a hidden tab in place of the front one, and closes in order', () => {
    let d = openTab(beside(firstDesk(), '/tasks', 3), '/goals');
    expect(paths(d)).toEqual(['/chat', '/goals']);
    d = show(d, d.tabs.find((t) => placeOf(t).path === '/tasks')!.id);
    expect(paths(d)).toEqual(['/chat', '/tasks']);
    d = close(d, d.front);
    expect(paths(d)).toEqual(['/chat']);
    d = close(d, d.front);
    expect(paths(d)).toEqual(['/goals']);
    d = close(d, d.front);
    expect(paths(d)).toEqual(['/chat']);
  });

  it('fits a smaller window and keeps the front one', () => {
    let d = beside(beside(firstDesk(), '/a', 3), '/b', 3);
    d = show(d, d.shown[2]!);
    expect(paths(fit(d, 1))).toEqual([front(d)]);
    expect(fit(d, 1).tabs).toHaveLength(3);
    expect([300, 800, 1200, 4000].map(roomFor)).toEqual([1, 2, 3, 3]);
  });

  it('forgets old tabs nobody looks at, never a shown one', () => {
    let d = firstDesk('/first');
    d = beside(d, '/kept', 3);
    for (let i = 0; i < 30; i += 1) d = openTab(d, `/tasks/${i}`);
    expect(d.tabs.length).toBeLessThanOrEqual(12);
    expect(d.shown.every((s) => d.tabs.some((t) => t.id === s))).toBe(true);
    expect(paths(d)).toContain('/first');
  });

  it('comes back as it was, and starts fresh when what was kept is broken', () => {
    let d = beside(firstDesk(), '/tasks/1?x=1', 3);
    d = go(d, d.front, '/goals', { state: { secret: 1 } });
    expect(pack(d)).not.toContain('secret');
    expect(paths(unpack(pack(d))!)).toEqual(['/chat', '/goals']);
    const bad = pack(d).replace('/goals', '//evil.example');
    for (const t of [null, '', '{}', '{"tabs":[]}', 'null', bad]) expect(unpack(t)).toBeNull();
  });
});
