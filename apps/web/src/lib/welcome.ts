/** The first look around (D190): shown once per browser, after creating or joining a workspace. */
const KEY = 'worklyn-welcome';

/** Ask for the walk-through on the next screen. */
export function queueWelcome() {
  try {
    localStorage.setItem(KEY, 'pending');
  } catch {
    // Storage blocked: no walk-through.
  }
}

export function welcomePending(): boolean {
  try {
    return localStorage.getItem(KEY) === 'pending';
  } catch {
    return false;
  }
}

export function finishWelcome() {
  try {
    localStorage.setItem(KEY, 'done');
  } catch {
    // Nothing to remember.
  }
}
