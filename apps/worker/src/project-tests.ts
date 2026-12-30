import type { FileChange, RuntimeEvent, TestRun } from '@worklyn/shared';
import { runCheck } from './check.js';
import { git } from './git.js';

/*
 * The project's tests after an agent's work (D262). An agent that says "it works" may be wrong:
 * the project's approved test command decides. It costs no AI; only a failure does, because the
 * same agent then gets the output to repair it.
 */

/** How often the agent may repair what the tests found. */
export const MAX_TEST_FIXES = 2;
const TEST_TIMEOUT_MS = 15 * 60_000;
/** Less time than this left of the run's own limit: the work is kept, the tests don't start. */
const MIN_LEFT_MS = 60_000;
const OUTPUT_CHARS = 4000;

/** Changes that no test can fail on. Not .txt: requirements.txt and CMakeLists.txt are code. */
const ONLY_TEXT = /\.(md|mdx|rst|adoc)$/i;
export const worthTesting = (changes: FileChange[]) => changes.some((c) => !ONLY_TEXT.test(c.path));

/** It stopped for a person (a key, a question): the work isn't finished, so nothing to test yet. */
export const waitsForPerson = (summary: string) =>
  /NEEDS SECRET:|```worklyn-proposal/.test(summary);

export interface TestOutcome {
  status: 'passed' | 'failed' | 'cancelled' | 'skipped';
  /** An agent can do something about it; not for a command that is missing or never ends. */
  repairable: boolean;
  run: TestRun | null;
}

export async function runProjectTests(opts: {
  command: string;
  cwd: string;
  signal: AbortSignal;
  emit: (event: RuntimeEvent) => void;
  env: Record<string, string>;
  fixes: number;
  /** When the run itself is stopped (D111); null = never. */
  endsAt: number | null;
}): Promise<TestOutcome> {
  const left = opts.endsAt === null ? Infinity : opts.endsAt - Date.now() - 15_000;
  if (left < MIN_LEFT_MS) {
    opts.emit({
      type: 'log',
      level: 'warn',
      text: "The project's tests were not run: this run's time limit is almost over",
    });
    return { status: 'skipped', repairable: false, run: null };
  }
  opts.emit({ type: 'log', level: 'info', text: "Running the project's tests (no AI used)" });
  const res = await runCheck({
    command: opts.command,
    cwd: opts.cwd,
    timeoutMs: Math.min(TEST_TIMEOUT_MS, left),
    // The computer stays usable while a whole test suite runs.
    background: true,
    signal: opts.signal,
    emit: opts.emit,
    env: opts.env,
    quiet: true,
  });
  await dropLeftovers(opts.cwd);
  if (res.status === 'cancelled') return { status: 'cancelled', repairable: false, run: null };
  const ok = res.status === 'succeeded';
  return {
    status: ok ? 'passed' : 'failed',
    // 126 and 127: the shell couldn't start the command. No code: it was stopped or never ran.
    repairable: !ok && res.exitCode !== null && res.exitCode !== 126 && res.exitCode !== 127,
    run: {
      ok,
      command: opts.command,
      reason: res.reason,
      output: ok ? '' : res.output.slice(-OUTPUT_CHARS),
      fixes: opts.fixes,
    },
  };
}

/**
 * Files the tests wrote (reports, changed snapshots) are not the agent's work, which is
 * committed by now: they must not reach the project. Ignored folders stay as they are.
 */
async function dropLeftovers(cwd: string) {
  await git(cwd, ['reset', '--hard', '--quiet']).catch(() => undefined);
  await git(cwd, ['clean', '-fdq']).catch(() => undefined);
}

/** What the agent is told when the tests fail. */
export function repairPrompt(run: TestRun): string {
  return `## The project's tests fail

Worklyn ran the project's tests after you finished, and they fail.

- Command: \`${run.command}\`
- ${run.reason ?? 'It failed'}

The end of the output:

\`\`\`text
${run.output || '(no output)'}
\`\`\`

Find out why and repair it. Fix the cause, not the sign of it: never delete, skip or weaken a test only to make it pass; change a test only when your task changed what it should expect. If a failure has nothing to do with your work (it was there before, or this computer lacks something it needs), leave it alone and say so. Worklyn runs the whole suite again when you finish, so run only what you need to be sure. End with one or two sentences: what was wrong, and what you changed.`;
}
