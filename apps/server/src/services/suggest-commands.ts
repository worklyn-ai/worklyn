import { posix } from 'node:path';
import type { ProjectScripts } from '@worklyn/shared';

/*
 * A project without a worklyn.json (D262): the setup and test commands its own files point to,
 * for an owner to look at, change and approve. Nothing runs before that.
 */

/** Folders of a repository that hold no app of their own. */
const SKIP = /^(\.|node_modules|vendor|docs?|examples?|scripts|dist|build)/i;
const MAX_APPS = 4;

type Found = { setup?: string; test?: string } | null;

const JS_LOCKS = [
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile', 'pnpm test'],
  ['yarn.lock', 'yarn install --frozen-lockfile', 'yarn test'],
  ['bun.lock', 'bun install --frozen-lockfile', 'bun run test'],
  ['bun.lockb', 'bun install --frozen-lockfile', 'bun run test'],
  ['package-lock.json', 'npm ci', 'npm test'],
] as const;

async function commandsIn(
  dir: string,
  has: (file: string) => boolean,
  read: (file: string) => Promise<string>,
): Promise<Found> {
  const at = (f: string) => (dir ? posix.join(dir, f) : f);
  if (has(at('package.json'))) {
    let test: string | undefined;
    let packages: boolean;
    try {
      const json = JSON.parse(await read(at('package.json'))) as {
        scripts?: { test?: unknown };
        dependencies?: object;
        devDependencies?: object;
        workspaces?: unknown;
      };
      packages =
        !!json.workspaces ||
        Object.keys({ ...json.dependencies, ...json.devDependencies }).length > 0;
      if (typeof json.scripts?.test === 'string') test = json.scripts.test;
    } catch {
      return null;
    }
    // What "npm init" writes when there are no tests; a watcher never ends.
    if (!test || /no test specified/i.test(test) || /--watch(?!=false|All=false)/.test(test)) {
      return null;
    }
    const lock = JS_LOCKS.find(([file]) => has(at(file)));
    if (lock) return { setup: lock[1], test: lock[2] };
    // A lockfile it doesn't have must not appear among the agent's changes.
    return { ...(packages && { setup: 'npm install --no-package-lock' }), test: 'npm test' };
  }
  // Their test commands fetch what they need themselves.
  if (has(at('gradlew'))) return { test: 'sh ./gradlew test' };
  if (has(at('mvnw'))) return { test: 'sh ./mvnw -q test' };
  if (has(at('pom.xml'))) return { test: 'mvn -q test' };
  if (has(at('go.mod'))) return { test: 'go test ./...' };
  if (has(at('Cargo.toml'))) return { test: 'cargo test' };
  if (has(at('pubspec.yaml'))) {
    const flutter = /^\s*flutter:/m.test(await read(at('pubspec.yaml')).catch(() => ''));
    return flutter
      ? { setup: 'flutter pub get', test: 'flutter test' }
      : { setup: 'dart pub get', test: 'dart test' };
  }
  if (has(at('artisan'))) return { setup: 'composer install', test: 'php artisan test' };
  return null;
}

/** The commands a repository's files point to; null when nothing is sure enough. */
export async function suggestCommands(
  files: string[],
  read: (file: string) => Promise<string>,
): Promise<ProjectScripts | null> {
  const known = new Set(files);
  const has = (f: string) => known.has(f);
  const root = await commandsIn('', has, read);
  if (root) return root;
  // Several apps side by side ("backend", "web"): each in its own folder, one after another.
  const dirs = [...new Set(files.filter((f) => f.includes('/')).map((f) => f.split('/')[0]!))]
    .filter((d) => !SKIP.test(d) && /^[\w.-]+$/.test(d))
    .sort();
  const parts: { setup: string[]; test: string[] } = { setup: [], test: [] };
  for (const dir of dirs) {
    if (parts.test.length >= MAX_APPS) break;
    const found = await commandsIn(dir, has, read);
    if (found?.setup) parts.setup.push(`(cd ${dir} && ${found.setup})`);
    if (found?.test) parts.test.push(`(cd ${dir} && ${found.test})`);
  }
  if (!parts.test.length) return null;
  return {
    ...(parts.setup.length && { setup: parts.setup.join(' && ') }),
    test: parts.test.join(' && '),
  };
}
