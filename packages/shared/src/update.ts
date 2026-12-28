/* ---------- Is there a newer Worklyn? (D188) ---------- */

/** npm's record of the newest published Worklyn. */
export const NPM_LATEST_URL = 'https://registry.npmjs.org/worklyn/latest';

/** Worklyn in the Microsoft Store, and what Microsoft's public catalog says about it (D240). */
export const STORE_PAGE = 'https://apps.microsoft.com/detail/9PNKF557VF72';
export const STORE_LATEST_URL =
  'https://displaycatalog.mp.microsoft.com/v7.0/products/9PNKF557VF72?market=US&languages=en-us&fieldsTemplate=InstallAgent';

/** Every installer of the newest release. */
export const RELEASE_PAGE = 'https://github.com/worklyn-ai/worklyn/releases/latest';

/** The command that always runs the newest Worklyn (npx otherwise reuses its saved copy). */
export const LATEST_COMMAND = 'npx worklyn@latest';

function parse(version: string): { nums: number[]; pre: boolean } | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version.trim());
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: Boolean(m[4]) } : null;
}

/** True when `candidate` is a later release than `current` (x.y.z; a pre-release counts lower). */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a.nums[i] !== b.nums[i]) return a.nums[i]! > b.nums[i]!;
  }
  return b.pre && !a.pre;
}

/**
 * The newest version the Store has, from its catalog's answer, or null. The Store wants a first
 * number above 0, so 0.4.6 is 1.4.6.0 there (scripts/store.mjs).
 */
export function storeVersion(catalog: string): string | null {
  let newest: string | null = null;
  for (const [, major, minor, patch] of catalog.matchAll(
    /"PackageFullName":\s*"HunSocheat\.Worklyn_(\d+)\.(\d+)\.(\d+)\.\d+_/g,
  )) {
    const version = `${Number(major) - 1}.${minor}.${patch}`;
    if (!newest || isNewerVersion(version, newest)) newest = version;
  }
  return newest;
}

export type InstallKind =
  'npx' | 'global' | 'source' | 'app' | 'store' | 'linux' | 'mac' | 'docker';

/**
 * How this Worklyn was started: by the desktop app or in our Docker image, which say so in the
 * environment, else from the path of the script that runs it.
 */
export function installKind(
  script: string,
  env: Record<string, string | undefined> = {},
): InstallKind {
  if (env.WORKLYN_DESKTOP === 'store') return 'store';
  if (env.WORKLYN_DESKTOP === 'linux') return 'linux';
  if (env.WORKLYN_DESKTOP === 'mac') return 'mac';
  if (env.WORKLYN_DESKTOP) return 'app';
  if (env.WORKLYN_DOCKER) return 'docker';
  const parts = script.split(/[\\/]/);
  if (parts.includes('_npx')) return 'npx';
  if (parts.includes('node_modules')) return 'global';
  return 'source';
}

/** The page that has the update, for the apps people install by hand; the rest use a command. */
export function updatePage(kind: InstallKind): string | null {
  if (kind === 'store') return STORE_PAGE;
  return kind === 'app' || kind === 'linux' || kind === 'mac' ? RELEASE_PAGE : null;
}

/**
 * How to update, for how it was started: npx keeps a saved copy and only fetches the newest
 * with @latest, a global install is updated with npm, a copy built from source with git.
 */
export function updateSteps(kind: InstallKind): string {
  if (kind === 'app')
    return 'download the newest Windows installer from github.com/worklyn-ai/worklyn/releases and open it';
  if (kind === 'linux')
    return 'download the newest .deb or AppImage from github.com/worklyn-ai/worklyn/releases and open it';
  if (kind === 'mac')
    return 'download the newest .dmg from github.com/worklyn-ai/worklyn/releases, open it, and drag Worklyn to Applications again';
  if (kind === 'store') return 'the Microsoft Store updates it, or open the Store and get updates';
  if (kind === 'docker')
    return 'pull the newest image, then remove the container and start it again with the same volume (docker compose pull, then docker compose up -d)';
  return kind === 'npx'
    ? `${LATEST_COMMAND} stop, then ${LATEST_COMMAND}`
    : kind === 'global'
      ? 'npm install -g worklyn@latest, then worklyn stop and worklyn'
      : 'git pull, pnpm install and pnpm build, then start Worklyn again';
}
