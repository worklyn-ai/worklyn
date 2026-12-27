#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, Option } from 'commander';
import { WORKLYN_VERSION } from '@worklyn/shared';
import {
  createLogger,
  logTableHeader,
  paint,
  parseLogLevel,
  type Logger,
} from '@worklyn/shared/log';
import { printBanner, type BannerRow } from './banner.js';
import { firstSteps, playFirstSteps } from './first-run.js';
import { playIntro } from './intro.js';
import { updateNotice } from './update-notice.js';
import {
  canAutoUpdateFrom,
  FATAL_EXIT_CODE,
  listenForUpdates,
  superviseWorker,
} from './self-update.js';
import { formatChecks, runChecks } from './doctor.js';
import {
  installSteps,
  runSteps,
  serviceDir,
  serviceSpec,
  statusCommand,
  uninstallSteps,
} from './service.js';
import { checkPerson } from './pc-check.js';
import { notChecked, resetText } from './reset-password.js';
import { answerBusy, asSupervisedServer, superviseServer } from './supervise.js';
import {
  clearStopRequest,
  cliName,
  forgetRunning,
  recordRunning,
  runningOn,
  stopRequested,
  stopWorklyn,
  worklynOnPort,
} from './running.js';

const requireFromHere = createRequire(import.meta.url);

function resolveWebDist(): string {
  // Published package: the built UI ships next to the bundled CLI (dist/web).
  const bundled = join(dirname(fileURLToPath(import.meta.url)), 'web');
  if (existsSync(join(bundled, 'index.html'))) return bundled;
  // Monorepo development: use the web workspace package.
  return join(dirname(requireFromHere.resolve('@worklyn/web/package.json')), 'dist');
}

/** The worker install package bundled in the release (dist/worklyn-worker.tgz), if any. */
function resolveWorkerPackage(): string | null {
  const fromEnv = process.env.WORKLYN_WORKER_PACKAGE;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    // Release install: shipped next to the bundled CLI.
    join(here, 'worklyn-worker.tgz'),
    // Running from the source checkout (pnpm worklyn): the latest `pnpm release` output.
    join(here, '..', '..', '..', 'release', 'worklyn', 'dist', 'worklyn-worker.tgz'),
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}

/** Turn a failed start into one clear line with what to do, not a stack trace. */
async function reportStartFailure(
  log: Logger,
  err: unknown,
  port: number,
  where: { dataDir: string; sqlite: boolean },
) {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  const cli = cliName();
  const portFlag = port === 5690 ? '' : ` --port ${port}`;
  if (code === 'EADDRINUSE') {
    // Often an earlier Worklyn whose terminal was closed, still running unseen (D178).
    const running = await worklynOnPort(port);
    if (running) {
      log.error(
        `Worklyn${running.version ? ` v${running.version}` : ''} is already running on port ${port}, maybe from a terminal that was closed or stopped without stopping it.`,
      );
      log.info(`Open http://localhost:${port}, or stop it first: ${cli} stop${portFlag}`);
    } else {
      log.error(`Port ${port} is already in use by another app.`);
      log.info(`Start on another port: ${cli} --port ${port + 1}`);
    }
  } else if (err instanceof Error && err.name === 'DataInUseError') {
    const other = await runningOn(where.dataDir);
    log.error(
      other
        ? `Worklyn${other.version ? ` v${other.version}` : ''} is already running on port ${other.port} with the same data (${where.dataDir}). Two at once could damage it, so this one did not start.`
        : `Another Worklyn is already using the data in ${where.dataDir}. Two at once could damage it, so this one did not start.`,
    );
    if (other) log.info(`Open http://localhost:${other.port}, or stop that one first: ${cli} stop`);
    log.info('For a separate one, give it its own folder: WORKLYN_DATA_DIR=<another folder>');
  } else if (code === 'EACCES') {
    log.error(`Not allowed to use port ${port}. Try another one: ${cli} --port 5690`);
  } else if (err instanceof Error && err.name === 'NewerDatabaseError') {
    // The data was last used by a newer Worklyn, e.g. a source checkout ahead of the release.
    log.error(
      `${where.sqlite ? `The data in ${where.dataDir}` : 'The database'} was last used by a newer Worklyn than this one (v${WORKLYN_VERSION}), so this one can't open it.`,
    );
    log.info(
      `Start the newer Worklyn again, or update this one (npx worklyn@latest). To keep both, give this one its own folder: WORKLYN_DATA_DIR=<another folder>`,
    );
    log.debug(err.message);
  } else {
    log.error('Worklyn could not start', err);
  }
}

const program = new Command()
  .name('worklyn')
  .description('Supervised AI software teams, installed with one command.')
  .version(WORKLYN_VERSION);

program
  .command('start', { isDefault: true })
  .description('Start the Worklyn server and web UI')
  .addOption(new Option('-p, --port <port>', 'port to listen on').env('WORKLYN_PORT'))
  .addOption(new Option('--host <host>', 'host to bind').env('WORKLYN_HOST'))
  .addOption(
    new Option(
      '--public-url <url>',
      'the HTTPS address it is published at, e.g. https://pc.tailnet.ts.net (D154)',
    ).env('WORKLYN_PUBLIC_URL'),
  )
  .addOption(
    new Option('--trust-proxy', 'behind Tailscale Serve, Caddy or another proxy').env(
      'WORKLYN_TRUST_PROXY',
    ),
  )
  .option('--no-open', 'do not open the browser')
  .addOption(new Option('--service', 'started by the background service').hideHelp())
  .addOption(new Option('--supervised', 'run under the crash supervisor').hideHelp())
  .action(
    async (opts: {
      port?: string;
      host?: string;
      publicUrl?: string;
      trustProxy?: boolean | string;
      open: boolean;
      service?: boolean;
      supervised?: boolean;
    }) => {
      const startedAt = Date.now();
      const log = createLogger('server');
      // Started by the desktop app (D232): what is printed goes to a log file, so no banner, and
      // above all not the one-time setup link in it.
      const forDesktop = Boolean(process.env.WORKLYN_DESKTOP);
      // In our Docker image (D238): its own addresses mean nothing outside the container.
      const inDocker = Boolean(process.env.WORKLYN_DOCKER);
      // Start again by itself after a crash (D94), unless WORKLYN_SUPERVISE=false.
      if (!opts.supervised && process.env.WORKLYN_SUPERVISE !== 'false') {
        superviseServer(process.argv.slice(2), log);
        return;
      }
      // The big logo plays while the server starts underneath (D98); not again after a restart.
      const intro =
        process.env.WORKLYN_RESTARTED === '1' || forDesktop
          ? Promise.resolve()
          : playIntro(`v${WORKLYN_VERSION}`);
      // Loaded only here, so the supervisor above stays small (it just watches).
      const { availableUpdate, DataInUseError, loadConfig, startServer } =
        await import('@worklyn/server');
      const config = loadConfig({
        ...process.env,
        ...(opts.port !== undefined && { WORKLYN_PORT: opts.port }),
        ...(opts.host !== undefined && { WORKLYN_HOST: opts.host }),
        ...(opts.publicUrl !== undefined && { WORKLYN_PUBLIC_URL: opts.publicUrl }),
        ...(opts.trustProxy !== undefined &&
          opts.trustProxy !== false && { WORKLYN_TRUST_PROXY: 'true' }),
      });
      let server: Awaited<ReturnType<typeof startServer>>;
      try {
        // One from before D242 holds no lock, but says where it runs.
        if (await runningOn(config.dataDir)) throw new DataInUseError(config.dataDir);
        server = await startServer({
          ...config,
          log,
          webDistDir: resolveWebDist(),
          workerPackage: resolveWorkerPackage(),
        });
      } catch (err) {
        await intro;
        await reportStartFailure(log, err, config.port, {
          dataDir: config.dataDir,
          sqlite: config.db.type === 'sqlite',
        });
        process.exitCode = 1;
        return;
      }

      await intro;
      const level = parseLogLevel(process.env.WORKLYN_LOG_LEVEL);
      const teammates: BannerRow = inDocker
        ? {
            label: 'Teammates',
            value: 'can open it when its port is published on your network',
            kind: 'muted',
            hint: ['Set WORKLYN_PUBLIC_URL to the address they use'],
          }
        : server.networkUrls.length
          ? { label: 'Teammates', value: server.networkUrls.join('  '), kind: 'url' }
          : {
              label: 'Teammates',
              value: 'only this PC can open it',
              kind: 'muted',
              hint: [
                'To share on your network, start with WORKLYN_HOST=0.0.0.0',
                '(PowerShell: $env:WORKLYN_HOST="0.0.0.0"; worklyn)',
              ],
            };
      const setup: BannerRow[] = server.setupUrl
        ? [
            {
              label: 'Setup',
              value: server.setupUrl,
              kind: 'url',
              hint: ['One-time link to create the owner account. Keep it to yourself.'],
            },
          ]
        : [];
      const card: BannerRow[] = [
        { label: 'Open', value: server.url, kind: 'url' },
        // Published over HTTPS (D154): what teammates and phones should open.
        ...(config.publicUrl
          ? [{ label: 'Public', value: config.publicUrl, kind: 'url' } satisfies BannerRow]
          : []),
        ...setup,
        teammates,
        { label: 'Data', value: config.dataDir },
        {
          label: 'Logs',
          value: level,
          ...(level !== 'debug' && { hint: ['WORKLYN_LOG_LEVEL=debug shows every request'] }),
        },
      ];
      if (!forDesktop) {
        printBanner(`v${WORKLYN_VERSION}`, card, Date.now() - startedAt, !server.setupUrl);
      }

      // The very first start: the first five minutes, step by step (D190), then the logs.
      if (server.setupUrl && !forDesktop) {
        await playFirstSteps(process.stdout, firstSteps(inDocker, config.localWorker));
        process.stdout.write(logTableHeader());
      }

      // Teammates install their worker from this server (D65): say so when it can't (D140).
      if (server.networkUrls.length && !resolveWorkerPackage()) {
        log.warn(
          'Teammates can reach this server, but it has no worker package to install from. Stop Worklyn, run "pnpm build" (it makes the package), and start it again.',
        );
      }
      if (server.networkUrls.length && config.localWorker && !inDocker) {
        log.warn(
          'Teammates can reach this server, and its built-in worker runs their tasks on this PC with your files and accounts. Only share it with people you trust, or start with WORKLYN_LOCAL_WORKER=false.',
        );
      }

      // A newer Worklyn on npm (D188): said once, after the banner; offline says nothing.
      void availableUpdate().then((latest) => {
        if (latest) for (const line of updateNotice(latest)) log.warn(line);
      });

      if (opts.open) {
        const { default: open } = await import('open');
        await open(server.setupUrl ?? server.url).catch(() => undefined);
      }

      // So `worklyn stop` finds this server even after its terminal is gone (D178).
      clearStopRequest(config.dataDir);
      recordRunning(config.dataDir, {
        pid: process.pid,
        supervisor: opts.supervised ? process.ppid : null,
        port: Number(new URL(server.url).port) || Number(config.port),
        version: WORKLYN_VERSION,
        service: !!opts.service,
      });

      const shutdown = async () => {
        log.info('Stopping…');
        await server.close();
        forgetRunning(config.dataDir, process.pid);
        clearStopRequest(config.dataDir);
        log.success('Stopped. See you soon.');
        process.exit(0);
      };
      let closing = false;
      const once = () => {
        if (closing) return Promise.resolve();
        closing = true;
        return shutdown();
      };
      process.once('SIGINT', () => void once());
      process.once('SIGTERM', () => void once());
      if (opts.supervised) {
        asSupervisedServer(log, once, { url: server.url, setupUrl: server.setupUrl });
        answerBusy(server.busy);
      }
      // `worklyn stop` asks through a file: Windows has no signal it could send (D178).
      setInterval(() => {
        if (stopRequested(config.dataDir, process.pid)) void once();
      }, 1_000).unref();
    },
  );

program
  .command('stop')
  .description('Stop the Worklyn server running on this PC, even one whose terminal is gone')
  .addOption(new Option('-p, --port <port>', 'the port it runs on').env('WORKLYN_PORT'))
  .action(async (opts: { port?: string }) => {
    const log = createLogger('server');
    const { loadConfig } = await import('@worklyn/server');
    const config = loadConfig({
      ...process.env,
      ...(opts.port !== undefined && { WORKLYN_PORT: opts.port }),
    });
    const result = await stopWorklyn({ dataDir: config.dataDir, port: Number(config.port) });
    const cli = cliName();
    if (result.kind === 'none') {
      log.info(`No Worklyn is running on port ${config.port}.`);
    } else if (result.kind === 'service') {
      log.warn(
        `The Worklyn on port ${result.port} runs as the background service, which starts it again. Stop it with: ${cli} service uninstall server`,
      );
      process.exitCode = 1;
    } else if (result.kind === 'stopped') {
      log.success(
        `Stopped Worklyn${result.version ? ` v${result.version}` : ''} on port ${result.port}.`,
      );
    } else {
      log.error(
        `Could not stop the Worklyn on port ${result.port}${result.pid ? ` (process ${result.pid})` : ''}. Stop it with: ${process.platform === 'win32' ? `taskkill /PID ${result.pid || '<pid>'} /T /F` : `kill ${result.pid || '<pid>'}`}`,
      );
      process.exitCode = 1;
    }
  });

program
  .command('reset-password')
  .argument('[email]', 'whose password; the owner when there is only one')
  .description('Make a link to choose a new password, for a Worklyn that runs on this computer')
  .action(async (email: string | undefined) => {
    const { loadConfig, resetHere } = await import('@worklyn/server');
    const config = loadConfig();
    // For the desktop app: it asked the person already, and opens the page itself.
    if (process.env.WORKLYN_DESKTOP && process.send) {
      const checked = await checkPerson({ terminal: false });
      const result =
        checked === 'no' || checked === 'unable'
          ? { kind: checked === 'no' ? 'not_you' : 'cannot_ask' }
          : await resetHere(config, email ?? null).catch(() => ({ kind: 'failed' }));
      process.send(result, () => process.disconnect());
      return;
    }
    // Only for a person at a terminal: its output must not end up in a log or an agent's chat.
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.error('Run this yourself in a terminal (with Docker: docker exec -it).');
      process.exitCode = 1;
      return;
    }
    const checked = await checkPerson({
      terminal: true,
      onAsk: () => console.log('\n  To be sure it is you, type the password of this computer.'),
    });
    if (checked === 'no' || checked === 'unable') {
      console.error(`\n  ${notChecked(checked)}\n`);
      process.exitCode = 1;
      return;
    }
    if (checked === 'none') {
      console.log(
        '\n  This computer has no password to ask for, so anyone who can use it can do this.',
      );
    }
    const running = await runningOn(config.dataDir);
    const said = resetText(await resetHere(config, email ?? null), {
      origin: config.publicUrl ?? `http://localhost:${running?.port ?? config.port}`,
      running: !!running || !!(await worklynOnPort(Number(config.port))),
      dataDir: config.dataDir,
      cli: cliName(),
    });
    console.log(`\n${said.lines.map((l) => (l ? `  ${l}` : '')).join('\n')}\n`);
    if (!said.ok) process.exitCode = 1;
  });

program
  .command('doctor')
  .description('Check that this machine can run Worklyn')
  .action(async () => {
    const { loadConfig } = await import('@worklyn/server');
    const results = await runChecks(loadConfig().dataDir);
    console.log(`\n  ${paint('bold', 'Worklyn doctor')} ${paint('gray', `v${WORKLYN_VERSION}`)}\n`);
    console.log(formatChecks(results));
    const failed = results.some((r) => r.required && !r.ok);
    console.log(
      failed
        ? `\n  ${paint('red', 'Some required checks failed.')}\n`
        : `\n  ${paint('green', 'All required checks passed.')}\n`,
    );
    process.exitCode = failed ? 1 : 0;
  });

program
  .command('worker')
  .description('Run this machine as a worker for a Worklyn server')
  .addOption(
    new Option('--server <url>', 'server address, e.g. http://192.168.1.20:5690')
      .env('WORKLYN_SERVER')
      .makeOptionMandatory(),
  )
  .addOption(
    new Option(
      '--token <token>',
      'worker credential from the Workers page (prefer the env var)',
    ).env('WORKLYN_WORKER_TOKEN'),
  )
  .option('--concurrency <n>', 'tasks to run at once (the Workers page setting wins)', '2')
  .option('--no-auto-update', "don't follow the server's worker version (D78)")
  .addOption(new Option('--supervised', 'run under the auto-update supervisor').hideHelp())
  .addOption(new Option('--service', 'started by the background service').hideHelp())
  .action(
    async (opts: {
      server: string;
      token?: string;
      concurrency: string;
      autoUpdate: boolean;
      supervised?: boolean;
    }) => {
      const log = createLogger('worker');
      // The background service keeps the credential in a file only this user can read (D143).
      if (!opts.token && process.env.WORKLYN_WORKER_TOKEN_FILE) {
        try {
          opts.token =
            readFileSync(process.env.WORKLYN_WORKER_TOKEN_FILE, 'utf8').trim() || undefined;
        } catch {
          /* reported just below */
        }
      }
      if (!opts.token) {
        log.error('Missing worker credential. Set WORKLYN_WORKER_TOKEN or pass --token.');
        process.exitCode = 1;
        return;
      }
      let server: URL;
      try {
        server = new URL(opts.server);
      } catch {
        log.error(`Invalid --server address: ${opts.server}`);
        process.exitCode = 1;
        return;
      }
      const concurrency = Number(opts.concurrency);
      if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
        log.error('--concurrency must be a whole number from 1 to 8');
        process.exitCode = 1;
        return;
      }
      const plainHttp =
        server.protocol === 'http:' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(server.hostname);

      const dataDir = process.env.WORKLYN_DATA_DIR ?? join(homedir(), '.worklyn-worker');

      // Auto-update (D78): a small supervisor keeps the worker on the server's build, so an
      // update never needs an uninstall and reinstall. Only from a server whose package can't
      // be swapped on the way (see canAutoUpdateFrom).
      const autoUpdate = opts.autoUpdate && canAutoUpdateFrom(server);
      // The worker's start screen (D136): the logo, then one card like the server's, with what
      // to fix as hints instead of loose warning lines. Shown once, not again after an update.
      const showStart = async () => {
        await playIntro(`v${WORKLYN_VERSION} worker`);
        const rows: BannerRow[] = [
          {
            label: 'Server',
            value: server.origin,
            kind: 'url',
            ...(plainHttp && {
              hint: ['Plain HTTP: fine on your office network or a VPN, not on public Wi-Fi'],
            }),
          },
          { label: 'Machine', value: hostname() },
          { label: 'Data', value: dataDir },
          { label: 'Tasks at once', value: `up to ${concurrency} (the Workers page setting wins)` },
          autoUpdate
            ? { label: 'Updates', value: 'automatic, from the server', kind: 'muted' }
            : {
                label: 'Updates',
                value: 'off',
                kind: 'muted',
                hint: opts.autoUpdate
                  ? ['Over plain HTTP they need WORKLYN_ALLOW_HTTP_UPDATES=1 (trusted network)']
                  : ['Turned off with --no-auto-update'],
              },
        ];
        printBanner(`worker v${WORKLYN_VERSION}`, rows);
      };
      if (autoUpdate && !opts.supervised) {
        process.env.WORKLYN_WORKER_TOKEN = opts.token; // to the worker via env, not arguments
        await showStart();
        await superviseWorker({
          server: server.origin,
          dataDir,
          selfEntry: process.argv[1]!,
          args: ['--server', server.origin, '--concurrency', String(concurrency)],
          log: log.child('update'),
        });
        return;
      }

      // The credential is in hand: keep it out of the environment that every child process
      // (git, agents) would otherwise inherit.
      delete process.env.WORKLYN_WORKER_TOKEN;

      // Under the supervisor the banner is already on screen.
      if (!opts.supervised) await showStart();
      const { startWorker } = await import('@worklyn/worker');
      const handle = startWorker({
        serverUrl: server.origin,
        token: opts.token,
        dataDir,
        maxConcurrency: concurrency,
        claudeCommand: [process.env.WORKLYN_CLAUDE_BIN || 'claude'],
        log,
        // Refused for good (bad, duplicate or revoked credential): stop, don't loop.
        onFatal: () => process.exit(FATAL_EXIT_CODE),
      });

      const shutdown = async () => {
        log.info('Stopping…');
        await handle.stop();
        process.exit(0);
      };
      process.once('SIGINT', () => void shutdown());
      process.once('SIGTERM', () => void shutdown());
      if (opts.supervised) {
        listenForUpdates(handle);
        answerBusy(handle.busy);
      }
    },
  );

/* ---------- Background service (D143) ---------- */

/** Settings the service keeps, from this terminal: Worklyn's own, and PATH to find git and AIs. */
function serviceEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k === 'WORKLYN_WORKER_TOKEN' || k === 'WORKLYN_WORKER_TOKEN_FILE') continue;
    if (
      k.startsWith('WORKLYN_') ||
      k === 'PATH' ||
      k === 'Path' ||
      k.startsWith('CLAUDE_') ||
      k === 'CODEX_HOME'
    ) {
      env[k === 'Path' ? 'PATH' : k] = v;
    }
  }
  return { ...env, ...extra };
}

const service = program
  .command('service')
  .description("Run the Worklyn server or this machine's worker in the background, from sign-in");

service
  .command('install')
  .description('Start it now and whenever you sign in, with no terminal window')
  .argument('<kind>', 'server or worker')
  .option('--server <url>', 'worker: the server address, e.g. http://192.168.1.20:5690')
  .addOption(
    new Option('--token <token>', 'worker: its credential (prefer the env var)').env(
      'WORKLYN_WORKER_TOKEN',
    ),
  )
  .option('--host <host>', 'server: the address to listen on (e.g. 0.0.0.0 for teammates)')
  .option('--port <port>', 'server: the port')
  .option('--dry-run', 'only show what it would do')
  .action(
    (
      kind: string,
      opts: { server?: string; token?: string; host?: string; port?: string; dryRun?: boolean },
    ) => {
      const log = createLogger('service');
      if (kind !== 'server' && kind !== 'worker') {
        log.error('Say which: worklyn service install server, or worklyn service install worker');
        process.exitCode = 1;
        return;
      }
      let spec;
      let token: string | null = null;
      if (kind === 'worker') {
        if (!opts.server || !opts.token) {
          log.error(
            'A worker service needs --server and its credential (WORKLYN_WORKER_TOKEN), as shown on Add machine.',
          );
          process.exitCode = 1;
          return;
        }
        token = opts.token;
        const dir = serviceDir('worker');
        spec = serviceSpec(
          'worker',
          ['worker', '--server', opts.server, '--service'],
          serviceEnv({ WORKLYN_WORKER_TOKEN_FILE: join(dir, 'token') }),
        );
      } else {
        spec = serviceSpec(
          'server',
          ['start', '--no-open', '--service'],
          serviceEnv({
            ...(opts.host && { WORKLYN_HOST: opts.host }),
            ...(opts.port && { WORKLYN_PORT: opts.port }),
          }),
        );
      }
      try {
        const done = runSteps(installSteps(spec, process.platform, { token }), !!opts.dryRun);
        for (const line of done) log.info(`${opts.dryRun ? 'Would ' : ''}${line}`);
        if (!opts.dryRun) {
          log.success(
            `Worklyn ${kind} runs in the background now, and starts again when you sign in.`,
          );
          log.info(`Its log: ${spec.logFile}`);
          if (process.platform === 'linux') {
            log.info('To keep it running while you are signed out: loginctl enable-linger $USER');
          }
          if (kind === 'worker')
            log.info(
              'Close any terminal still running "worklyn worker" for this machine: one worker per credential.',
            );
        }
      } catch (err) {
        log.error(
          `Could not install the service: ${err instanceof Error ? err.message : String(err)}`,
        );
        process.exitCode = 1;
      }
    },
  );

service
  .command('uninstall')
  .description('Stop it and stop starting it at sign-in')
  .argument('<kind>', 'server or worker')
  .option('--dry-run', 'only show what it would do')
  .action((kind: string, opts: { dryRun?: boolean }) => {
    const log = createLogger('service');
    if (kind !== 'server' && kind !== 'worker') {
      log.error('Say which: worklyn service uninstall server, or worklyn service uninstall worker');
      process.exitCode = 1;
      return;
    }
    const spec = serviceSpec(kind, [], {});
    try {
      for (const line of runSteps(uninstallSteps(spec), !!opts.dryRun))
        log.info(`${opts.dryRun ? 'Would ' : ''}${line}`);
      if (!opts.dryRun) log.success(`The Worklyn ${kind} service is removed.`);
    } catch (err) {
      log.error(
        `Could not remove the service: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exitCode = 1;
    }
  });

service
  .command('status')
  .description('Show whether the server and worker services are installed and running')
  .action(() => {
    for (const kind of ['server', 'worker'] as const) {
      const spec = serviceSpec(kind, [], {});
      const { command, args } = statusCommand(spec);
      let state = 'not installed';
      try {
        const out = execFileSync(command, args, { stdio: 'pipe', windowsHide: true }).toString();
        state = /Running|state = running|^active/im.test(out)
          ? 'running'
          : 'installed, not running';
      } catch {
        /* not installed */
      }
      console.log(
        `  ${paint('bold', kind.padEnd(7))} ${state}${state !== 'not installed' ? paint('gray', `  (log: ${spec.logFile})`) : ''}`,
      );
    }
  });

// Said outright: inside the desktop app's own Node, commander would take these for Electron's (D232).
await program.parseAsync(process.argv, { from: 'node' });
