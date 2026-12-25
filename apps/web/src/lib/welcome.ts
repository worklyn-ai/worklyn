/**
 * The welcome guide (D235), once per browser: on a new Worklyn before its first account, and for
 * people who join a workspace right after.
 */
const KEY = 'worklyn-welcome';

/** Someone joined: show it on the next screen. */
export function queueWelcome() {
  try {
    localStorage.setItem(KEY, 'pending');
  } catch {
    // Storage blocked: no guide.
  }
}

export function welcomePending(): boolean {
  try {
    return localStorage.getItem(KEY) === 'pending';
  } catch {
    return false;
  }
}

/** Whether this browser has had it, or can't remember it had. */
export function welcomeSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === 'done';
  } catch {
    return true;
  }
}

export function finishWelcome() {
  try {
    localStorage.setItem(KEY, 'done');
  } catch {
    // Nothing to remember.
  }
}
