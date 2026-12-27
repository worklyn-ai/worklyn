import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { connect, migrateToLatest } from '@worklyn/db';
import type { Logger } from '@worklyn/shared/log';
import { buildApp } from './app.js';
import { needsSetup } from './services/identity.js';
import type { ServerConfig } from './config.js';
import { lockData } from './data-lock.js';
import { allowedHostsFor } from './http/security.js';
import { LocalWorker } from './live/local-worker.js';
import { Backups } from './services/backups.js';
import { KeepAwake } from './services/keep-awake.js';
import { lanAddresses } from './routes/server-info.js';

export interface StartOptions extends ServerConfig {
  /** Worker install package served at /download/worklyn.tgz (D65). */
  workerPackage?: string | null;
  webDistDir?: string;
  /** Where server activity is printed. Silent when omitted. */
  log?: Logger;
}

export interface RunningServer {
  url: string;
  /** Addresses teammates can use (empty when the server only listens on this PC). */
  networkUrls: string[];
  /**
   * Before the first account exists: the one-time link that creates it (it carries the setup
   * token). Open this instead of `url`.
   */
  setupUrl: string | null;
  /** Tasks the built-in worker runs right now. */
  busy: () => number;
  close: () => Promise<void>;
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  await mkdir(options.dataDir, { recursive: true });
  // Before the database: a second, newer Worklyn must not even upgrade it.
  const unlock = await lockData(options.dataDir);
  const handle = connect(options.db);
  let app: FastifyInstance | undefined;
  try {
    await migrateToLatest(handle.db);
    // Fresh install: only someone who can see this server's output may create the owner.
    const setupToken = (await needsSetup(handle.db))
      ? randomBytes(24).toString('base64url')
      : undefined;
    const localWorker = new LocalWorker(handle.db, {
      enabled: options.localWorker,
      // Its own folder: agents' repos and run files never sit next to the server's database
      // and encryption key.
      dataDir: join(options.dataDir, 'worker'),
      claudeCommand: options.claudeCommand,
      ...(options.log && { log: options.log.child('worker') }),
    });
    const built = await buildApp({
      db: handle.db,
      localWorker,
      dataDir: options.dataDir,
      ...(options.webDistDir !== undefined && { webDistDir: options.webDistDir }),
      ...(options.workerPackage !== undefined && { workerPackage: options.workerPackage }),
      ...(options.log && { log: options.log.child('server') }),
      ...(options.publicUrl && { publicUrl: options.publicUrl }),
      trustProxy: options.trustProxy,
      ...(setupToken && { setupToken }),
      proxyHosts: options.allowedHosts,
      allowedHosts: allowedHostsFor({
        host: options.host,
        lanAddresses: lanAddresses(),
        machineName: hostname(),
        publicUrl: options.publicUrl,
        extra: options.allowedHosts,
      }),
    });
    app = built;
    await built.listen({ port: options.port, host: options.host });

    const address = built.server.address();
    const port = typeof address === 'object' && address ? address.port : options.port;
    // Loopback and "all interfaces" both open fine as localhost in this PC's browser.
    const allInterfaces = options.host === '0.0.0.0' || options.host === '::';
    const loopback = ['127.0.0.1', '::1', 'localhost'].includes(options.host);
    const displayHost = allInterfaces || loopback ? 'localhost' : options.host;
    // The local worker talks to us over loopback, unless we listen on one other address only.
    const workerHost = allInterfaces || loopback ? '127.0.0.1' : options.host;
    await localWorker.ensureStarted(
      `http://${workerHost.includes(':') ? `[${workerHost}]` : workerHost}:${port}`,
    );

    // Riding out sleep and crashes (D94): keep the computer awake while agents work, and a
    // daily copy of the database.
    const keepAwake = options.keepAwake
      ? new KeepAwake(handle.db, options.log?.child('server'))
      : null;
    keepAwake?.start();
    const backups =
      options.backups && options.db.type === 'sqlite'
        ? new Backups(handle.db, join(options.dataDir, 'backups'), options.log?.child('server'))
        : null;
    backups?.start();

    const url = `http://${displayHost}:${port}`;
    return {
      url,
      // In the fragment: never sent to the server in requests, never in its logs.
      setupUrl: setupToken ? `${options.publicUrl ?? url}/#setup=${setupToken}` : null,
      networkUrls: allInterfaces
        ? lanAddresses().map((ip) => `http://${ip}:${port}`)
        : loopback
          ? []
          : [`http://${options.host}:${port}`],
      busy: () => localWorker.busy(),
      close: async () => {
        keepAwake?.stop();
        backups?.stop();
        await localWorker.stop();
        await built.close();
        await handle.destroy();
        unlock();
      },
    };
  } catch (err) {
    // Stop the app's timers (lease sweeps, Flow sync) before the database goes away, or
    // they fire into a closed database and crash the process (e.g. when the port is busy).
    await app?.close().catch(() => undefined);
    await handle.destroy();
    unlock();
    throw err;
  }
}
