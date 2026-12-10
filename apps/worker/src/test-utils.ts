import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { git } from './git.js';

export const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('./test-fixtures/fake-claude.mjs', import.meta.url)),
];

/** A throwaway "remote" repo with one commit on main, addressed by a file:// URL. */
export async function createRemoteRepo(): Promise<{ dir: string; url: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  await git(dir, ['init', '--quiet', '-b', 'main']);
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  await git(dir, ['add', '-A']);
  await git(dir, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init']);
  return { dir, url: pathToFileURL(dir).href };
}
