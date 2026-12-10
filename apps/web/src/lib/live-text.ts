import { useSyncExternalStore } from 'react';

/**
 * The answer an agent is writing right now, per task (D95). Kept in memory only and replaced
 * by the real answer when it is done.
 */
const texts = new Map<string, string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function setLiveText(taskId: string, text: string) {
  texts.set(taskId, text);
  notify();
}

export function clearLiveText(taskId: string) {
  if (texts.delete(taskId)) notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useLiveText(taskId: string): string | null {
  return useSyncExternalStore(subscribe, () => texts.get(taskId) ?? null);
}
