import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { WORKLYN_VERSION, reviewVerdict, type HealthResponse } from '@worklyn/shared';
import { silentLogger, type Logger } from '@worklyn/shared/log';
import { registerAuth } from './http/auth-plugin.js';
import { registerOneAtATime } from './http/one-at-a-time.js';
import { registerErrorHandler } from './http/errors.js';
import { shrinkAnswer } from './http/shrink.js';
import { fastifyLogger, registerRequestLog } from './http/logger.js';
import { registerHostCheck, registerSecurityHeaders } from './http/security.js';
import { LiveBus } from './live/bus.js';
import type { LocalWorker } from './live/local-worker.js';
import { ServerRepos } from './live/server-repos.js';
import { baseOfRun, earlierWorkOf } from './services/base-branch.js';
import { WorkerHub } from './live/worker-hub.js';
import { agentRoutes } from './routes/agents.js';
import { automationHookRoutes, automationRoutes } from './routes/automations.js';
import { AutomationEngine } from './services/automations.js';
import { authRoutes } from './routes/auth.js';
import { gitRoutes } from './routes/git.js';
import { integrationRoutes } from './routes/integrations.js';
import { connectorRoutes, connectorsForRun } from './routes/connectors.js';
import { teamRoutes } from './routes/team.js';
import { chatRoutes } from './routes/chat.js';
import { memoryRoutes } from './routes/memory.js';
import { attachmentRoutes } from './routes/attachments.js';
import { attachmentFiles } from './services/attachments.js';
import { answerChoice, handleChatSettled } from './services/chat.js';
import { onCloneRunSettled, startCloneAnswer, startCloneReview } from './services/clone.js';
import { needsPerson, postSkillQuestion } from './services/skill-sessions.js';
import { meRoutes } from './routes/me.js';
import { profileRoutes } from './routes/profile.js';
import type { GithubFetch } from './services/github.js';
import { serverInfoRoutes } from './routes/server-info.js';
import { connectFlow, type FlowClientFactory } from './services/flow-client.js';
import { FlowOAuth } from './services/flow-oauth.js';
import { guardedFetch } from './services/net-guard.js';
import { openPullRequestWithGh, type PullRequestOpener } from './services/pull-requests.js';
import { FlowSync } from './services/flow-sync.js';
import { SecretBox } from './services/secrets.js';
import { TelegramBridge, type TelegramApi } from './services/telegram.js';
import { telegramRoutes } from './routes/telegram.js';
import { FLOW_AGENT_PATH, flowAgentRoutes, flowRunToken } from './routes/flow-agent.js';
import { worklynMcpRoutes } from './routes/worklyn-mcp.js';
import { projectSecretRoutes } from './routes/project-secrets.js';
import { projectSecretsEnv } from './services/project-secrets.js';
import { sendWaitingNotes } from './services/task-notes.js';
import { taskNoteRoutes } from './routes/task-notes.js';
import { shareLinkRoutes } from './routes/share-links.js';
import { diagnosticsRoutes } from './routes/diagnostics.js';
import { goalRoutes } from './routes/goals.js';
import { acceptTask } from './services/accept.js';
import { filesNeedingReview } from './services/auto-merge.js';
import { audit } from './services/context.js';
import { liveRoutes } from './routes/live.js';
import { projectRoutes } from './routes/projects.js';
import { reviewRoutes } from './routes/review.js';
import { taskRoutes } from './routes/tasks.js';
import { taskFileRoutes } from './routes/task-files.js';
import { cloneRoutes } from './routes/clone.js';
import { myFolderRoutes } from './routes/my-folder.js';
import { aiRoutes } from './routes/ai.js';
import {
  approvePlan as approveTaskPlan,
  assertNotPlan,
  continueAfterLimit,
  getTask,
  resumeInterrupted,
} from './services/tasks.js';
import {
  approvePlan as approveGoalPlan,
  handleTaskSettled,
  type GoalEffects,
} from './services/goals.js';
import { postTaskResult } from './services/chat-results.js';
import { RequestReminders } from './services/request-assign.js';
import { alertSettled } from './services/work-alerts.js';
import { checkRounds, isCheck, MAX_CHECK_ROUNDS, testsFailed } from './services/goal-checks.js';
import { repairFindings } from './services/goal-edits.js';
import { alertGoalLimit } from './services/goal-limit.js';
import { projectFileReader } from './services/drawing-assets.js';
import { referencesFor } from './services/references.js';
import { requestRoutes } from './routes/requests.js';
import { requestWorkMoved } from './services/requests.js';

export interface AppOptions {
  db: Kysely<Database>;
  /** Directory containing the built web UI. When omitted, only the API is served. */
  webDistDir?: string;
  /** Where server activity is printed (the terminal); silent when omitted (tests). */
  log?: Logger;
  /** Started after first-run setup so a fresh install can run agents immediately. */
  localWorker?: LocalWorker;
  /** Where the server keeps its git mirror. Defaults to a temp dir (tests). */
  dataDir?: string;
  /** Worker lease length in ms (tests use a short one). */
  leaseMs?: number;
  /** How often automations check for new commits on main, in ms (tests use a short one). */
  automationPushPollMs?: number;
  /** How often waiting flows are looked at, in ms (tests use a short one). */
  automationSweepMs?: number;
  /** Flow MCP connector (tests inject a fake). */
  connectFlow?: FlowClientFactory;
  /** Flow sign-in (OAuth) client; tests pass one with a fake fetch. */
  flowOAuth?: FlowOAuth;
  /** Opens pull requests on the git host; tests pass a fake. */
  openPullRequest?: PullRequestOpener;
  /** The worker install package (.tgz) to serve to teammates' machines, if any. */
  workerPackage?: string | null;
  /** fetch used for the GitHub API (personal accounts, D66); tests pass a fake. */
  githubFetch?: GithubFetch;
  /** Tests only: see the worker hub once it is set up (e.g. to slow a step down). */
  onHub?: (hub: WorkerHub) => void;
  /** Flow reconciler interval in ms. */
  flowSyncMs?: number;
  /**
   * Host names the server answers to (DNS rebinding defense). Every name is accepted when
   * omitted (tests, and embedding the app behind your own checks).
   */
  allowedHosts?: ReadonlySet<string>;
  /** Extra names it is published under (WORKLYN_ALLOWED_HOSTS), for the origin check (D154). */
  proxyHosts?: string[];
  /** The public address (WORKLYN_PUBLIC_URL), preferred for sign-in redirects. */
  publicUrl?: string;
  /** Trust X-Forwarded-* from a reverse proxy. */
  trustProxy?: boolean;
  /** One-time token required to create the first account (see the setup link). */
  setupToken?: string;
  /** The Telegram Bot API (D119); tests pass a fake. */
  telegramApi?: TelegramApi;
  /** Wait between Telegram polls that came back empty (tests use a short one). */
  telegramIdleMs?: number;
  /** Told every route as it is added (tests check that each one is covered). */
  onRoute?: (url: string, methods: string[]) => void;
}

/** Where Worklyn is published behind a proxy (D154): its public URL and https on extra names. */
export function publishedOrigins(publicUrl: string | undefined, extra: string[] = []): Set<string> {
  const out = new Set<string>();
  if (publicUrl) out.add(new URL(publicUrl).origin.toLowerCase());
  for (const h of extra) if (h.trim()) out.add(`https://${h.trim().toLowerCase()}`);
  return out;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const log = options.log ?? silentLogger;
  // Fastify's own per-request lines are dropped by the adapter; registerRequestLog prints ours.
  const app = Fastify({
    ...(options.log ? { loggerInstance: fastifyLogger(log.child('http')) } : { logger: false }),
    bodyLimit: 1024 * 1024,
    trustProxy: options.trustProxy ?? false,
  });
  if (options.onRoute) app.addHook('onRoute', (r) => options.onRoute!(r.url, [r.method].flat()));
  // First, before anything else answers: refuse unknown host names, then harden responses.
  if (options.allowedHosts) registerHostCheck(app, options.allowedHosts);
  registerSecurityHeaders(app);
  registerOneAtATime(app);
  registerRequestLog(app, log.child('http'));
  const startedAt = Date.now();
  const { db } = options;
  const bus = new LiveBus();
  const hub = new WorkerHub(db, bus, log, options.leaseMs);
  const fx: GoalEffects = {
    publish: (orgId, goalId) => bus.publish(orgId, { type: 'goal.updated', goalId }),
    dispatch: () => void hub.dispatch(),
    chat: (orgId, conversationId) => bus.publish(orgId, { type: 'chat.updated', conversationId }),
  };
  hub.onTaskSettled = async (taskId) => {
    await handleTaskSettled(db, fx, taskId);
    await handleChatSettled(db, bus, taskId, projectFileReader(db, repos));
    // A skill session that asked a question (D176) waits for the answer: never merged meanwhile.
    const asked = await postSkillQuestion(db, bus, taskId);
    // Notes queued while it ran go back to the agent right away (D148), before any auto-merge.
    if (await sendWaitingNotes(db, taskId)) {
      const org = await db
        .selectFrom('tasks')
        .select('organization_id')
        .where('id', '=', taskId)
        .executeTakeFirst();
      if (org) bus.publish(org.organization_id, { type: 'task.updated', taskId });
      void hub.dispatch();
    }
    if (!asked) await autoMergeFinished(taskId);
    // Shadow clone (D185): a clone's review came back, or a result now waits for its reviewer,
    // whose clone (if on) looks first.
    const cloned = await onCloneRunSettled(db, bus, taskId, {
      accept: (scope, id) => acceptTask({ db, bus, fx, repos }, scope, id),
      answer: (scope, q, answer, by) =>
        answerChoice(scope, bus, q.conversationId, q.messageId, answer, by),
    }).catch((err: unknown) => {
      log.warn('A shadow clone could not finish', {
        task: taskId,
        reason: err instanceof Error ? err.message : String(err),
      });
      return null;
    });
    if (cloned?.sentBack) {
      bus.publish(cloned.orgId, { type: 'task.updated', taskId: cloned.taskId });
      void hub.dispatch();
    }
    // An agent asked its person something (D176): their clone answers first (D186).
    const started = asked
      ? await startCloneAnswer(db, taskId).catch(() => null)
      : await startCloneReview(db, repos, taskId).catch(() => null);
    if (started) void hub.dispatch();
    await automations.onTaskSettled(taskId);
    // Work started from a chat reports back there (D205).
    const told = await postTaskResult(db, taskId, asked).catch((err: unknown) => {
      log.warn('Could not report a finished task in its chat', {
        task: taskId,
        reason: err instanceof Error ? err.message : String(err),
      });
      return null;
    });
    if (told) {
      const org = await db
        .selectFrom('conversations')
        .select('organization_id')
        .where('id', '=', told)
        .executeTakeFirst();
      if (org) fx.chat(org.organization_id, told);
    }
    await alertGoalLimit(db, bus, taskId).catch(() => undefined);
    // Whatever now waits for a person reaches their Inbox, and their Telegram (D159).
    await alertSettled(db, bus, taskId).catch((err: unknown) =>
      log.warn('Could not put a finished task in the Inbox', {
        task: taskId,
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
  };
  // A run cut off by an outage carries on by itself from the saved work (D94).
  hub.onInterrupted = (taskId, reason) => resumeInterrupted(db, taskId, reason);
  // A run stopped at a usage limit carries on on another machine with capacity (D108).
  hub.onUsageLimit = (taskId, info) => continueAfterLimit(db, taskId, info);
  /**
   * Auto-merge goals (D85): a finished task is accepted like a person would, so it merges
   * into the goal branch and unlocks the next tasks. People review the goal once, at the end.
   */
  const autoMergeFinished = async (taskId: string) => {
    const row = await db
      .selectFrom('tasks')
      .innerJoin('goals', 'goals.id', 'tasks.goal_id')
      .select([
        'tasks.organization_id',
        'tasks.status',
        'tasks.kind',
        'tasks.project_id',
        'tasks.branch',
        'goals.branch as goal_branch',
        'goals.auto_merge',
        'tasks.role',
        'tasks.goal_id as goalId',
      ])
      .where('tasks.id', '=', taskId)
      .executeTakeFirst();
    if (!row || row.kind !== 'work' || row.status !== 'review' || row.auto_merge !== 1) return;
    // It stopped because a key isn't set (D147): the work is not done yet.
    const run = await db
      .selectFrom('executions')
      .select(['summary', 'tests'])
      .where('task_id', '=', taskId)
      .orderBy('attempt', 'desc')
      .executeTakeFirst();
    if (needsPerson(run?.summary ?? null)) return;
    const scope = {
      db,
      orgId: row.organization_id,
      actor: { type: 'system' as const, id: null },
      projects: null,
    };
    // The project's tests fail, also after the agent's repairs (D262): not merged on its own.
    if (testsFailed(run?.tests)) {
      await audit(scope, 'task.auto_merge_held', { type: 'task', id: taskId }, { tests: 'failed' });
      return;
    }
    // QA found problems (D261): a developer repairs them and QA looks again, at most twice.
    const verdict = isCheck(row) ? reviewVerdict(run?.summary) : null;
    if (verdict === 'changes' || verdict === 'reject') {
      if (verdict === 'changes' && (await checkRounds(db, taskId)) < MAX_CHECK_ROUNDS) {
        const sent = await repairFindings(scope, fx, taskId).then(
          () => true,
          (err: unknown) => {
            log.warn('Could not send findings back', {
              task: taskId,
              reason: err instanceof Error ? err.message : String(err),
            });
            return false;
          },
        );
        if (sent) {
          bus.publish(row.organization_id, { type: 'task.updated', taskId });
          return;
        }
      }
      await audit(scope, 'task.auto_merge_held', { type: 'task', id: taskId }, { verdict });
      return;
    }
    // Changes to agent settings, instructions or CI always wait for a person.
    const held = await repos
      .changedFiles(row.project_id, row.goal_branch, row.branch)
      .then(filesNeedingReview)
      .catch(() => ['(could not list the changed files)']);
    if (held.length) {
      log.warn('A finished task waits for review: it changes agent or CI files', {
        task: taskId,
        files: held.slice(0, 5).join(', '),
      });
      await audit(scope, 'task.auto_merge_held', { type: 'task', id: taskId }, { files: held });
      return;
    }
    await acceptTask({ db, bus, fx, repos }, scope, taskId).catch((err: unknown) =>
      log.warn('Could not merge a finished task automatically', {
        task: taskId,
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
  };
  const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), 'worklyn-server-'));
  const repos = new ServerRepos(dataDir);
  const secrets = new SecretBox(dataDir);
  const connect = options.connectFlow ?? connectFlow;
  const flowOAuth = options.flowOAuth ?? new FlowOAuth(guardedFetch);
  const flowSync = new FlowSync(
    db,
    secrets,
    connect,
    options.flowSyncMs,
    flowOAuth,
    log.child('flow'),
  );
  // A task or goal change may need mirroring to Flow; agent steps and live text never do.
  bus.onAny((_, event) => {
    if (event.type === 'task.updated' || event.type === 'goal.updated') flowSync.poke();
  });
  // Finished work may be what someone asked for (D218): its developer says where to try it.
  bus.onAny((_, event) => {
    if (event.type !== 'task.updated' && event.type !== 'goal.updated') return;
    requestWorkMoved(db, bus, event).catch((err: unknown) =>
      log.warn('Could not follow the work of a request', {
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
  });
  app.addHook('onReady', async () => flowSync.start());
  app.addHook('onClose', async () => flowSync.stop());
  // A request nobody answers reaches the owners (D253).
  const reminders = new RequestReminders(db, bus, log.child('requests'));
  app.addHook('onReady', async () => reminders.start());
  app.addHook('onClose', async () => reminders.stop());
  hub.flowFor = async (executionId, orgId, userId) =>
    (await flowSync.hasFlow(orgId, userId))
      ? { path: FLOW_AGENT_PATH, token: flowRunToken(secrets, executionId) }
      : null;
  hub.connectorsFor = (run) => connectorsForRun(db, secrets, run);
  hub.secretsFor = (projectId) => projectSecretsEnv(db, secrets, projectId);
  // Reference projects (D163): read-only copies of other projects for the agent.
  hub.referencesFor = (projectId, ownerUserId) => referencesFor(db, repos, projectId, ownerUserId);
  hub.prepareAssignment = async (a) => {
    // Chat answers read the code as of the last couple of minutes; work starts from the
    // latest (D95), i.e. a fetch at most half a minute old, so tasks starting close together
    // don't each wait on the remote (D133). A goal's later tasks start from its goal branch,
    // which lives here on the mirror, so they don't wait on the real remote at all (D105).
    const base = await baseOfRun(db, a);
    // What it builds on is the branch it starts from itself: no goal or task branch.
    const onBase = !!base && a.goalBranch === base;
    const fromGoal =
      !onBase && !!a.goalBranch && (await repos.hasBranch(a.project.id, a.goalBranch));
    await repos.prepare(a.project, {
      maxAgeMs: a.readOnly ? 2 * 60_000 : fromGoal ? 5 * 60_000 : 30_000,
    });
    if (base && !fromGoal) await repos.ensureBase(a.project, base);
    // A change to finished work has that work in it from the start (D228).
    const earlier = await earlierWorkOf(db, a);
    if (earlier) {
      await repos.startWith(a.project, earlier.into, base ?? a.project.defaultBranch, earlier.from);
    }
    if (a.goalBranch && !onBase) {
      await repos.ensureGoalBranch(
        { ...a.project, defaultBranch: base ?? a.project.defaultBranch },
        a.goalBranch,
      );
    }
  };
  options.onHub?.(hub);
  // Automations (D110): one timer starts scheduled runs; their work queues behind people's.
  const automations = new AutomationEngine({
    db,
    bus,
    repos,
    dispatch: () => void hub.dispatch(),
    log: log.child('automations'),
    secrets,
    fx,
    oauth: flowOAuth,
    connect,
    ship: {
      repos,
      openPullRequest: options.openPullRequest ?? openPullRequestWithGh,
      secrets,
      hub,
      ...(options.githubFetch && { githubFetch: options.githubFetch }),
    },
    ...(options.automationPushPollMs && { pushPollMs: options.automationPushPollMs }),
    ...(options.automationSweepMs && { flowSweepMs: options.automationSweepMs }),
  });
  // A check task's command: a flow's check step, or the automation's check (D116).
  hub.checkCommandFor = (automationId, taskId) => automations.checkCommand(automationId, taskId);
  app.addHook('onReady', async () => automations.start());
  app.addHook('onClose', async () => automations.stop());
  // Telegram (D119): the Inbox in a chat, approvals with a button, messages that start runs.
  const telegram = new TelegramBridge({
    db,
    bus,
    secrets,
    engine: automations,
    // Accept a result, or approve a plan, with a button under its Inbox message (D159).
    work: {
      acceptTask: async (scope, taskId) => {
        assertNotPlan(await getTask(scope, taskId));
        await acceptTask({ db, bus, fx, repos }, scope, taskId);
      },
      approveTaskPlan: async (scope, taskId) => {
        await approveTaskPlan(scope, taskId, '');
        bus.publish(scope.orgId, { type: 'task.updated', taskId });
        fx.dispatch();
      },
      approveGoalPlan: async (scope, goalId) => {
        await approveGoalPlan(scope, fx, goalId);
      },
    },
    log: log.child('telegram'),
    ...(options.telegramApi && { api: options.telegramApi }),
    ...(options.telegramIdleMs && { idleMs: options.telegramIdleMs }),
    ...(options.publicUrl && { publicUrl: options.publicUrl }),
  });
  app.addHook('onReady', async () => telegram.start());
  app.addHook('onClose', async () => telegram.stop());
  app.addHook('onReady', async () => hub.start());
  app.addHook('onReady', async () => {
    // Not waited for: a start is never slower because of it.
    void db
      .selectFrom('projects')
      .select(['id', 'name', 'repo_url as repoUrl'])
      .execute()
      .then(async (all) => {
        for (const id of await repos.healAll(all)) {
          const { name } = all.find((p) => p.id === id)!;
          log.warn(`Repaired Worklyn's copy of ${name}: this computer went off while saving it`);
        }
      })
      .catch(() => undefined);
  });
  app.addHook('onClose', async () => hub.stop());

  app.addHook('onSend', shrinkAnswer);
  registerErrorHandler(app);
  await registerAuth(app, db, publishedOrigins(options.publicUrl, options.proxyHosts));
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    version: WORKLYN_VERSION,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
  }));

  await app.register(authRoutes, {
    db,
    bus,
    onSetupComplete: () => options.localWorker?.ensureStarted(),
    ...(options.setupToken && { setupToken: options.setupToken }),
  });
  await app.register(projectRoutes, {
    db,
    dataDir,
    repos,
    bus,
    dispatch: () => void hub.dispatch(),
    pluginSkills: (orgId) => hub.pluginSkills(orgId),
  });
  await app.register(teamRoutes, { db, hub, bus });
  await app.register(chatRoutes, {
    db,
    bus,
    dispatch: () => void hub.dispatch(),
    cancel: (id) => hub.cancel(id),
  });
  await app.register(requestRoutes, { db, bus, repos, dispatch: () => void hub.dispatch() });
  await app.register(memoryRoutes, { db, repos, hub });
  await app.register(attachmentRoutes, { db, dataDir });
  await app.register(profileRoutes, { db, dataDir });
  hub.loadAttachments = (orgId, ids) => attachmentFiles(db, dataDir, orgId, ids);
  await app.register(meRoutes, {
    hub,
    db,
    secrets,
    oauth: flowOAuth,
    sync: flowSync,
    ...(options.githubFetch && { githubFetch: options.githubFetch }),
    ...(options.publicUrl && { publicUrl: options.publicUrl }),
  });
  await app.register(serverInfoRoutes, { db, workerPackage: options.workerPackage ?? null });
  await app.register(agentRoutes, { db, bus });
  await app.register(automationRoutes, { db, bus, engine: automations });
  await app.register(automationHookRoutes, { engine: automations });
  await app.register(telegramRoutes, { db, telegram });
  await app.register(flowAgentRoutes, { db, secrets, sync: flowSync });
  await app.register(worklynMcpRoutes, { db });
  await app.register(projectSecretRoutes, { db, secrets });
  await app.register(taskNoteRoutes, { db, bus });
  await app.register(cloneRoutes, { db, bus, dispatch: () => void hub.dispatch() });
  await app.register(shareLinkRoutes, { db, repos });
  await app.register(diagnosticsRoutes, { db, dataDir });
  await app.register(taskRoutes, { db, hub, bus, repos });
  await app.register(taskFileRoutes, {
    db,
    repos,
    onChange: (orgId, taskId) => bus.publish(orgId, { type: 'task.updated', taskId }),
  });
  await app.register(myFolderRoutes, { db, repos, hub });
  await app.register(aiRoutes, { db, hub, bus });
  await app.register(liveRoutes, { db, hub, bus });
  await app.register(goalRoutes, { db, bus, fx, repos, hub });
  await app.register(reviewRoutes, {
    db,
    bus,
    fx,
    repos,
    openPullRequest: options.openPullRequest ?? openPullRequestWithGh,
    secrets,
    ...(options.githubFetch && { githubFetch: options.githubFetch }),
    hub,
    // Automations waiting for a delivered goal start (D115).
    onGoalDelivered: (goalId: string, how: string) => void automations.goalDelivered(goalId, how),
  });
  await app.register(gitRoutes, { db, repos, isPublishing: hub.isPublishing });
  await app.register(integrationRoutes, {
    db,
    secrets,
    connect,
    sync: flowSync,
    oauth: flowOAuth,
    ...(options.publicUrl && { publicUrl: options.publicUrl }),
  });

  await app.register(connectorRoutes, {
    db,
    secrets,
    connect,
    oauth: flowOAuth,
    ...(options.publicUrl && { publicUrl: options.publicUrl }),
  });

  const webDistDir = options.webDistDir;
  const hasWeb = webDistDir !== undefined && existsSync(join(webDistDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, { root: webDistDir, wildcard: false });
  }

  app.setNotFoundHandler((request, reply) => {
    // Unknown API routes and missing files (e.g. /assets/x.js) are real 404s; other GETs are
    // client-side routes and fall back to the SPA. Serving HTML for a missing script would
    // otherwise leave a blank page.
    const path = request.url.split('?')[0] ?? '';
    const looksLikeFile = /\.[a-z0-9]+$/i.test(path);
    if (path.startsWith('/api/') || looksLikeFile || !hasWeb || request.method !== 'GET') {
      return reply.code(404).send({ error: 'not_found', message: `No route for ${path}` });
    }
    // The desktop app's own screens (D231), for the same version and rules as the web's.
    return reply.sendFile(path === '/desktop' ? 'desktop.html' : 'index.html');
  });

  return app;
}
