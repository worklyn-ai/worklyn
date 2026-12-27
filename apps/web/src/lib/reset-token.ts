import { useEffect, useState } from 'react';

/**
 * The secret of a "choose a new password" link (D250): http://host/#reset=…. Behind the #, it is
 * never sent to the server on the way or written to its logs. Taken out of the address at once,
 * and kept only by this page.
 */
export function takeResetToken(loc: Location, history: History): string | null {
  const token = /^#reset=(rst_[\w-]+)$/.exec(loc.hash)?.[1] ?? null;
  if (token) history.replaceState(history.state, '', loc.pathname + loc.search);
  return token;
}

let first: string | null | undefined;

export function useResetToken() {
  const [token, setToken] = useState(
    () => (first ??= takeResetToken(window.location, window.history)),
  );
  useEffect(() => {
    // The link opened in a page that is already here.
    const on = () => {
      const next = takeResetToken(window.location, window.history);
      if (next) setToken((first = next));
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return { token, done: () => setToken((first = null)) };
}
