import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Approval, Notification as InboxItem } from '@worklyn/shared';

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

async function show({ title, body, url }: Alert) {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  // One on screen at a time, which says everything new since you left; renotify makes each
  // change alert again instead of replacing the last one silently.
  const options = {
    body,
    icon: '/icon-192.png',
    tag: 'worklyn-approvals',
    renotify: true,
    data: { url },
  };
  if (reg) await reg.showNotification(title, options);
  else new Notification(title, options);
}

/** Which approvals concern this person: their own work, or everything for owners. */
export function myWaiting(approvals: Approval[], myId: string, owner: boolean): Approval[] {
  return approvals.filter((a) => owner || a.askedBy === myId);
}

/** Something to tell a person who isn't looking. */
export interface AlertItem {
  key: string;
  /** When it is the only one, e.g. "A result is waiting for you". */
  heading: string;
  title: string;
  /** Added to the title when it is the only one. */
  detail: string;
  url: string;
  failed: boolean;
  /** When it failed; null for approvals. */
  at: string | null;
}
interface Alert {
  title: string;
  body: string;
  url: string;
}

const WHAT: Partial<Record<Approval['kind'], string>> = { plan: 'A plan', conflict: 'A conflict' };

/** What waits for this person, and their failures (D204). */
export function alertItems(waiting: Approval[], inbox: InboxItem[]): AlertItem[] {
  return [
    ...waiting.map((a) => ({
      key: `${a.kind}:${a.id}`,
      heading: `${WHAT[a.kind] ?? 'A result'} is waiting for you`,
      title: a.title,
      detail: a.projectName,
      url: '/approvals',
      failed: false,
      at: null,
    })),
    ...inbox
      .filter((n) => n.tone === 'danger' && !n.readAt)
      .map((n) => ({
        key: `failed:${n.id}`,
        heading: 'Something failed',
        title: n.title,
        detail: '',
        url: n.link ?? '/tasks',
        failed: true,
        at: n.createdAt,
      })),
  ];
}

/**
 * What is new since the last look. A failure must also be newer than any seen before: an old one
 * can come back into the loaded part of the Inbox when others leave it.
 */
export function newItems(items: AlertItem[], seen: Set<string>, newest: string): AlertItem[] {
  return items.filter((i) => !seen.has(i.key) && (i.at === null || i.at > newest));
}

/** One notification for everything new since the person left. */
export function alertFor(items: AlertItem[]): Alert {
  const first = items[0]!;
  if (items.length === 1) {
    return {
      title: first.heading,
      body: [first.title, first.detail].filter(Boolean).join(' · '),
      url: first.url,
    };
  }
  const names = items.slice(0, 3).map((i) => i.title);
  if (items.length > 3) names.push(`and ${items.length - 3} more`);
  const failed = items.every((i) => i.failed);
  return {
    title: failed ? `${items.length} things failed` : `${items.length} things need you`,
    body: names.join('\n'),
    url: failed ? '/tasks' : '/approvals',
  };
}

const TOLD = 'worklyn.told';
/** Other tabs hear about the same thing within this time. */
const SAME_MS = 60_000;

/**
 * Takes the keys no other tab of this browser took a moment ago, so three open tabs alert once,
 * and a tab in front keeps the hidden ones quiet.
 */
async function claim(keys: string[]): Promise<Set<string>> {
  const take = () => {
    const now = Date.now();
    let told: Record<string, number> = {};
    try {
      told = JSON.parse(localStorage.getItem(TOLD) ?? '{}') as Record<string, number>;
    } catch {
      // Unreadable: start again.
    }
    told = Object.fromEntries(Object.entries(told).filter(([, at]) => now - at < SAME_MS));
    const mine = keys.filter((k) => !(k in told));
    for (const k of mine) told[k] = now;
    localStorage.setItem(TOLD, JSON.stringify(told));
    return new Set(mine);
  };
  return navigator.locks ? navigator.locks.request(TOLD, take) : take();
}

/**
 * Tells this person when something new waits for them or failed: the tab title always shows how
 * many approvals wait, and a notification appears when Worklyn isn't in front (if they turned
 * notifications on).
 */
export function useAlerts(
  approvals: Approval[] | undefined,
  inbox: InboxItem[] | undefined,
  myId: string,
  owner: boolean,
) {
  const seen = useRef<Set<string> | null>(null);
  /** New since this person last looked at Worklyn. */
  const away = useRef<AlertItem[]>([]);
  /** When the newest failure seen so far happened. */
  const newest = useRef('');
  const enabled = useNotifyEnabled();

  useEffect(() => {
    const back = () => {
      if (!document.hidden) away.current = [];
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  useEffect(() => {
    if (!approvals || !inbox || !myId) return;
    const waiting = myWaiting(approvals, myId, owner);
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = waiting.length ? `(${waiting.length}) ${base}` : base;
    const items = alertItems(waiting, inbox);
    const prev = seen.current;
    const before = newest.current;
    seen.current = new Set(items.map((i) => i.key));
    for (const i of items) if (i.at && i.at > newest.current) newest.current = i.at;
    // The first load only sets what's already there.
    if (!prev || !enabled) return;
    const fresh = newItems(items, prev, before);
    if (!fresh.length) return;
    const keys = fresh.map((i) => i.key);
    if (!document.hidden) {
      void claim(keys);
      return;
    }
    // A moment for a tab in front to say it was seen.
    setTimeout(() => {
      void claim(keys)
        .then((mine) => {
          if (!mine.size || !document.hidden) return;
          // What was dealt with meanwhile (from a phone, by a teammate) is left out.
          const open = away.current.filter((i) => seen.current?.has(i.key));
          away.current = [...fresh.filter((i) => mine.has(i.key)), ...open];
          return show(alertFor(away.current));
        })
        .catch(() => undefined);
    }, 400);
  }, [approvals, inbox, myId, owner, enabled]);
}
