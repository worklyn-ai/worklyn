import { platform, release } from 'node:os';
import { cleanupWorkerData } from './cleanup.js';
import { detectSignIns, signInsKey } from './sign-ins.js';
import {
  ENGINES,
  LIMITS_ENGINES,
  PROTOCOL_VERSION,
  engineNames,
  installCommand,
  type EngineAccount,
  type EngineId,
  type PlanWindow,
  type SignIn,
  serverToWorkerSchema,
  type Assignment,
  type ServerToWorker,
  type WorkerToServer,
} from '@worklyn/shared';
import { formatDuration, silentLogger, type Logger } from '@worklyn/shared/log';
import { setGitHttpHeader } from './git.js';
import { runAssignment, SAVE_AND_STOP } from './runner.js';
import { runPublish } from './publish.js';
import { runFetchBranch } from './fetch-branch.js';
import { listFolders } from './folders.js';
import { runSetupProject } from './setup-project.js';
import { installedPlugins, installedSkills } from './harness.js';
import { readEngineAccount } from './accounts.js';
import { readPlanLimits } from './limits.js';
import {
  allowedEngines,
  engineCommandsFromEnv,
  probeEngines,
  resolveEngineCommands,
  type EngineCommands,
} from './engines.js';

export interface WorkerOptions {
  /** e.g. http://127.0.0.1:5690 */
  serverUrl: string;
  token: string;
  /** Who this computer is signed in as (D113); tests pass their own. */
  detectSignIns?: () => Promise<SignIn[]>;
  /** How often sign-ins are checked again; tests use a short one. */
  signInCheckMs?: number;
  /** Who each AI is signed in as (D122); tests pass their own. */
  readAccount?: (engine: EngineId) => Promise<EngineAccount | null>;
  /** How often the AI accounts are read again; tests use a short one. */
  accountCheckMs?: number;
  dataDir: string;
  maxConcurrency?: number;
  /** Command prefix used to start Claude Code. Default ['claude']. */
  claudeCommand?: string[];
  /** How to start each coding AI (D96); claudeCommand fills in Claude Code's. */
  engineCommands?: EngineCommands;
  /** The AIs this machine may use; all installed ones when omitted. */
  engines?: EngineId[];
  /** Where this worker prints what it does (the terminal). Silent when omitted. */
  log?: Logger;
  /**
   * Runs inside the server (the built-in worker): the server already reports its connection
   * and every task, so this worker keeps those lines to debug level or off.
   */
  embedded?: boolean;
  /** Heartbeat interval; must be well below the server lease (60 s). */
  heartbeatMs?: number;
  /** Called when the server refuses this worker for good (bad, duplicate or revoked credential). */
  onFatal?: (reason: string) => void;
}

export interface WorkerHandle {
  stop: () => Promise<void>;
  /** Tasks running right now. */
  busy: () => number;
  /** Stop taking new work (before an update, D78); running tasks finish. */
  drain: () => void;
}

const HEARTBEAT_MS = 15_000;
/** How often the computer's sign-ins are checked again (D113). */
const SIGN_IN_CHECK_MS = 10 * 60_000;
/** How often the AI accounts are read again (D122): a few small config files. */
const ACCOUNT_CHECK_MS = 60_000;
/** An AI's plan limits (D199) are not asked again sooner than this, however many people look. */
const LIMITS_FRESH_MS = 10_000;
/** After a run, its AI's limits are read once more, but at most this often. */
const LIMITS_AFTER_RUN_MS = 60_000;

/**
 * Connects to the Worklyn server over WebSocket (outbound only), receives assignments,
 * runs them, and streams events back. Messages produced while disconnected are queued and
 * re-sent after reconnecting; the server dedupes them.
 */
/** Server close codes that reconnecting can't fix. */
const FATAL_CLOSE: Record<number, string> = {
  4003: 'This worker credential is not valid. Add the worker again on the Workers page and use its new credential.',
  4004: 'Another machine or terminal connected with this same worker credential, so this one stopped. Use one credential per machine: add each machine on the Workers page.',
  4005: 'This worker was removed on the Workers page. Add it again to reconnect.',
};

/** A run folder's name for an execution id (as in the runner). */
const shortId = (id: string) => id.replace(/-/g, '').slice(0, 12);

export function startWorker(options: WorkerOptions): WorkerHandle {
  const log = options.log ?? silentLogger;
  const runLog = options.embedded ? silentLogger : log;
  const engineCommands = resolveEngineCommands({
    // WORKLYN_CLAUDE_BIN, WORKLYN_CODEX_BIN, WORKLYN_GEMINI_BIN (D96).
    ...engineCommandsFromEnv(),
    ...(options.claudeCommand && { claude: options.claudeCommand }),
    ...options.engineCommands,
  });
  const maxConcurrency = options.maxConcurrency ?? 2;
  const serverBase = options.serverUrl.replace(/\/$/, '');
  // The worker credential authenticates git traffic to the server mirror, and only that.
  setGitHttpHeader(`${serverBase}/git/`, `Authorization: Bearer ${options.token}`);
  const repoUrlFor = (projectId: string) => `${serverBase}/git/${projectId}.git`;
  const wsUrl = `${options.serverUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/api/worker/ws`;

  const running = new Map<string, AbortController>();
  let draining = false;
  const outbox: WorkerToServer[] = [];
  let socket: WebSocket | null = null;
  let ready = false;
  let stopped = false;
  let backoff = 1000;
  let reconnectTimer: NodeJS.Timeout | undefined;
  // Say "lost connection" once per outage, not on every retry.
  let wasConnected = false;
  let lostLogged = false;
  // Which coding AIs this machine has (D96), found once at start.
  const probePromise = probeEngines(
    engineCommands,
    options.engines ? new Set(options.engines) : allowedEngines(),
  );
  // Who this computer is signed in as (D113): found at start, checked again every 10 minutes,
  // and sent only when it changes. Names only, never secrets.
  const findSignIns =
    options.detectSignIns ??
    (() => (process.env.WORKLYN_SIGN_INS === 'off' ? Promise.resolve([]) : detectSignIns()));
  let signIns: SignIn[] = [];
  let sentSignIns = '';
  const signInsReady = findSignIns()
    .then((list) => void (signIns = list))
    .catch(() => undefined);
  const signInCheck = setInterval(() => {
    void findSignIns()
      .then((list) => void (signIns = list))
      .catch(() => undefined);
  }, options.signInCheckMs ?? SIGN_IN_CHECK_MS);
  signInCheck.unref?.();
  // Who each AI is signed in as (D122): read at start (in the probe), then every minute, so
  // switching accounts shows without restarting the worker. Sent only when it changes.
  const readAccount = options.readAccount ?? ((id: EngineId) => readEngineAccount(id));
  // How much of each AI's plan is used (D199): read when someone looks and after a run.
  const limitReads = new Map<EngineId, { at: number; read: Promise<PlanWindow[] | null> }>();
  const sendLimits = async (requestId: string | null, ids: EngineId[]) => {
    const limits = await Promise.all(
      ids.map(async (id) => {
        let last = limitReads.get(id);
        if (!last || Date.now() - last.at > LIMITS_FRESH_MS) {
          last = {
            at: Date.now(),
            read: readPlanLimits(id, engineCommands[id]).catch(() => null),
          };
          limitReads.set(id, last);
        }
        const windows = await last.read;
        return windows ? [{ id, windows, ageMs: Math.max(0, Date.now() - last.at) }] : [];
      }),
    );
    if (stopped || !ready || !serverFeatures.has('plan-limits')) return;
    send({ type: 'plan_limits', requestId, limits: limits.flat() });
  };
  const limitTimers = new Set<NodeJS.Timeout>();
  const limitsAfterRun = (id: EngineId) => {
    if (!serverFeatures.has('plan-limits') || !LIMITS_ENGINES.includes(id)) return;
    if (Date.now() - (limitReads.get(id)?.at ?? 0) < LIMITS_AFTER_RUN_MS) return;
    // A moment later: the run it just finished has to be counted first.
    const timer = setTimeout(() => {
      limitTimers.delete(timer);
      void sendLimits(null, [id]);
    }, 3_000);
    timer.unref?.();
    limitTimers.add(timer);
  };
  let accounts: { id: EngineId; account: EngineAccount | null }[] | null = null;
  let sentAccounts = '';
  void probePromise.then((probe) => {
    accounts = probe.installed.map((e) => ({ id: e.id, account: e.account ?? null }));
    sentAccounts = JSON.stringify(accounts);
  });
  const accountCheck = setInterval(() => {
    void probePromise
      .then((probe) =>
        Promise.all(
          probe.installed.map(async (e) => ({
            id: e.id,
            account: await readAccount(e.id).catch(() => null),
          })),
        ),
      )
      .then((list) => {
        // Another account has other limits: never answer with the last one's.
        if (JSON.stringify(list) !== JSON.stringify(accounts)) limitReads.clear();
        accounts = list;
      })
      .catch(() => undefined);
  }, options.accountCheckMs ?? ACCOUNT_CHECK_MS);
  accountCheck.unref?.();
  // Storage cleanup (D151): old run folders and long-unused checkouts, daily.
  const cleanup = () =>
    void cleanupWorkerData(options.dataDir, { busy: new Set([...running.keys()].map(shortId)) })
      .then((r) => {
        if (r.runs || r.checkouts) {
          log.info('Cleaned up storage', {
            runs: r.runs,
            checkouts: r.checkouts,
            mb: Math.round(r.bytes / 1e6),
          });
        }
      })
      .catch(() => undefined);
  const cleanupStart = setTimeout(cleanup, 60_000);
  cleanupStart.unref?.();
  const cleanupDaily = setInterval(cleanup, 86_400_000);
  cleanupDaily.unref?.();
  let streamsText = new Set<EngineId>();
  let installed = new Set<EngineId>();
  /** What the connected server understands (welcome.features). */
  let serverFeatures = new Set<string>();
  void probePromise.then((probe) => {
    streamsText = probe.streamsText;
    installed = new Set(probe.installed.map((e) => e.id));
    for (const id of probe.tooOld) {
      log.warn(
        `${ENGINES[id].name} is too old for Worklyn: update it (${installCommand(id, process.platform === 'win32')})`,
      );
    }
    if (probe.installed.length) {
      log.debug(
        `AI on this machine: ${probe.installed.map((e) => `${ENGINES[e.id].name} ${e.version}`).join(', ')}`,
      );
    } else {
      log.warn(
        `No coding AI was found on this machine. Install ${engineNames()} (e.g. "npm install -g @anthropic-ai/claude-code"), run it once to sign in, then restart Worklyn.`,
      );
    }
  });

  const send = (msg: WorkerToServer) => {
    if (ready && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
    else if (msg.type !== 'heartbeat') outbox.push(msg);
  };

  // A long gap between beats means this computer slept: its connection is probably dead
  // without knowing it, so start a fresh one right away (D94).
  const beatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  let lastBeat = Date.now();
  const heartbeat = setInterval(() => {
    const now = Date.now();
    const slept = now - lastBeat > Math.max(30_000, beatMs * 3);
    lastBeat = now;
    if (slept && !stopped) {
      log.info('Woke up from sleep: reconnecting to the server');
      reconnectNow();
      return;
    }
    const key = signInsKey(signIns);
    const changed = key !== sentSignIns;
    const accountsKey = accounts ? JSON.stringify(accounts) : sentAccounts;
    const accountsChanged =
      accountsKey !== sentAccounts && serverFeatures.has('account-updates') && accounts !== null;
    send({
      type: 'heartbeat',
      running: [...running.keys()],
      ...(changed && { signIns }),
      ...(accountsChanged && { accounts: accounts! }),
    });
    if (socket?.readyState === WebSocket.OPEN) {
      if (changed) sentSignIns = key;
      if (accountsChanged) sentAccounts = accountsKey;
    }
  }, beatMs);

  const execute = async (a: Assignment) => {
    const startedAt = Date.now();
    const took = () => formatDuration(Date.now() - startedAt);
    runLog.info(`Running: ${a.title}`);
    const controller = new AbortController();
    running.set(a.executionId, controller);
    send({ type: 'accept', executionId: a.executionId });
    let seq = 0;
    try {
      const outcome = await runAssignment(
        a,
        { dataDir: options.dataDir, engineCommands, repoUrlFor, serverBase },
        (event) => send({ type: 'event', executionId: a.executionId, seq: seq++, event }),
        controller.signal,
        // Live answer text (D95): only to a server that shows it, and only while connected
        // (it is replaced by the final answer, so nothing is queued).
        streamsText.has(a.agent.engine) && serverFeatures.has('partial-text')
          ? (text) => {
              if (ready && socket?.readyState === WebSocket.OPEN) {
                socket.send(
                  JSON.stringify({
                    type: 'partial',
                    executionId: a.executionId,
                    text,
                  } satisfies WorkerToServer),
                );
              }
            }
          : undefined,
      );
      send({ type: 'result', executionId: a.executionId, ...outcome });
      if (outcome.status === 'succeeded') runLog.success(`Done: ${a.title}`, { took: took() });
      else if (outcome.status === 'failed')
        runLog.error(`Failed: ${a.title}`, undefined, {
          took: took(),
          reason: outcome.reason?.split('\n')[0]?.slice(0, 160),
        });
      else runLog.info(`Stopped: ${a.title}`, { took: took() });
    } catch (err) {
      runLog.error(`Failed: ${a.title}`, err, { took: took() });
      send({
        type: 'result',
        executionId: a.executionId,
        status: 'failed',
        reason: err instanceof Error ? err.message : String(err),
        headSha: null,
        changes: [],
      });
    } finally {
      running.delete(a.executionId);
      if (!a.check) limitsAfterRun(a.agent.engine);
    }
  };

  const onMessage = (msg: ServerToWorker) => {
    switch (msg.type) {
      case 'welcome':
        ready = true;
        serverFeatures = new Set(msg.features);
        backoff = 1000;
        for (const id of msg.abort) running.get(id)?.abort();
        // Flush everything produced while offline, in order.
        while (outbox.length && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(outbox.shift()));
        }
        if (wasConnected) log.success(`Reconnected to ${options.serverUrl}`);
        else if (options.embedded) log.debug(`Connected to ${options.serverUrl}`);
        else log.success(`Connected to ${options.serverUrl}`, { agents: maxConcurrency });
        wasConnected = true;
        lostLogged = false;
        break;
      case 'assign':
        if (draining || running.size >= maxConcurrency || running.has(msg.assignment.executionId)) {
          send({ type: 'reject', executionId: msg.assignment.executionId, reason: 'At capacity' });
        } else if (!installed.has(msg.assignment.agent.engine)) {
          send({
            type: 'reject',
            executionId: msg.assignment.executionId,
            reason: `${ENGINES[msg.assignment.agent.engine].name} is not installed on this machine`,
          });
        } else {
          void execute(msg.assignment);
        }
        break;
      case 'cancel':
        // With save (D139): the agent stops, then its work so far is committed and pushed.
        running.get(msg.executionId)?.abort(msg.save ? SAVE_AND_STOP : undefined);
        break;
      case 'publish':
        // Push and open a PR with this machine's own git (D80).
        void runPublish(msg.request, { dataDir: options.dataDir, repoUrlFor }).then((r) => {
          if (r.ok) log.success(`Pushed ${msg.request.branch} to ${msg.request.remote.origin}`);
          else log.error(`Could not push ${msg.request.branch}`, r.error);
          send({ type: 'publish_result', requestId: msg.request.requestId, ...r });
        });
        break;
      case 'fetch_branch':
        // Put a task or goal branch into the person's own clone (D127).
        void runFetchBranch(msg.request, { repoUrlFor }).then((r) => {
          if (r.ok) log.success(`${msg.request.branch} is ready in ${r.folder}`);
          else log.warn(r.error ?? `Could not put ${msg.request.branch} in your folder`);
          send({ type: 'fetch_branch_result', requestId: msg.request.requestId, ...r });
        });
        break;
      case 'setup_project':
        // Set a project up on this computer (D132): check a clone, or make one.
        void runSetupProject(msg.request, { repoUrlFor }).then((r) => {
          if (r.ok) log.success(`The project is ready in ${r.folder}`);
          else log.warn(r.error ?? 'Could not set the project up');
          send({ type: 'setup_project_result', requestId: msg.request.requestId, ...r });
        });
        break;
      case 'read_limits':
        void sendLimits(
          msg.requestId,
          LIMITS_ENGINES.filter((id) => installed.has(id)),
        );
        break;
      case 'list_folders':
        // Browse for a project folder on this computer (D128): folder names only.
        void listFolders(msg.path).then(
          (listing) =>
            send({ type: 'list_folders_result', requestId: msg.requestId, listing, error: null }),
          (err: unknown) =>
            send({
              type: 'list_folders_result',
              requestId: msg.requestId,
              listing: null,
              error: err instanceof Error ? err.message : 'That folder cannot be listed',
            }),
        );
        break;
      case 'error':
        log.error(`Server error: ${msg.message}`);
        break;
    }
  };

  /** Drop the current connection without waiting for it to time out, and dial again. */
  const reconnectNow = () => {
    const old = socket;
    if (old) abandoned.add(old);
    socket = null;
    ready = false;
    try {
      old?.close();
    } catch {
      /* already closed */
    }
    clearTimeout(reconnectTimer);
    backoff = 1000;
    void connect();
  };
  const abandoned = new WeakSet<WebSocket>();

  const connect = async () => {
    if (stopped) return;
    const ws = new WebSocket(wsUrl);
    socket = ws;
    ready = false;
    ws.addEventListener('open', async () => {
      // A late answer on a connection given up after sleep must not replace the new one.
      if (abandoned.has(ws)) return void ws.close();
      // The accounts this hello carries: only those count as sent, even if a newer check
      // finishes while the hello is being put together (D122).
      let helloAccounts: typeof accounts = null;
      ws.send(
        JSON.stringify({
          type: 'hello',
          protocolVersion: PROTOCOL_VERSION,
          token: options.token,
          caps: {
            os: `${platform()} ${release()}`,
            claudeVersion:
              (await probePromise).installed.find((e) => e.id === 'claude')?.version ?? null,
            // With the latest accounts (D122), not the ones found at start.
            engines: (await probePromise).installed.map((e) => {
              helloAccounts = accounts;
              const latest = helloAccounts?.find((a) => a.id === e.id);
              if (!latest) return e;
              const rest = { ...e };
              delete rest.account;
              return latest.account ? { ...rest, account: latest.account } : rest;
            }),
            maxConcurrency,
            plugins: await installedPlugins(),
            // What those plugins offer as /commands (D175), for the chat's / menu.
            skills: await installedSkills(),
            signIns: await signInsReady.then(() => {
              sentSignIns = signInsKey(signIns);
              // The hello carries the latest accounts, so the server is up to date.
              if (helloAccounts) sentAccounts = JSON.stringify(helloAccounts);
              return signIns;
            }),
            features: ['plan-limits'],
          },
          running: [...running.keys()],
        } satisfies WorkerToServer),
      );
    });
    ws.addEventListener('message', (e) => {
      if (abandoned.has(ws)) return;
      try {
        onMessage(serverToWorkerSchema.parse(JSON.parse(String(e.data))));
      } catch (err) {
        log.warn('Ignored a message from the server it could not read', {
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    });
    ws.addEventListener('close', (e) => {
      // A connection given up after sleep: its replacement is already dialing.
      if (abandoned.has(ws)) return;
      ready = false;
      if (socket === ws) socket = null;
      // Some closes won't fix themselves by reconnecting: say why and stop.
      const fatal = FATAL_CLOSE[e.code];
      if (fatal && !stopped) {
        stopped = true;
        log.error(fatal);
        options.onFatal?.(fatal);
        return;
      }
      if (!stopped && wasConnected && !lostLogged) {
        lostLogged = true;
        log.warn('Lost the connection to the server: reconnecting…');
      }
      if (!stopped) {
        reconnectTimer = setTimeout(() => void connect(), backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    });
    ws.addEventListener('error', () => undefined);
  };

  void connect();

  return {
    busy: () => running.size,
    drain: () => {
      draining = true;
    },
    stop: async () => {
      stopped = true;
      clearInterval(heartbeat);
      clearInterval(signInCheck);
      clearInterval(accountCheck);
      for (const timer of limitTimers) clearTimeout(timer);
      clearTimeout(cleanupStart);
      clearInterval(cleanupDaily);
      clearTimeout(reconnectTimer);
      for (const controller of running.values()) controller.abort();
      socket?.close();
    },
  };
}
