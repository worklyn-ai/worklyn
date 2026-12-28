// The app's decisions (D232), apart from Electron so they can be tested.

/** What quitting now would stop (D241), or null when nothing would and there is no need to ask. */
export function quitQuestion(agents, terminals) {
  const lines = [
    agents &&
      `${agents === 1 ? 'An agent is' : `${agents} agents are`} working on this computer. The work stops, and goes on when you open Worklyn again.`,
    terminals &&
      (terminals === 1
        ? 'A program is running in your terminal. It stops too.'
        : `Programs are running in ${terminals} of your terminals. They stop too.`),
  ].filter(Boolean);
  return lines.length ? lines.join('\n\n') : null;
}

/** What a person typed or pasted as their team's Worklyn: an address, or a whole invite link. */
export function parseAddress(text) {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  // Without http(s)://: a name on the internet is https; this network's computers are http.
  const local = /^(localhost|[\d.]+|\[[\da-f:]+\]|[^./:]+)(:\d+)?(\/|$)/i.test(typed);
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(typed)
    ? typed
    : `${local || /^[^/]+:\d+/.test(typed) ? 'http' : 'https'}://${typed}`;
  try {
    const url = new URL(full);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    const invite = /^\/invite\/[\w-]+$/.test(url.pathname);
    const to = { origin: url.origin, path: invite ? url.pathname : null };
    // A worker link (D236): its credential is after the #, so it is never sent on the way.
    if (url.pathname !== '/worker') return to;
    const worker = url.hash.slice(1);
    return isWorkerToken(worker) ? { ...to, worker } : null;
  } catch {
    return null;
  }
}

export const isWorkerToken = (token) =>
  typeof token === 'string' && /^wkr_[\w-]{20,200}$/.test(token);

/** The link in "Open in the Worklyn app" (worklyn://open?link=…), from what Windows starts us with. */
export function linkIn(argv) {
  const asked = argv.find((a) => /^worklyn:/i.test(a));
  if (!asked || asked.length > 3000) return null;
  try {
    return parseAddress(new URL(asked).searchParams.get('link') ?? '');
  } catch {
    return null;
  }
}

/** What to tell someone whose password could not be reset (D250); null when there is a link. */
export function resetProblem(result) {
  if (result?.kind === 'made') return isResetToken(result.reset?.token) ? null : resetProblem(null);
  // They closed the window, or it was not them: nothing more to explain.
  if (result?.kind === 'not_you')
    return 'This computer did not confirm that it is you. Nothing was changed.';
  if (result?.kind === 'cannot_ask')
    return 'This computer could not ask for your password. Open a terminal and run: npx worklyn@latest reset-password';
  if (result?.kind === 'who')
    return `Go back, write your email, and try again. Owners here: ${result.owners.join(', ')}`;
  if (result?.kind === 'old_data')
    return 'The Worklyn that runs here is older. Update it, start it once, and try again.';
  if (result?.kind === 'no_data') return 'There is no account in the data on this computer.';
  return 'That did not work. Close Worklyn, open it again, and retry.';
}
const isResetToken = (token) => typeof token === 'string' && /^rst_[\w-]{20,100}$/.test(token);

const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};
export const isOwn = (url, origin) => origin !== null && originOf(url) === origin;

const EDITORS = new Set(['vscode:', 'cursor:', 'idea:', 'webstorm:']);

/** Where an address outside Worklyn may open. Anything unknown opens nowhere. */
export function outsideOf(url) {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:') return 'web';
    if (protocol === 'mailto:' || EDITORS.has(protocol)) return 'program';
  } catch {
    // Not an address.
  }
  return null;
}

const STORE_PAGE = 'https://apps.microsoft.com/detail/9PNKF557VF72';

/** In the app from the Microsoft Store, Worklyn's page there opens in the Store itself (D240). */
export const inStore = (url, store) =>
  store && url === STORE_PAGE ? 'ms-windows-store://pdp/?productid=9PNKF557VF72' : url;

/** A place inside Worklyn, from a page: a path, never another site. */
export const isPlace = (path) =>
  typeof path === 'string' && path.length < 2000 && /^\/(?![/\\])/.test(path);

/** Whether this Node can run the server (node:sqlite with columns(): 22.16, 23.11, 24+). */
export function goodNode(version) {
  const [, major, minor] = /^v?(\d+)\.(\d+)\./.exec(version) ?? [];
  const [a, b] = [Number(major), Number(minor)];
  return a >= 24 || (a === 23 && b >= 11) || (a === 22 && b >= 16);
}

const MAX_CRASHES = 5;
const WINDOW_MS = 10 * 60_000;
/** The crashes that still count, or null when something is broken for good. */
export function afterCrash(crashes, now) {
  const recent = [...crashes.filter((t) => t > now - WINDOW_MS), now];
  return recent.length > MAX_CRASHES ? null : recent;
}

/** The window where it was, unless that screen is gone. */
export function boundsOn(saved, screens) {
  if (!saved || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(saved[k]))) return null;
  const seen = screens.some(
    (s) =>
      saved.x + 80 < s.x + s.width &&
      saved.x + saved.width - 80 > s.x &&
      saved.y >= s.y - 10 &&
      saved.y + 40 < s.y + s.height,
  );
  return seen ? saved : null;
}

/**
 * What the About window says of the server (D245): nothing while it is this computer's own and
 * of the same version, since that is one program to whoever looks.
 */
export function aboutServer(version, at, health, own) {
  if (!at || !health) return '';
  if (own) return health.version === version ? '' : `Server version ${health.version}`;
  const { host } = new URL(at);
  return `Connected to ${host}` + (health.version === version ? '' : ` (${health.version})`);
}

/**
 * The page broke (D252): open it again, the second time without its tabs, since one of them may
 * be what breaks it. A third time within a minute, stop trying and say so.
 */
export function afterPageCrash(before, now) {
  const crashes = [...before.filter((t) => now - t < 60_000), now];
  return { crashes, next: ['again', 'fresh'][crashes.length - 1] ?? 'stop' };
}
