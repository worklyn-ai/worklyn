import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { FolderListing } from '@worklyn/shared';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FolderError, git, listFolders as listFoldersHere } from '@worklyn/worker';
import { HttpError } from '../http/errors.js';

/** A folder path typed by a person: C:\work\repo, D:/work/repo, \\server\share\repo or /home/me/repo. */
export function looksLikeLocalPath(input: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(input) || input.startsWith('\\\\') || input.startsWith('/');
}

/** The folder behind a file:// URL, or null for remote URLs. */
export function localFolderOf(repoUrl: string): string | null {
  if (!repoUrl.startsWith('file://')) return null;
  try {
    return fileURLToPath(repoUrl);
  } catch {
    return null;
  }
}

/**
 * Local projects (D67): a folder on the Worklyn PC becomes a file:// URL after checking that
 * it is a git repository. Remote URLs pass through unchanged.
 */
export async function normalizeRepoUrl(input: string): Promise<string> {
  const value = input.trim();
  if (!looksLikeLocalPath(value) && !value.startsWith('file://')) return value;
  const folder = value.startsWith('file://') ? localFolderOf(value) : value;
  if (!folder || !isAbsolute(folder) || !existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new HttpError(400, 'invalid', 'That folder does not exist on the Worklyn PC', [
      { path: 'repoUrl', message: 'Folder not found on the PC that runs Worklyn' },
    ]);
  }
  // A bare repository (no working folder) is used as it is.
  const bare = (
    await git(folder, ['rev-parse', '--is-bare-repository'], 15_000).catch(() => '')
  ).trim();
  if (bare === 'true') return pathToFileURL(folder).href;
  let top: string;
  try {
    top = (await git(folder, ['rev-parse', '--show-toplevel'], 15_000)).trim();
  } catch {
    throw new HttpError(400, 'invalid', 'That folder is not a git repository', [
      { path: 'repoUrl', message: 'Not a git repository (run git init or clone it first)' },
    ]);
  }
  return pathToFileURL(top).href;
}

export interface RepoInspection {
  /** The URL Worklyn will store (folders become file:// URLs). */
  repoUrl: string;
  local: boolean;
  /** Folder on the Worklyn PC for local projects. */
  folder: string | null;
  /** The local repo's "origin" remote (where pull requests go), if any. */
  upstreamUrl: string | null;
  /** Branch to suggest: the folder's current branch, or the remote's default. */
  defaultBranch: string | null;
  branches: string[];
}

/** Look at a repository before adding it, to fill in the form (D67). */
export async function inspectRepo(input: string): Promise<RepoInspection> {
  const repoUrl = await normalizeRepoUrl(input);
  const folder = localFolderOf(repoUrl);
  if (folder) {
    const current = (
      await git(folder, ['branch', '--show-current'], 15_000).catch(() => '')
    ).trim();
    const branches = (
      await git(folder, ['branch', '--format=%(refname:short)'], 15_000).catch(() => '')
    )
      .split('\n')
      .map((b) => b.trim())
      .filter(Boolean);
    const upstream = (
      await git(folder, ['remote', 'get-url', 'origin'], 15_000).catch(() => '')
    ).trim();
    return {
      repoUrl,
      local: true,
      folder,
      upstreamUrl: upstream || null,
      defaultBranch: current || branches[0] || null,
      branches,
    };
  }
  // Remote: ask for its default branch without cloning (uses this PC's git credentials).
  const out = await git(
    process.cwd(),
    ['ls-remote', '--symref', '--', repoUrl, 'HEAD'],
    30_000,
  ).catch(() => '');
  const head = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(out)?.[1] ?? null;
  return {
    repoUrl,
    local: false,
    folder: null,
    upstreamUrl: null,
    defaultBranch: head,
    branches: [],
  };
}

/** Where pull requests for a project go: the local folder's origin, or the project URL. */
export async function upstreamOf(repoUrl: string): Promise<string> {
  const folder = localFolderOf(repoUrl);
  if (!folder) return repoUrl;
  const origin = (
    await git(folder, ['remote', 'get-url', 'origin'], 15_000).catch(() => '')
  ).trim();
  return origin || repoUrl;
}

/* ---------- Folder browser (D79) ---------- */

/**
 * Lists the folders in a folder on the Worklyn PC (owners only), so people can pick a local
 * project instead of typing its path. The same listing a worker gives for its own computer
 * (D128).
 */
export async function listFolders(input: string | null): Promise<FolderListing> {
  try {
    return await listFoldersHere(input);
  } catch (err) {
    if (err instanceof FolderError) {
      throw new HttpError(
        err.status,
        err.status === 400 ? 'invalid' : 'forbidden',
        err.status === 400
          ? 'That folder does not exist on the Worklyn PC'
          : 'Worklyn cannot open that folder',
      );
    }
    throw err;
  }
}
