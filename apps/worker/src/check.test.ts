import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RuntimeEvent } from '@worklyn/shared';
import { runCheck } from './check.js';

const node = JSON.stringify(process.execPath);

function check(command: string, timeoutMs = 30_000) {
  const events: RuntimeEvent[] = [];
  const controller = new AbortController();
  const done = runCheck({
    command,
    cwd: mkdtempSync(join(tmpdir(), 'worklyn-check-')),
    timeoutMs,
    background: true,
    signal: controller.signal,
    emit: (e) => events.push(e),
  });
  return { events, done, controller };
}

describe('automation checks (D110)', () => {
  it('passes when the command exits with 0', async () => {
    const { events, done } = check(`${node} -e "console.log('all good')"`);
    const result = await done;
    expect(result).toMatchObject({ status: 'succeeded', reason: null });
    expect(result.output).toContain('all good');
    const log = events.flatMap((e) => (e.type === 'log' ? [e.text] : [])).join('\n');
    expect(log).toContain('all good');
    expect(log).toMatch(/Passed in \d+s/);
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: true });
  });

  it('fails with the end of the output when the command fails', async () => {
    const { events, done } = check(`${node} -e "console.error('3 tests failed');process.exit(3)"`);
    const result = await done;
    expect(result.status).toBe('failed');
    expect(result.reason).toContain('exit code 3');
    expect(result.output).toContain('3 tests failed');
    const last = events.at(-1);
    expect(last).toMatchObject({ type: 'done', ok: false });
    expect(last?.type === 'done' && last.summary).toContain('3 tests failed');
  });

  it('stops a command that runs past its time limit, and when cancelled', async () => {
    const slow = `${node} -e "setTimeout(() => {}, 60000)"`;
    const timedOut = await check(slow, 300).done;
    expect(timedOut).toMatchObject({ status: 'failed' });
    expect(timedOut.reason).toContain('stopped after');

    const run = check(slow);
    setTimeout(() => run.controller.abort(), 200);
    expect((await run.done).status).toBe('cancelled');
    expect(run.events.some((e) => e.type === 'done')).toBe(false);
  });
});

describe('checks run in a POSIX shell, Git Bash on Windows (D171)', () => {
  it('runs shell syntax such as { …; }, $(…), [ … ] and grep', async () => {
    const { done } = check(
      `{ [ -n "$(echo ready)" ] && echo "branch main" | grep -qE 'main( |$)'; } && echo passed`,
    );
    const result = await done;
    expect(result).toMatchObject({ status: 'succeeded' });
    expect(result.output).toContain('passed');
  });

  it('fails with the command and its exit code when the shell command fails', async () => {
    const result = await check(`[ -n "" ] || exit 7`).done;
    expect(result.status).toBe('failed');
    expect(result.reason).toContain('failed with exit code 7');
  });
});

describe('a git fetch inside a check (D171)', () => {
  it('explains that Worklyn already fetched when git asks for a sign-in', async () => {
    const result = await check(
      `echo "fatal: could not read Username for 'http://127.0.0.1:5690': No such file" >&2; exit 128`,
    ).done;
    expect(result.reason).toContain('leave out git fetch');
  });
});
