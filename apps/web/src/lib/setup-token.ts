/**
 * The one-time setup token from the link the server prints on a fresh install
 * (http://host/#setup=…). It is read once, kept for this tab only and removed from the
 * address bar, so it doesn't linger in history or get shared by copying the URL.
 */
const KEY = 'worklyn.setup';
let token: string | null | undefined;

export function setupToken(): string | null {
  if (token !== undefined) return token;
  const match = /(?:^#|&)setup=([\w-]+)/.exec(window.location.hash);
  try {
    if (match) {
      sessionStorage.setItem(KEY, match[1]!);
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', pathname + search);
    }
    token = match?.[1] ?? sessionStorage.getItem(KEY);
  } catch {
    token = match?.[1] ?? null;
  }
  return token;
}

/** The account exists: the token is spent. */
export function forgetSetupToken() {
  token = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // storage unavailable: nothing kept
  }
}
