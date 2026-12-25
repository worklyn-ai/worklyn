/**
 * An owner looks at Worklyn as one of their clients does (D225). It lasts for this browser tab,
 * the page starts anew each time so nothing of the two is mixed, and the server lets it only read.
 */
const KEY = 'worklyn.see-as';

export interface SeenClient {
  id: string;
  name: string;
  client: string;
}

function read(): SeenClient | null {
  try {
    const it = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as SeenClient | null;
    return typeof it?.id === 'string' ? it : null;
  } catch {
    return null;
  }
}

/** Whose Worklyn this page shows; null: your own. */
export const seen = read();

export function seeAs(who: SeenClient) {
  sessionStorage.setItem(KEY, JSON.stringify(who));
  window.location.assign('/home');
}

export function stopSeeing(to = '/settings/team') {
  sessionStorage.removeItem(KEY);
  window.location.assign(to);
}
