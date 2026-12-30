import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ENGINES,
  type Assignment,
  type EngineId,
  type FileChange,
  type RuntimeEvent,
  type TestRun,
  READ_ONLY_TOOLS,
} from '@worklyn/shared';
import {
  attachedFiles,
  buildPrompt,
  readProjectInstructions,
  withProjectInstructions,
} from './claude.js';
import { runAgent } from './engines.js';
import {
  baseRefFor,
  branchChanges,
  checkoutBranch,
  commitAll,
  filesWithConflictMarkers,
  git,
  hasUnsavedWork,
  listWorktrees,
  mergeIntoGoal,
  prepareChatCheckout,
  prepareRepo,
  prepareTaskCheckout,
  pushBranch,
  pushBranchToOrigin,
  releaseTaskCheckout,
  secureLeftoverWork,
  type Leftover,
  shipGoal,
  syncWithBranch,
  withRepoLock,
  type MergeOutcome,
} from './git.js';
import { minutes, runCheck } from './check.js';
import {
  MAX_TEST_FIXES,
  repairPrompt,
  runProjectTests,
  waitsForPerson,
  worthTesting,
} from './project-tests.js';
import { withRepair } from './results.js';
import { addFlowMcp, addHttpMcp, prepareHarness, type HarnessSetup } from './harness.js';
import { buildProjectMap } from './project-map.js';
import { prepareReferences, type ReadyReference } from './references.js';

export interface RunnerDeps {
  dataDir: string;
  /** How to start Claude Code (tests and older callers); engineCommands wins. */
  claudeCommand?: string[];
  /** How to start each coding AI (D96). */
  engineCommands?: Partial<Record<EngineId, string[]>>;
  /** Where workers fetch projects from: the server's git mirror (D47). */
  repoUrlFor: (projectId: string) => string;
  /** The server's base URL, for endpoints it serves to agents (Flow, D75). */
  serverBase?: string;
  /** Waits between attempts to publish work while the server is unreachable (D94). */
  pushRetryMs?: number[];
}

/** Live answer text for read-only runs (D95); absent when it can't be shown. */
export type PartialSink = (text: string) => void;

export interface RunOutcome {
  status: 'succeeded' | 'failed' | 'cancelled';
  reason: string | null;
  headSha: string | null;
  changes: FileChange[];
  /** The project's tests after the work (D262); absent or null = not run. */
  tests?: TestRun | null | undefined;
}

const short = (id: string) => id.replace(/-/g, '').slice(0, 12);

/** Commit text for an agent's work; credits who asked for it (D66) and who handles it now (D213). */
export function commitMessage(
  a: Pick<Assignment, 'title' | 'taskId' | 'attempt' | 'requestedBy'> &
    Partial<Pick<Assignment, 'handledBy'>>,
): string {
  const clean = (s: string) => s.replace(/[\r\n<>]/g, ' ').trim();
  const lines = [clean(a.title), '', `Worklyn task ${a.taskId}, attempt ${a.attempt}`];
  const credit = [a.requestedBy, a.handledBy].filter((p) => !!p?.email);
  if (credit.length) {
    lines.push('', ...credit.map((p) => `Co-authored-by: ${clean(p!.name)} <${clean(p!.email)}>`));
  }
  return lines.join('\n');
}

/** The command that starts an AI on this machine. */
const commandFor = (deps: RunnerDeps, engine: EngineId): string[] =>
  deps.engineCommands?.[engine] ??
  (engine === 'claude' && deps.claudeCommand ? deps.claudeCommand : [ENGINES[engine].command]);

/** Execute one assignment end to end: repo → worktree → the AI agent → commit → diff. */
/** How long a project's setup command may run (D144). */
const SETUP_TIMEOUT_MS = 20 * 60_000;

/** The AIs that can go on in an earlier session. */
const RESUMES = new Set<EngineId>(['claude', 'codex', 'gemini']);

/** The reason a run is stopped with to save its work first (D139). */
export const SAVE_AND_STOP = 'save-and-stop';

export async function runAssignment(
  a: Assignment,
  deps: RunnerDeps,
  emit: (event: RuntimeEvent) => void,
  cancelled: AbortSignal,
  onPartial?: PartialSink,
): Promise<RunOutcome> {
  // The project's secrets (D147) never reach the log or the server's copy of events.
  emit = redactingEmit(emit, a.secrets);
  // An automation's agent run stops at its time limit (D111): stopped like a cancel, but
  // reported as a failure that says why.
  const limit = new AbortController();
  // The reason (e.g. save first, D139) travels with the stop.
  const stop = () => limit.abort(cancelled.aborted ? cancelled.reason : undefined);
  if (cancelled.aborted) stop();
  cancelled.addEventListener('abort', stop);
  let timedOut = false;
  const endsAt = a.timeLimitMs ? Date.now() + a.timeLimitMs : null;
  const timer = a.timeLimitMs
    ? setTimeout(() => {
        timedOut = true;
        emit({
          type: 'log',
          level: 'warn',
          text: `Stopping: it reached its time limit of ${Math.round(a.timeLimitMs! / 60_000)} minutes`,
        });
        stop();
      }, a.timeLimitMs)
    : undefined;
  const signal = limit.signal;
  try {
    const outcome = await runAll();
    if (timedOut && !cancelled.aborted && outcome.status === 'cancelled') {
      return {
        ...outcome,
        status: 'failed',
        reason: `Stopped after ${minutes(a.timeLimitMs!)}, its time limit`,
      };
    }
    return outcome;
  } finally {
    clearTimeout(timer);
    cancelled.removeEventListener('abort', stop);
  }

  async function runAll(): Promise<RunOutcome> {
    const repo = join(deps.dataDir, 'repos', short(a.project.id));
    const engine = a.agent.engine;
    // Repo skills, sub-agents and plugins are Claude Code's; other AIs get the MCP servers (D96).
    const claudeHarness = engine === 'claude';
    // A chat answer only reads: it borrows a ready checkout of the project instead of making
    // a new worktree each time (D95).
    const chatSlot = a.readOnly ? takeChatSlot(a.project.id) : null;
    try {
      return await runIn(
        chatSlot ? join(deps.dataDir, 'chat', `${short(a.project.id)}-${chatSlot.n}`) : null,
      );
    } finally {
      chatSlot?.release();
    }

    async function runIn(chatCheckout: string | null): Promise<RunOutcome> {
      const runDir = join(deps.dataDir, 'runs', short(a.executionId));
      const fail = (reason: string): RunOutcome => ({
        status: 'failed',
        reason,
        headSha: null,
        changes: [],
      });
      const held: { slot: TaskSlot | null } = { slot: null };
      try {
        return await runInCheckout();
      } finally {
        held.slot?.release();
      }

      async function runInCheckout(): Promise<RunOutcome> {
        let worktree = chatCheckout ?? '';
        let changedLockfiles: string[];
        let setupFailed: string | null = null;
        let harness: HarnessSetup;
        let references: ReadyReference[] = [];
        try {
          emit({ type: 'log', level: 'info', text: 'Preparing repository…' });
          const ready = await withRepoLock(repo, async () => {
            await prepareRepo(repo, deps.repoUrlFor(a.project.id));
            if (chatCheckout) {
              await prepareChatCheckout(
                repo,
                chatCheckout,
                baseRefFor(a.project.defaultBranch, a.goalBranch),
              );
              return {
                salvaged: false,
                kept: null,
                reused: true,
                changedLockfiles: [] as string[],
              };
            }
            const legacy = await tidyOldWorktrees(deps.dataDir, repo, a.branch);
            held.slot = await takeTaskSlot(deps.dataDir, a.project.id, repo, a.branch);
            worktree = held.slot.path;
            const prepared = await prepareTaskCheckout({
              repo,
              path: worktree,
              branch: a.branch,
              defaultBranch: a.project.defaultBranch,
              goalBranch: a.goalBranch,
            });
            return {
              ...prepared,
              salvaged: prepared.salvaged || legacy.salvaged,
              kept: prepared.kept ?? legacy.kept,
            };
          });
          changedLockfiles = ready.changedLockfiles;
          // Marks the checkout as used, so storage cleanup (D151) keeps it.
          await utimes(worktree, new Date(), new Date()).catch(() => undefined);
          if (ready.salvaged) {
            emit({
              type: 'log',
              level: 'info',
              text: 'Saved the work an interrupted run left on this machine, and carried on from it',
            });
          }
          if (ready.kept) {
            emit({
              type: 'log',
              level: 'warn',
              text: `The work an interrupted run left could not be saved to the branch. Nothing was deleted: it is in ${ready.kept}`,
            });
          }
          emit({
            type: 'log',
            level: 'info',
            text: chatCheckout
              ? `Checkout ready: ${worktree}`
              : ready.reused
                ? `Reusing this machine's checkout, with its installed packages, on branch ${a.branch}: ${worktree}`
                : `Worktree ready on branch ${a.branch}: ${worktree}`,
          });
          // The project's approved setup (D144), on a new checkout or when dependencies changed:
          // done once here instead of by every agent, and then the agent doesn't redo it.
          const setup = !a.readOnly && !a.check ? a.scripts?.setup : undefined;
          if (setup && (!ready.reused || changedLockfiles.length)) {
            emit({
              type: 'log',
              level: 'info',
              text: 'Setting the project up (its approved setup command)',
            });
            const done = await runCheck({
              command: setup,
              cwd: worktree,
              timeoutMs: SETUP_TIMEOUT_MS,
              background: a.background,
              signal,
              emit,
              env: a.secrets,
            });
            if (done.status === 'cancelled') {
              return { status: 'cancelled', reason: null, headSha: null, changes: [] };
            }
            if (done.status === 'succeeded') {
              changedLockfiles = [];
            } else {
              setupFailed = done.reason ?? 'it failed';
              emit({
                type: 'log',
                level: 'warn',
                text: `Setup failed (${setupFailed}): the agent is told and can fix it`,
              });
            }
          }
          if (changedLockfiles.length) {
            emit({
              type: 'log',
              level: 'info',
              text: `Dependencies changed since this checkout was last used (${changedLockfiles.join(', ')}): the agent reinstalls them first`,
            });
          }
          // An automation's check (D110): a plain command, no AI, nothing committed.
          if (a.check) {
            const checked = await runCheck({
              command: a.check.command,
              cwd: worktree,
              timeoutMs: a.check.timeoutMs,
              background: a.background,
              signal,
              emit,
              env: a.secrets,
            });
            return { status: checked.status, reason: checked.reason, headSha: null, changes: [] };
          }
          await mkdir(runDir, { recursive: true });
          // Without the repo lock (D133): it only reads one file at a commit and writes into this
          // run's own folder, so it never waits behind other tasks' fetches and merges here.
          harness = await prepareHarness({
            harness: claudeHarness ? a.harness : { ...a.harness, plugins: [] },
            claudeOnly: !claudeHarness,
            repo,
            defaultBranch: a.project.defaultBranch,
            runDir,
            emit,
          });
          if (a.flow && deps.serverBase) {
            harness = await addFlowMcp(
              harness,
              runDir,
              `${deps.serverBase}${a.flow.path}`,
              a.flow.token,
            );
            emit({
              type: 'log',
              level: 'info',
              text: a.flow.write
                ? 'Flow tools on (can write, as the requester)'
                : 'Flow tools on (read-only)',
            });
          }
          // Connected services (D92), each served by Worklyn's server for this run.
          if (deps.serverBase) {
            for (const c of a.connectors) {
              harness = await addHttpMcp(
                harness,
                runDir,
                c.key,
                `${deps.serverBase}${c.path}`,
                c.token,
              );
            }
            if (a.connectors.length) {
              emit({
                type: 'log',
                level: 'info',
                text: `Connected services on: ${a.connectors.map((c) => `${c.name}${c.write ? '' : ' (read-only)'}`).join(', ')}`,
              });
            }
          }
          // Reference projects (D163): read-only copies, ready before the agent starts.
          references = await prepareReferences({
            dataDir: deps.dataDir,
            references: a.references,
            repoUrlFor: deps.repoUrlFor,
            emit,
          });
        } catch (err) {
          return fail(err instanceof Error ? err.message : String(err));
        }
        if (signal.aborted)
          return { status: 'cancelled', reason: null, headSha: null, changes: [] };

        const baseRef = baseRefFor(a.project.defaultBranch, a.goalBranch);
        /** Commit the agent's work, publish the branch to the mirror, and report the diff. */
        const record = async (ok: boolean, reason: string | null): Promise<RunOutcome> => {
          const headSha = await commitAll(worktree, commitMessage(a));
          const push = () => pushBranchToOrigin(worktree, a.branch);
          if (!(await pushWithRetry(push, emit, deps.pushRetryMs, signal))) {
            // Its checkout stays with the task, so trying again goes on from this commit.
            return { status: 'cancelled', reason: null, headSha: null, changes: [] };
          }
          const changes = await branchChanges(worktree, baseRef);
          // Published: any later task may use this checkout now.
          if (!chatCheckout) await releaseTaskCheckout(worktree);
          return { status: ok ? 'succeeded' : 'failed', reason, headSha, changes };
        };

        // Conflict resolution attempt: bring in the latest goal branch first (D26).
        let conflicts: string[] = [];
        if (a.syncBranch) {
          try {
            conflicts = await withRepoLock(repo, () =>
              syncWithBranch(worktree, `origin/${a.syncBranch!}`),
            );
          } catch (err) {
            return fail(
              `Could not merge ${a.syncBranch}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          if (conflicts.length === 0) {
            emit({ type: 'log', level: 'info', text: `Merged ${a.syncBranch} cleanly` });
            // Nothing left for an agent to do unless the reviewer also asked for changes.
            if (!a.feedback) return record(true, null).catch((err) => fail(String(err)));
          } else {
            emit({
              type: 'log',
              level: 'warn',
              text: `Conflicts to resolve: ${conflicts.join(', ')}`,
            });
          }
        }

        // Attached files (D71): next to the run, outside the repo, so they are never committed.
        const attached: string[] = [];
        if (a.attachments.length) {
          const dir = join(runDir, 'attachments');
          await mkdir(dir, { recursive: true });
          for (const [i, f] of a.attachments.entries()) {
            const base =
              f.name
                .replace(/[^\w.-]+/g, '_')
                .replace(/^\.+/, '')
                .slice(0, 120) || 'file';
            const path = join(dir, `${i + 1}-${base}`);
            await writeFile(path, Buffer.from(f.data, 'base64'));
            attached.push(path);
          }
        }

        const harnessSettings = a.harness.enabled && claudeHarness;
        emit({
          type: 'log',
          level: 'info',
          text: `Agent: ${ENGINES[engine].name}${a.agent.model ? ` · ${a.agent.model}` : ''}`,
        });
        const fullPrompt = buildPrompt({
          instructions: harnessSettings
            ? a.agent.instructions
            : withProjectInstructions(
                a.agent.instructions,
                await readProjectInstructions(worktree),
              ),
          title: a.title,
          description: a.description,
          branch: a.branch,
          feedback: a.feedback,
          conflicts: conflicts.length ? { branch: a.syncBranch!, files: conflicts } : null,
          attachments: attached,
          changedLockfiles,
          scripts: a.scripts,
          secretNames: Object.keys(a.secrets),
          planOnly: a.planOnly,
          setupFailed,
          projectMap: await buildProjectMap(worktree),
          references,
        });
        const runWith = (prompt: string, resumeSessionId: string | null, onEvent: typeof emit) =>
          runAgent(engine, {
            command: commandFor(deps, engine),
            cwd: worktree,
            runDir,
            // Harness projects load the repo's .claude settings, which bring CLAUDE.md with them;
            // other runs get the repo's CLAUDE.md as text (its settings stay off, see runClaude).
            repoSettings: harnessSettings,
            readOnly: a.readOnly,
            background: a.background,
            env: a.secrets,
            prompt,
            resumeSessionId,
            // A plan-first attempt (D155) may only read, whatever the agent can usually do.
            allowedTools: a.planOnly
              ? [...READ_ONLY_TOOLS]
              : [...new Set([...a.agent.allowedTools, ...harness.extraTools])],
            mcpConfigPath: harness.mcpConfigPath,
            readDirs: references.map((r) => r.path),
            enabledPlugins: harness.enabledPlugins,
            maxTurns: a.agent.maxTurns,
            model: a.agent.model,
            thinking: a.agent.thinking,
            signal,
            onEvent,
            ...(a.readOnly && onPartial && { onPartial }),
          });

        // The run's result so far, and its session: a repair (D262) goes on from both.
        let work: Extract<RuntimeEvent, { type: 'done' }> | null = null;
        let session: string | null = null;
        const report = (event: RuntimeEvent) => {
          if (event.type === 'done') work = event;
          if (event.type === 'started' && event.sessionId) session = event.sessionId;
          emit(event);
        };

        /**
         * The project's tests after the work, and the same agent again while they fail (D262).
         * Changes `result` only when a repair itself went wrong.
         */
        const testWork = async (): Promise<TestRun | null> => {
          const command = a.scripts?.test;
          const said = work as Extract<RuntimeEvent, { type: 'done' }> | null;
          if (!command || a.readOnly || waitsForPerson(said?.summary ?? '')) return null;
          if ((await filesWithConflictMarkers(worktree, conflicts)).length) return null;
          // Kept before the tests run, so what they write is not taken for the agent's work.
          let head = await commitAll(worktree, commitMessage(a));
          if (!worthTesting(await branchChanges(worktree, baseRef))) return null;
          for (let fixes = 0; ; fixes++) {
            const tested = await runProjectTests({
              command,
              cwd: worktree,
              signal,
              emit,
              env: a.secrets,
              fixes,
              endsAt,
            });
            if (tested.status !== 'failed' || !tested.repairable || fixes >= MAX_TEST_FIXES) {
              return tested.run;
            }
            emit({
              type: 'log',
              level: 'warn',
              text: `The tests fail: the agent repairs it (${fixes + 1} of ${MAX_TEST_FIXES})`,
            });
            const before = work;
            const mended = await repair(repairPrompt(tested.run!), (event) => {
              if (event.type !== 'done') return report(event);
              work = withRepair(before, event, engine === 'codex');
              emit(work);
            });
            if (signal.aborted) return null;
            if (!mended.ok) {
              // E.g. at its usage limit: the run goes on elsewhere, from the work so far.
              result = mended;
              return tested.run;
            }
            const now = await commitAll(worktree, commitMessage(a));
            // It changed nothing: the tests would only say the same again.
            if (now === head) return { ...tested.run!, fixes: fixes + 1 };
            head = now;
          }
        };

        /** Goes on in the agent's own session where that works, else tells it everything again. */
        const repair = async (prompt: string, onEvent: typeof emit) => {
          if (session && RESUMES.has(engine)) {
            let started = false;
            const again = await runWith(prompt, session, (event) => {
              if (event.type === 'started') started = true;
              if (started) onEvent(event);
            });
            if (started || again.ok || signal.aborted) return again;
          }
          return runWith(
            `${fullPrompt}\nYou did this task already; your work is in this folder. What is left:\n\n${prompt}\n`,
            null,
            onEvent,
          );
        };

        // A chat follow-up continues the earlier session on this machine (D137): the AI already
        // has the conversation and what it read, so only the new message goes. If the session
        // can't be continued (gone, another folder, an older AI), it runs as usual instead.
        let result: Awaited<ReturnType<typeof runAgent>>;
        if (a.resume) {
          let started = false;
          const held: RuntimeEvent[] = [];
          // The new message, and the files sent with it (images included).
          const followUp = `${a.resume.prompt}${attachedFiles(attached)}`;
          result = await runWith(followUp, a.resume.sessionId, (event) => {
            if (event.type === 'started') {
              started = true;
              emit({ type: 'log', level: 'info', text: 'Continuing the earlier conversation' });
              for (const e of held.splice(0)) report(e);
            }
            if (started) report(event);
            else held.push(event);
          });
          if (!started && !result.ok && !signal.aborted) {
            emit({
              type: 'log',
              level: 'info',
              text: "Couldn't continue the earlier conversation here: starting it fresh",
            });
            result = await runWith(fullPrompt, null, report);
          }
        } else {
          result = await runWith(fullPrompt, null, report);
        }

        let tests: TestRun | null = null;
        if (result.ok && !signal.aborted) tests = await testWork();

        if (signal.aborted) {
          // Moved to another machine (D139): keep what the agent did, so the next attempt
          // carries on from it.
          if (signal.reason === SAVE_AND_STOP && !a.readOnly) {
            try {
              const saved = await record(
                false,
                'Moved to another machine; its work so far is saved',
              );
              emit({
                type: 'log',
                level: 'info',
                text: 'Stopped to move: the work so far is saved on the task branch',
              });
              return { ...saved, status: 'cancelled' };
            } catch (err) {
              emit({
                type: 'log',
                level: 'warn',
                text: `Stopped, but couldn't save the work so far: ${err instanceof Error ? err.message : String(err)}`,
              });
            }
          }
          return { status: 'cancelled', reason: null, headSha: null, changes: [] };
        }

        // Never commit unresolved conflict markers.
        if (conflicts.length) {
          const unresolved = await filesWithConflictMarkers(worktree, conflicts);
          if (unresolved.length) {
            return fail(`Conflict markers remain in: ${unresolved.join(', ')}`);
          }
        }

        // Chat replies (D69) only answer: nothing to commit or publish.
        if (a.readOnly) {
          return {
            status: result.ok ? 'succeeded' : 'failed',
            reason: result.reason,
            headSha: null,
            changes: [],
          };
        }

        // Capture the work even if the agent failed part-way, so it can be reviewed or retried.
        try {
          return {
            ...(await record(result.ok, result.reason)),
            tests: withoutSecrets(a.secrets)(tests),
          };
        } catch (err) {
          return fail(
            `Could not record changes: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  }
}

/* ---------- Task checkouts (D105) ---------- */

/** A task checkout in use by this run. */
interface TaskSlot {
  path: string;
  release: () => void;
}

/** Task checkouts in use, per project. */
const taskSlots = new Map<string, Set<number>>();

/**
 * Pick a checkout for a task (call with the repo lock held). Kept checkouts are reused so
 * installed packages and build caches carry over: first one already on this task's branch
 * (a retry or rework picks up where it was), then a free one, then a new one. A checkout
 * holding another task's unsaved work is left alone until that task runs again.
 */
async function takeTaskSlot(
  dataDir: string,
  projectId: string,
  repo: string,
  branch: string,
): Promise<TaskSlot> {
  const key = short(projectId);
  const base = join(dataDir, 'checkouts');
  const used = taskSlots.get(key) ?? new Set<number>();
  taskSlots.set(key, used);
  const prefix = `${key}-`;
  const onDisk = (await readdir(base).catch(() => [] as string[]))
    .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
    .map((name) => Number(name.slice(prefix.length)))
    .sort((x, y) => x - y);
  const pathOf = (n: number) => join(base, `${prefix}${n}`);

  let pick: number | undefined;
  const free: { n: number; branch: string | null | undefined }[] = [];
  for (const n of onDisk) {
    if (used.has(n)) continue;
    // undefined: not a usable checkout any more; preparing it makes it again.
    const on = existsSync(join(pathOf(n), '.git'))
      ? await checkoutBranch(pathOf(n)).catch(() => undefined)
      : undefined;
    if (on === branch) {
      pick = n;
      break;
    }
    free.push({ n, branch: on });
  }
  pick ??= free.find((f) => !f.branch)?.n;
  if (pick === undefined) {
    for (const f of free) {
      if (!(await hasUnsavedWork(repo, pathOf(f.n), f.branch!).catch(() => true))) {
        pick = f.n;
        break;
      }
    }
  }
  if (pick === undefined) {
    pick = 0;
    while (onDisk.includes(pick) || used.has(pick)) pick++;
  }
  const n = pick;
  used.add(n);
  return { path: pathOf(n), release: () => used.delete(n) };
}

/** Repos whose old per-task worktrees this process already looked through. */
const tidied = new Set<string>();

/**
 * Before D105 every task had its own worktree under worktrees/, kept forever. Carry over
 * work an interrupted run of this task left in its old one, and remove old ones that hold
 * nothing unsaved (once per repo; goal worktrees stay). Returns what became of that work.
 */
async function tidyOldWorktrees(dataDir: string, repo: string, branch: string): Promise<Leftover> {
  let left: Leftover = { salvaged: false, kept: null };
  const dir = join(dataDir, 'worktrees');
  if (!existsSync(dir)) return left;
  const remove = async (path: string) => {
    await git(repo, ['worktree', 'remove', '--force', path]).catch(() => undefined);
    await rm(path, { recursive: true, force: true }).catch(() => undefined);
  };
  const firstLook = !tidied.has(repo);
  tidied.add(repo);
  for (const w of await listWorktrees(repo, dir)) {
    const name = w.path.replace(/\\/g, '/').split('/').pop() ?? '';
    if (name.startsWith('goal-')) continue;
    if (w.branch === branch) {
      left = await secureLeftoverWork(repo, w.path, branch);
      if (!left.kept) await remove(w.path);
    } else if (
      firstLook &&
      (!w.branch || !(await hasUnsavedWork(repo, w.path, w.branch).catch(() => true)))
    ) {
      await remove(w.path);
    }
  }
  return left;
}

/* ---------- Chat checkouts (D95) ---------- */

/** Chat checkouts in use, per project: each answer gets its own while it runs. */
const chatSlots = new Map<string, Set<number>>();

function takeChatSlot(projectId: string): { n: number; release: () => void } {
  const used = chatSlots.get(projectId) ?? new Set<number>();
  chatSlots.set(projectId, used);
  let n = 0;
  while (used.has(n)) n++;
  used.add(n);
  return { n, release: () => used.delete(n) };
}

const unreachable = (err: unknown) => {
  const text = err instanceof Error ? err.message : String(err);
  // Refused by the server (4xx): trying again won't change it.
  if (/returned error: 4\d\d/i.test(text)) return false;
  return /could not resolve|failed to connect|connection (refused|reset|timed out)|couldn't connect|timed out|empty reply|unable to access|recv failure|network is unreachable/i.test(
    text,
  );
};

/**
 * Publish the work, retrying for a few minutes while the server can't be reached (it may be
 * restarting or its computer waking up), so a finished run is not lost to a short outage (D94).
 * False: someone pressed Stop while it waited (D256); before, that did nothing for minutes.
 */
export async function pushWithRetry(
  push: () => Promise<void>,
  emit: (event: RuntimeEvent) => void,
  delays: number[] = [5_000, 15_000, 30_000, 60_000, 120_000],
  signal?: AbortSignal,
): Promise<boolean> {
  // Stopped before, to move elsewhere (D139): saving is what is still wanted then.
  const stop = signal?.aborted ? undefined : signal;
  for (let i = 0; ; i++) {
    try {
      await push();
      return true;
    } catch (err) {
      const delay = delays[i];
      // Only an unreachable server is worth waiting for; a refused push won't change.
      if (delay === undefined || !unreachable(err)) throw err;
      emit({
        type: 'log',
        level: 'warn',
        text: `Could not reach the server to save the work: trying again in ${Math.round(delay / 1000)}s`,
      });
      await new Promise<void>((done) => {
        const end = () => {
          clearTimeout(timer);
          stop?.removeEventListener('abort', end);
          done();
        };
        const timer = setTimeout(end, delay);
        stop?.addEventListener('abort', end);
        if (stop?.aborted) end();
      });
      if (stop?.aborted) return false;
    }
  }
}

/** Merge an accepted task branch into its goal branch in this worker's repo cache. */
export async function runMerge(
  req: {
    project: { id: string; repoUrl: string; defaultBranch: string };
    goalBranch: string;
    taskBranch: string;
    message: string;
  },
  deps: Pick<RunnerDeps, 'dataDir'>,
): Promise<MergeOutcome> {
  const repo = join(deps.dataDir, 'repos', short(req.project.id));
  // One merge worktree per goal: "worklyn/goal-1a2b3c4d" → "goal-1a2b3c4d".
  const goalWorktree = join(
    deps.dataDir,
    'worktrees',
    req.goalBranch
      .split('/')
      .pop()!
      .replace(/[^a-z0-9-]/gi, ''),
  );
  try {
    return await withRepoLock(repo, async () => {
      await prepareRepo(repo, req.project.repoUrl);
      return mergeIntoGoal({
        repo,
        goalWorktree,
        goalBranch: req.goalBranch,
        defaultBranch: req.project.defaultBranch,
        taskBranch: req.taskBranch,
        message: req.message,
      });
    });
  } catch (err) {
    return {
      ok: false,
      headSha: null,
      conflicts: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

type ProjectRef = { id: string; repoUrl: string; defaultBranch: string };

/** Final merge of a goal into the default branch (optionally pushed). */
export function runShip(
  req: { project: ProjectRef; goalBranch: string; message: string; push: boolean },
  deps: Pick<RunnerDeps, 'dataDir'>,
): Promise<MergeOutcome> {
  const repo = join(deps.dataDir, 'repos', short(req.project.id));
  return withRepoLock(repo, async () => {
    await prepareRepo(repo, req.project.repoUrl);
    return shipGoal({
      repo,
      goalBranch: req.goalBranch,
      defaultBranch: req.project.defaultBranch,
      message: req.message,
      push: req.push,
    });
  }).catch((err: unknown) => ({
    ok: false,
    headSha: null,
    conflicts: [],
    error: err instanceof Error ? err.message : String(err),
  }));
}

/** Push a branch (e.g. the goal branch for a pull request). */
export function runPush(
  req: { project: ProjectRef; branch: string },
  deps: Pick<RunnerDeps, 'dataDir'>,
): Promise<MergeOutcome> {
  const repo = join(deps.dataDir, 'repos', short(req.project.id));
  return withRepoLock(repo, () => pushBranch(repo, req.branch));
}

/** Replaces every secret value in an event's text with its name (D147). */
export function redactingEmit(
  emit: (event: RuntimeEvent) => void,
  secrets: Record<string, string>,
): (event: RuntimeEvent) => void {
  const clean = withoutSecrets(secrets);
  return (event) => emit(clean(event));
}

/** The same for anything else a run reports, e.g. what its tests printed (D262). */
export function withoutSecrets(secrets: Record<string, string>): <T>(value: T) => T {
  const pairs = Object.entries(secrets)
    .filter(([, v]) => v.length >= 4)
    .sort((x, y) => y[1].length - x[1].length);
  if (!pairs.length) return (value) => value;
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') {
      let out = value;
      for (const [name, secret] of pairs) out = out.split(secret).join(`[secret ${name}]`);
      return out;
    }
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    }
    return value;
  };
  return <T>(value: T) => clean(value) as T;
}
