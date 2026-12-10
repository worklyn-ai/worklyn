import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Approval } from '@worklyn/shared';

/**
 * Installable app and notifications (D153). Browsers allow both only on HTTPS or localhost;
 * elsewhere the tab title still shows how many results wait for you.
 */
export const canNotify = () =>
  typeof window !== 'undefined' && window.isSecureContext && 'Notification' in window;

const PREF = 'worklyn.notify';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function notifyEnabled(): boolean {
  return (
    canNotify() && Notification.permission === 'granted' && localStorage.getItem(PREF) !== 'off'
  );
}

export function useNotifyEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    notifyEnabled,
    () => false,
  );
}

export async function enableNotifications(): Promise<boolean> {
  if (!canNotify()) return false;
  const answer =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  localStorage.setItem(PREF, answer === 'granted' ? 'on' : 'off');
  emit();
  return answer === 'granted';
}

export function disableNotifications() {
  localStorage.setItem(PREF, 'off');
  emit();
}

/** Registers the service worker where the browser allows it (needed to install the app). */
export function registerServiceWorker() {
  if (!canNotify() || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

async function show(title: string, body: string, url: string) {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  const options = { body, icon: '/icon-192.png', tag: 'worklyn-approvals', data: { url } };
  if (reg) await reg.showNotification(title, options);
  else new Notification(title, options);
}

/** Which approvals concern this person: their own work, or everything for owners. */
export function myWaiting(approvals: Approval[], myId: string, owner: boolean): Approval[] {
  return approvals.filter((a) => owner || a.askedBy === myId);
}

/**
 * Tells this person when something new waits for them: the tab title always shows the count,
 * and a notification appears when Worklyn isn't in front (if they turned notifications on).
 */
export function useApprovalAlerts(approvals: Approval[] | undefined, myId: string, owner: boolean) {
  const seen = useRef<Set<string> | null>(null);
  const enabled = useNotifyEnabled();
  useEffect(() => {
    if (!approvals || !myId) return;
    const waiting = myWaiting(approvals, myId, owner);
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = waiting.length ? `(${waiting.length}) ${base}` : base;
    const keys = new Set(waiting.map((a) => `${a.kind}:${a.id}`));
    const prev = seen.current;
    seen.current = keys;
    // The first load only sets what's already there.
    if (!prev || !enabled || !document.hidden) return;
    const fresh = waiting.filter((a) => !prev.has(`${a.kind}:${a.id}`));
    if (!fresh.length) return;
    const first = fresh[0]!;
    const what =
      first.kind === 'plan' ? 'A plan' : first.kind === 'conflict' ? 'A conflict' : 'A result';
    void show(
      fresh.length === 1
        ? `${what} is waiting for you`
        : `${fresh.length} things are waiting for you`,
      fresh.length === 1
        ? `${first.title} · ${first.projectName}`
        : fresh.map((a) => a.title).join(', '),
      '/approvals',
    ).catch(() => undefined);
  }, [approvals, myId, owner, enabled]);
}
