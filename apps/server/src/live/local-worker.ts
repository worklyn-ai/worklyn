import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Logger } from '@worklyn/shared/log';
import type { EngineId } from '@worklyn/shared';
import { startWorker, type EngineCommands, type WorkerHandle } from '@worklyn/worker';
import { ensureLocalWorker } from '../services/workers.js';

export interface LocalWorkerOptions {
  enabled: boolean;
  dataDir: string;
  claudeCommand: string[];
  /** Other coding AIs' commands (D96); their usual names when omitted. */
  engineCommands?: EngineCommands;
  /** Only these AIs (tests); every installed one when omitted. */
  engines?: EngineId[];
  log?: Logger;
}

/**
 * The built-in worker that makes `npx worklyn` work on one machine with no extra setup.
 * It uses exactly the same WebSocket protocol as remote workers.
 */
export class LocalWorker {
  private handle: WorkerHandle | null = null;
  private serverUrl: string | null = null;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly options: LocalWorkerOptions,
  ) {}

  /** Call after the server is listening, and again after first-run setup. */
  async ensureStarted(serverUrl?: string): Promise<void> {
    if (serverUrl) this.serverUrl = serverUrl;
    if (!this.options.enabled || this.handle || !this.serverUrl) return;
    const org = await this.db.selectFrom('organizations').select('id').executeTakeFirst();
    if (!org) return; // not set up yet
    const { token } = await ensureLocalWorker(this.db, org.id);
    this.handle = startWorker({
      serverUrl: this.serverUrl,
      token,
      dataDir: this.options.dataDir,
      claudeCommand: this.options.claudeCommand,
      ...(this.options.engineCommands && { engineCommands: this.options.engineCommands }),
      ...(this.options.engines && { engines: this.options.engines }),
      ...(this.options.log && { log: this.options.log }),
      // The server already reports this worker and its tasks.
      embedded: true,
    });
  }

  /** Tasks running on this machine right now. */
  busy(): number {
    return this.handle?.busy() ?? 0;
  }

  async stop(): Promise<void> {
    await this.handle?.stop();
    this.handle = null;
  }
}
