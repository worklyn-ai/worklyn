import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DataInUseError, lockData } from './data-lock.js';

const folder = () => mkdtempSync(join(tmpdir(), 'worklyn-lock-'));

it('lets one server use a data folder at a time (D242)', async () => {
  const dir = folder();
  const release = await lockData(dir);
  await expect(lockData(dir, 0)).rejects.toThrow(DataInUseError);
  // Another folder is another Worklyn.
  (await lockData(folder(), 0))();
  // It waits a moment for one that is stopping.
  setTimeout(release, 300);
  (await lockData(dir))();
});

it('is free again when the other one crashed (D242)', async () => {
  const dir = folder();
  const other = spawn(
    process.execPath,
    [
      '-e',
      `const { DatabaseSync } = require('node:sqlite');
       globalThis.db = new DatabaseSync(process.argv[1]); db.exec('BEGIN EXCLUSIVE');
       console.log('held'); setInterval(() => {}, 1000);`,
      join(dir, 'server.lock'),
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  await once(other.stdout, 'data');
  await expect(lockData(dir, 0)).rejects.toThrow(DataInUseError);
  other.kill('SIGKILL');
  await once(other, 'exit');
  (await lockData(dir))();
});
