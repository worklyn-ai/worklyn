import {
  installKind,
  isNewerVersion,
  NPM_LATEST_URL,
  STORE_LATEST_URL,
  storeVersion,
  WORKLYN_VERSION,
} from '@worklyn/shared';

/*
 * Is a newer Worklyn out? (D188) One small request to npm's public registry, at most every six
 * hours, with nothing about this server in it. WORKLYN_UPDATE_CHECK=off turns it off; tests
 * never make it. The app from the Microsoft Store asks the Store instead (D240): a version gets
 * there later than npm, and until then there is nothing for its people to update to.
 */

const EVERY_MS = 6 * 60 * 60_000;
const TIMEOUT_MS = 4_000;

export function updateCheckOff(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.WORKLYN_UPDATE_CHECK ?? '').toLowerCase();
  return v === 'off' || v === 'false' || v === '0' || Boolean(env.VITEST);
}

let known: { at: number; latest: string | null } | null = null;
let running: Promise<string | null> | null = null;

async function ask(fetchImpl: typeof fetch): Promise<string | null> {
  const store = installKind(process.argv[1] ?? '', process.env) === 'store';
  const res = await fetchImpl(store ? STORE_LATEST_URL : NPM_LATEST_URL, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return null;
  if (store) return storeVersion(await res.text());
  const { version } = (await res.json()) as { version?: unknown };
  return typeof version === 'string' ? version : null;
}

/** The newest version people can get, or null when unknown (offline, turned off, or no answer). */
export function latestRelease(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (updateCheckOff()) return Promise.resolve(null);
  if (known && Date.now() - known.at < EVERY_MS) return Promise.resolve(known.latest);
  running ??= (async () => {
    try {
      const latest = await ask(fetchImpl);
      known = { at: Date.now(), latest };
      return latest;
    } catch {
      // Offline or blocked: try again in six hours, and say nothing meanwhile.
      known = { at: Date.now(), latest: known?.latest ?? null };
      return known.latest;
    } finally {
      running = null;
    }
  })();
  return running;
}

/** The newer version people should move to, or null when this one is the newest known. */
export async function availableUpdate(fetchImpl?: typeof fetch): Promise<string | null> {
  const latest = await latestRelease(fetchImpl);
  return latest && isNewerVersion(latest, WORKLYN_VERSION) ? latest : null;
}

/** Without waiting: what is known now (a check starts in the background when it's due). */
export function knownUpdate(): string | null {
  void latestRelease();
  const latest = known?.latest ?? null;
  return latest && isNewerVersion(latest, WORKLYN_VERSION) ? latest : null;
}

/** For tests: forget what was learned. */
export function resetUpdateCheck() {
  known = null;
  running = null;
}
