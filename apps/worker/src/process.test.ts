import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { killTree, treesEnded } from './process.js';

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('ending what an agent started (D256)', () => {
  it('has ended the children too once it is waited for', async () => {
    const inner = 'setInterval(()=>{},1000)';
    const outer = `const c=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(inner)}]);console.log(c.pid);setInterval(()=>{},1000)`;
    const parent = spawn(process.execPath, ['-e', outer], {
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const [said] = (await once(parent.stdout, 'data')) as [Buffer];
    const child = Number(said.toString());
    expect(alive(child)).toBe(true);
    killTree(parent.pid!);
    await treesEnded();
    // A signal takes a moment on Linux and macOS.
    for (let i = 0; i < 50 && alive(child); i += 1) await new Promise((r) => setTimeout(r, 20));
    expect(alive(child)).toBe(false);
  });
});
