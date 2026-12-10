/**
 * Unsent text survives a reload, a crash or the server going away for a while (D94). Kept
 * in this browser only, per conversation, and removed once sent.
 */
const PREFIX = 'worklyn:draft:';
const MAX = 20_000;

export function readDraft(key: string): string {
  try {
    return localStorage.getItem(PREFIX + key) ?? '';
  } catch {
    return '';
  }
}

export function writeDraft(key: string, value: string) {
  try {
    if (value.trim()) localStorage.setItem(PREFIX + key, value.slice(0, MAX));
    else localStorage.removeItem(PREFIX + key);
  } catch {
    /* storage full or blocked: drafts are a convenience */
  }
}
