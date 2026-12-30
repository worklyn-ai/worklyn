import { spawn } from 'node:child_process';
import type { RuntimeEvent } from '@worklyn/shared';
import { lowerPriority } from './agent-process.js';
import { agentEnv } from './agent-env.js';
import { findGitBash } from './find-bash.js';
import { killTree } from './process.js';

/** "1 minute", "5 minutes". */
export const minutes = (ms: number) => {
  const n = Math.round(ms / 60_000);
  return `${n} minute${n === 1 ? '' : 's'}`;
};

/** Output kept for the run's summary (the end is where failures are). */
const TAIL_CHARS = 6000;
/** Lines shown live in the run log before the rest is only counted. */
const LIVE_LINES = 400;
const FLUSH_MS = 400;

export interface CheckResult {
  status: 'succeeded' | 'failed' | 'cancelled';
  reason: string | null;
  /** The last part of the output. */
  output: string;
  /** Null when it was stopped or could not start. */
  exitCode: number | null;
}

/**
 * An automation's check (D110): run one command in the checkout, without an AI, and pass when
 * it exits with 0. It runs through a POSIX shell (so "pnpm install && pnpm test" and $(…) work):
 * Git Bash on Windows (D171), else the machine's shell,
 * with the same cleaned environment as agents (no Worklyn tokens or secrets), at lower
 * priority when asked, and is stopped after the time limit. Only workspace owners can set the
 * command (checked by the server).
 */
export function runCheck(opts: {
  command: string;
  cwd: string;
  timeoutMs: number;
  background: boolean;
  signal: AbortSignal;
  emit: (event: RuntimeEvent) => void;
  /** The project's secrets (D147), e.g. for a private package registry. */
  env?: Record<string, string>;
  /** Part of a bigger run (D262): its result must not replace the agent's report. */
  quiet?: boolean;
}): Promise<CheckResult> {
  const started = Date.now();
  opts.emit({ type: 'log', level: 'info', text: `Running: ${opts.command}` });
  const bash = findGitBash();
  return new Promise((resolve) => {
    const child = spawn(bash ?? opts.command, bash ? ['-c', opts.command] : [], {
      cwd: opts.cwd,
      shell: !bash,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: agentEnv(process.env, { ...opts.env, CI: '1', FORCE_COLOR: '0' }),
    });
    if (opts.background) lowerPriority(child.pid);

    let tail = '';
    let partial = '';
    let pending: string[] = [];
    let shown = 0;
    let hidden = 0;
    let flushTimer: NodeJS.Timeout | undefined;
    const flush = () => {
      flushTimer = undefined;
      if (pending.length) {
        opts.emit({ type: 'log', level: 'info', text: pending.join('\n') });
        pending = [];
      }
    };
    const take = (chunk: Buffer) => {
      const text = chunk.toString();
      tail = (tail + text).slice(-TAIL_CHARS);
      const lines = (partial + text).split(/\r?\n/);
      partial = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        if (shown >= LIVE_LINES) {
          hidden++;
          continue;
        }
        shown++;
        pending.push(line.slice(0, 500));
      }
      flushTimer ??= setTimeout(flush, FLUSH_MS);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);

    let settled = false;
    let stopped: 'timeout' | 'cancelled' | null = null;
    const finish = (result: Omit<CheckResult, 'exitCode'>, exitCode: number | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(flushTimer);
      if (partial.trim() && shown < LIVE_LINES) pending.push(partial.slice(0, 500));
      flush();
      if (hidden) opts.emit({ type: 'log', level: 'info', text: `… ${hidden} more lines` });
      opts.signal.removeEventListener('abort', onAbort);
      const output = tail.trim();
      if (result.status !== 'cancelled' && !opts.quiet) {
        opts.emit({
          type: 'done',
          ok: result.status === 'succeeded',
          summary: output ? `\`\`\`text\n${output.slice(-3000)}\n\`\`\`` : '(no output)',
          turns: null,
          costUsd: null,
          tokensIn: null,
          tokensOut: null,
        });
      }
      resolve({ ...result, output, exitCode });
    };
    const stop = (why: 'timeout' | 'cancelled') => {
      stopped = why;
      if (child.pid) killTree(child.pid);
    };
    const timer = setTimeout(() => stop('timeout'), opts.timeoutMs);
    const onAbort = () => stop('cancelled');
    if (opts.signal.aborted) onAbort();
    opts.signal.addEventListener('abort', onAbort);

    child.on('error', (err) =>
      finish({ status: 'failed', reason: `Could not run the check: ${err.message}`, output: '' }),
    );
    child.on('close', (code) => {
      const secs = Math.round((Date.now() - started) / 1000);
      if (stopped === 'cancelled') return finish({ status: 'cancelled', reason: null, output: '' });
      if (stopped === 'timeout') {
        return finish({
          status: 'failed',
          reason: `The check was stopped after ${minutes(opts.timeoutMs)}`,
          output: '',
        });
      }
      opts.emit({
        type: 'log',
        level: code === 0 ? 'info' : 'warn',
        text:
          code === 0 ? `Passed in ${secs}s` : `Failed with exit code ${code ?? '?'} after ${secs}s`,
      });
      finish(
        code === 0
          ? { status: 'succeeded', reason: null, output: '' }
          : {
              status: 'failed',
              reason: `"${opts.command}" failed with exit code ${code ?? '?'}${
                // cmd.exe can't run shell syntax such as { … } or $(…).
                !bash && process.platform === 'win32'
                  ? '. It ran in cmd.exe: install Git for Windows so checks run in Git Bash.'
                  : ''
              }${
                // The checkout's origin is Worklyn's copy, and checks carry no Worklyn sign-in.
                /could not read Username for 'https?:/.test(tail)
                  ? ". Worklyn fetches the project just before every check, so leave out git fetch or git pull: a check has no sign-in for Worklyn's copy of the project."
                  : ''
              }`,
              output: '',
            },
        code,
      );
    });
  });
}
