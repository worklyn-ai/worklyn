import { existsSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { dirname, isAbsolute, join, parse, resolve } from 'node:path';
import type { FolderListing } from '@worklyn/shared';

/* ---------- Folder browser (D79, D128) ---------- */

/** Why a folder can't be listed: 400 not there, 403 not readable. */
export class FolderError extends Error {
  constructor(
    readonly status: 400 | 403,
    message: string,
  ) {
    super(message);
  }
}

/** A git repository: a work tree (.git inside) or a bare repo (HEAD + objects). */
export function isGitRepo(folder: string): boolean {
  return (
    existsSync(join(folder, '.git')) ||
    (existsSync(join(folder, 'HEAD')) && existsSync(join(folder, 'objects')))
  );
}

/**
 * Where browsing starts: the home folder and, on Windows, each drive. In our Docker image (D238),
 * the projects folder in the volume (anything outside it is gone after an update) and the
 * folders shared from the computer, if any.
 */
function topLevel(): FolderListing['folders'] {
  if (process.env.WORKLYN_DOCKER && process.env.WORKLYN_DATA_DIR) {
    const projects = join(process.env.WORKLYN_DATA_DIR, 'projects');
    return [
      { name: `Projects (${projects})`, path: projects, isGitRepo: false },
      ...(existsSync('/projects')
        ? [{ name: 'Shared from your computer (/projects)', path: '/projects', isGitRepo: false }]
        : []),
      { name: '/', path: '/', isGitRepo: false },
    ];
  }
  const home = homedir();
  const out = [{ name: `Home (${home})`, path: home, isGitRepo: false }];
  if (process.platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drive = `${letter}:\\`;
      if (existsSync(drive)) out.push({ name: `${letter}:`, path: drive, isGitRepo: false });
    }
  } else {
    out.push({ name: '/', path: '/', isGitRepo: false });
  }
  return out;
}

/**
 * Lists the folders in a folder on this computer, so people can pick a project folder instead
 * of typing its path. Names only: no file contents, hidden folders skipped.
 */
export async function listFolders(input: string | null): Promise<FolderListing> {
  const host = hostname();
  if (!input) return { path: null, parent: null, host, isGitRepo: false, folders: topLevel() };
  const folder = resolve(input);
  if (!isAbsolute(folder) || !existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new FolderError(400, 'That folder does not exist on this computer');
  }
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => {
    throw new FolderError(403, 'That folder cannot be opened');
  });
  const folders = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'))
    .map((e) => ({ name: e.name, path: join(folder, e.name), isGitRepo: false }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    .slice(0, 500)
    .map((f) => ({ ...f, isGitRepo: isGitRepo(f.path) }));
  const root = parse(folder).root;
  return {
    path: folder,
    parent: folder === root ? null : dirname(folder),
    host,
    isGitRepo: isGitRepo(folder),
    folders,
  };
}
