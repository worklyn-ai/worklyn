import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { AUTO_AI, DEFAULT_HARNESS, type Project, type ReferenceAddInput } from '@worklyn/shared';
import { git } from '@worklyn/worker';
import { HttpError } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, type Scope } from './context.js';
import { inspectRepo, localFolderOf, looksLikeLocalPath } from './local-repos.js';
import { assertNameFree, createProject } from './projects.js';

/*
 * Plain folders as reference projects (D163). Legacy code often isn't in git. Worklyn keeps
 * its own git copy of such a folder in its data folder: a bare repository whose files come
 * from the folder (git --work-tree), so nothing is ever written into the folder itself. The
 * copy is refreshed when work starts (at most once a minute), and from there it's read like
 * any other project: server mirror, then one read-only copy per machine.
 */

const IDENTITY = ['-c', 'user.name=Worklyn', '-c', 'user.email=worklyn@worklyn.local'];
/** Byte-exact copies on every system. */
const EXACT = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false'];
/** How often a plain folder is copied again at most (tests set it to 0). */
export const snapshotTiming = { refreshMs: 60_000 };
const SNAPSHOT_TIMEOUT_MS = 10 * 60_000;

/** What a snapshot leaves out, on top of the folder's own .gitignore files. */
const EXCLUDE = [
  '.git/',
  '.svn/',
  '.hg/',
  'node_modules/',
  'bower_components/',
  'vendor/bundle/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '*.pyc',
  'dist/',
  'build/',
  'out/',
  'target/',
  'bin/',
  'obj/',
  '.gradle/',
  '.idea/',
  '.vs/',
  '.next/',
  '.nuxt/',
  'coverage/',
  '*.log',
  '*.class',
  '*.jar',
  '*.war',
  '*.dll',
  '*.exe',
  '*.zip',
  '*.tar',
  '*.gz',
  '.env',
  '.env.*',
  '.DS_Store',
  'Thumbs.db',
];

const snapshotsRoot = (repos: ServerRepos) => join(dirname(repos.base), 'snapshots');

/** The bare repository behind a snapshot project, if this project is one. */
function snapshotOf(repos: ServerRepos, repoUrl: string): string | null {
  const dir = localFolderOf(repoUrl);
  if (!dir) return null;
  const root = resolve(snapshotsRoot(repos));
  return resolve(dir).startsWith(root) ? dir : null;
}

/** Copy the folder's current files into the snapshot; a commit only when something changed. */
async function takeSnapshot(gitDir: string, folder: string, first: boolean): Promise<boolean> {
  const at = ['--git-dir', gitDir, '--work-tree', folder];
  await git(folder, [...EXACT, ...at, 'add', '-A'], SNAPSHOT_TIMEOUT_MS);
  const changed = await git(folder, [...at, 'diff', '--cached', '--quiet'])
    .then(() => false)
    .catch(() => true);
  if (!changed && !first) return false;
  await git(
    folder,
    [
      ...EXACT,
      ...IDENTITY,
      ...at,
      'commit',
      '--quiet',
      '--allow-empty',
      '-m',
      first ? `Copy of ${folder}` : `Update from ${folder}`,
    ],
    SNAPSHOT_TIMEOUT_MS,
  );
  return true;
}

const refreshedAt = new Map<string, number>();
const refreshing = new Map<string, Promise<boolean>>();

/**
 * Bring a snapshot project up to date with its folder (at most once a minute; callers share
 * a refresh in progress). Other projects are left alone. A missing folder keeps the last copy.
 * True when the copy changed.
 */
export function refreshSnapshot(repos: ServerRepos, repoUrl: string): Promise<boolean> {
  const gitDir = snapshotOf(repos, repoUrl);
  if (!gitDir) return Promise.resolve(false);
  const last = refreshedAt.get(gitDir) ?? 0;
  if (Date.now() - last < snapshotTiming.refreshMs) return Promise.resolve(false);
  const running = refreshing.get(gitDir);
  if (running) return running;
  const job = (async () => {
    const folder = (
      await git(gitDir, ['config', '--get', 'worklyn.source']).catch(() => '')
    ).trim();
    const changed =
      folder && existsSync(folder) ? await takeSnapshot(gitDir, folder, false) : false;
    refreshedAt.set(gitDir, Date.now());
    return changed;
  })()
    .catch(() => false)
    .finally(() => refreshing.delete(gitDir));
  refreshing.set(gitDir, job);
  return job;
}

/** A folder that is a git repository on its own (not just somewhere inside one). */
async function isOwnRepository(folder: string): Promise<boolean> {
  const bare = (
    await git(folder, ['rev-parse', '--is-bare-repository'], 15_000).catch(() => '')
  ).trim();
  if (bare === 'true') return true;
  const top = (await git(folder, ['rev-parse', '--show-toplevel'], 15_000).catch(() => '')).trim();
  // By full real names: Windows may name the same folder briefly (RUNNER~1) or by a link.
  const real = (p: string) => {
    try {
      return realpathSync.native(p).toLowerCase();
    } catch {
      return resolve(p).toLowerCase();
    }
  };
  return !!top && real(top) === real(folder);
}

/**
 * Add a project to read (D163) from a git URL, a git repository folder, or any plain folder on
 * the Worklyn PC (through a snapshot). It never pushes: agents only read it.
 */
export async function addReferenceProject(
  repos: ServerRepos,
  scope: Scope,
  input: ReferenceAddInput,
): Promise<{ project: Project; copied: boolean }> {
  const name = input.name.trim();
  const source = input.source.trim().replace(/^"(.*)"$/, '$1');
  await assertNameFree(scope, name);
  let repoUrl = source;
  let copied = false;
  if (looksLikeLocalPath(source)) {
    if (!isAbsolute(source) || !existsSync(source) || !statSync(source).isDirectory()) {
      throw new HttpError(400, 'validation_error', 'That folder does not exist on the Worklyn PC', [
        { path: 'source', message: 'Folder not found on the PC that runs Worklyn' },
      ]);
    }
    if (!(await isOwnRepository(source))) {
      const gitDir = join(snapshotsRoot(repos), randomBytes(6).toString('hex'));
      mkdirSync(gitDir, { recursive: true });
      await git(gitDir, ['init', '--bare', '--quiet']);
      await git(gitDir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
      await git(gitDir, ['config', 'worklyn.source', resolve(source)]);
      writeFileSync(join(gitDir, 'info', 'exclude'), `${EXCLUDE.join('\n')}\n`);
      await takeSnapshot(gitDir, resolve(source), true);
      refreshedAt.set(gitDir, Date.now());
      repoUrl = gitDir;
      copied = true;
    }
  }
  const found = await inspectRepo(repoUrl);
  const project = await createProject(scope, {
    name,
    description: copied
      ? `Read-only copy of the folder ${resolve(source)}, refreshed when work starts.`
      : 'A project the agents read, read only.',
    repoUrl,
    defaultBranch: found.defaultBranch ?? 'main',
    pushPolicy: 'never',
    flowProjectId: null,
    harness: DEFAULT_HARNESS,
    ai: AUTO_AI,
    // Only for reading (D164): kept out of the places where work starts.
    referenceOnly: true,
  });
  await audit(
    scope,
    'project.reference_added',
    { type: 'project', id: project.id },
    { copied, source: copied ? resolve(source) : null },
  );
  return { project, copied };
}
