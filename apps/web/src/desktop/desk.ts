/**
 * What lies on the desk (D231): tabs, and which of them are shown side by side. A tab is a place
 * in Worklyn with its own back and forward, so every tab has the same address as on the web.
 */
export interface Place {
  path: string;
  /** What a page handed to the next one; not kept when the app closes. */
  state?: unknown;
}
export interface Tab {
  id: string;
  stack: Place[];
  at: number;
}
export interface Desk {
  tabs: Tab[];
  /** Tabs side by side, from left to right. */
  shown: string[];
  /** The one the menu, search and keys act on. Always shown. */
  front: string;
}

export const HOME = '/chat';
export const MAX_SHOWN = 3;
/** The narrowest a pane can be and still be read, in pixels. */
export const MIN_PANE = 380;
const MAX_TABS = 12;
const MAX_STEPS = 50;

let made = 0;
const newTab = (path: string, state?: unknown): Tab => ({
  id: `t${Date.now().toString(36)}${(made += 1)}`,
  stack: [{ path, ...(state != null && { state }) }],
  at: 0,
});

export const placeOf = (tab: Tab): Place => tab.stack[tab.at]!;
/** How many panes fit beside each other. */
export const roomFor = (width: number) =>
  Math.max(1, Math.min(MAX_SHOWN, Math.floor(width / MIN_PANE)));

export function firstDesk(path = HOME): Desk {
  const tab = newTab(path);
  return { tabs: [tab], shown: [tab.id], front: tab.id };
}

/** Goes somewhere inside a tab, as a normal click does on the web. */
export function go(
  desk: Desk,
  id: string,
  path: string,
  { replace = false, state }: { replace?: boolean; state?: unknown } = {},
): Desk {
  const place: Place = { path, ...(state != null && { state }) };
  return {
    ...desk,
    tabs: desk.tabs.map((t) => {
      if (t.id !== id) return t;
      // The same place again adds no step back.
      const same = replace || placeOf(t).path === path;
      const stack = [...t.stack.slice(0, same ? t.at : t.at + 1), place].slice(-MAX_STEPS);
      return { ...t, stack, at: stack.length - 1 };
    }),
  };
}

export function step(desk: Desk, id: string, by: number): Desk {
  return {
    ...desk,
    tabs: desk.tabs.map((t) =>
      t.id === id ? { ...t, at: Math.max(0, Math.min(t.stack.length - 1, t.at + by)) } : t,
    ),
  };
}

/** Brings a tab to the front; one that isn't shown takes the front one's place. */
export function show(desk: Desk, id: string): Desk {
  if (!desk.tabs.some((t) => t.id === id)) return desk;
  if (desk.shown.includes(id)) return { ...desk, front: id };
  return { ...desk, shown: desk.shown.map((s) => (s === desk.front ? id : s)), front: id };
}

/** Forgets the tabs opened longest ago that nobody looks at. */
function trim(desk: Desk): Desk {
  let extra = desk.tabs.length - MAX_TABS;
  if (extra <= 0) return desk;
  return { ...desk, tabs: desk.tabs.filter((t) => desk.shown.includes(t.id) || extra-- <= 0) };
}

export function openTab(desk: Desk, path: string): Desk {
  const tab = newTab(path);
  return trim(show({ ...desk, tabs: [...desk.tabs, tab] }, tab.id));
}

/** Opens a place next to the front one, or shows it when it is open already. */
export function beside(desk: Desk, path: string, room: number): Desk {
  const there = desk.tabs.find((t) => placeOf(t).path === path && t.id !== desk.front);
  if (there && desk.shown.includes(there.id)) return { ...desk, front: there.id };
  const tab = there ?? newTab(path);
  const next = there ? desk : { ...desk, tabs: [...desk.tabs, tab] };
  const at = desk.shown.indexOf(desk.front);
  const shown = [...desk.shown];
  if (shown.length < room) shown.splice(at + 1, 0, tab.id);
  // Full: the front one stays, its neighbour makes room.
  else shown[shown.length === 1 ? 0 : at + 1 < shown.length ? at + 1 : at - 1] = tab.id;
  return trim({ ...next, shown, front: tab.id });
}

export function close(desk: Desk, id: string, home = HOME): Desk {
  const i = desk.tabs.findIndex((t) => t.id === id);
  if (i < 0) return desk;
  const tabs = desk.tabs.filter((t) => t.id !== id);
  if (!tabs.length) return firstDesk(home);
  const slot = desk.shown.indexOf(id);
  if (slot < 0) return { ...desk, tabs };
  let shown = desk.shown.filter((s) => s !== id);
  if (!shown.length) shown = [tabs[Math.min(i, tabs.length - 1)]!.id];
  const front = desk.front === id ? shown[Math.min(slot, shown.length - 1)]! : desk.front;
  return { tabs, shown, front };
}

/** In a smaller window fewer are shown; the rest stay as tabs. */
export function fit(desk: Desk, room: number): Desk {
  if (desk.shown.length <= room) return desk;
  const shown = [...desk.shown];
  while (shown.length > room) {
    const last = shown.length - 1;
    shown.splice(shown[last] === desk.front ? 0 : last, 1);
  }
  return { ...desk, shown };
}

/** Kept between visits: places only, never what a page handed over. */
export function pack(desk: Desk): string {
  return JSON.stringify({
    ...desk,
    tabs: desk.tabs.map((t) => ({ id: t.id, at: 0, stack: [{ path: placeOf(t).path }] })),
  });
}

export function unpack(text: string | null): Desk | null {
  try {
    const d = JSON.parse(text ?? '') as Desk;
    const ok = (t: Tab) =>
      typeof t.id === 'string' && t.at === 0 && /^\/(?!\/)/.test(t.stack[0]!.path);
    if (!d.tabs.length || !d.tabs.every(ok) || !d.shown.length) return null;
    const ids = d.tabs.map((t) => t.id);
    if (!d.shown.every((s) => ids.includes(s)) || !d.shown.includes(d.front)) return null;
    return { tabs: d.tabs, shown: d.shown.slice(0, MAX_SHOWN), front: d.front };
  } catch {
    return null;
  }
}
