import { useSyncExternalStore } from 'react';
import { isBuilder } from '@worklyn/shared';
import { useMe } from '@/lib/queries';

/**
 * Business people (D218) have their own, smaller Worklyn: ask, follow, try. An owner can look
 * at the same screens to see what they see; it is only a view, remembered in this browser.
 */
const KEY = 'worklyn.view';
const listeners = new Set<() => void>();
let chosen = (() => {
  try {
    return localStorage.getItem(KEY) === 'business';
  } catch {
    return false;
  }
})();

export function setBusinessView(on: boolean) {
  chosen = on;
  try {
    localStorage.setItem(KEY, on ? 'business' : 'developer');
  } catch {
    // Not saved in private windows; fine.
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useBusinessView(): boolean {
  const role = useMe().data?.user.role;
  const on = useSyncExternalStore(subscribe, () => chosen);
  return (!!role && !isBuilder(role)) || (role === 'owner' && on);
}

/** Someone from outside the team (D224): no AI, and only their company's requests. */
export const useIsClient = () => useMe().data?.user.role === 'client';
