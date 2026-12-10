import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DbConfig } from '@worklyn/db';
import { DEFAULT_PORT } from '@worklyn/shared';

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  db: DbConfig;
  /** Run the built-in worker in this process (WORKLYN_LOCAL_WORKER=false to disable). */
  localWorker: boolean;
  /** How to start Claude Code (WORKLYN_CLAUDE_BIN overrides the PATH lookup). */
  claudeCommand: string[];
  /**
   * The address people use to reach Worklyn, e.g. https://worklyn.example.com
   * (WORKLYN_PUBLIC_URL). Used for sign-in redirects and added to the allowed host names.
   */
  publicUrl?: string;
  /**
   * Extra host names the server answers to (WORKLYN_ALLOWED_HOSTS, comma-separated), e.g. a
   * reverse proxy name. Requests for any other name are refused (DNS rebinding defense).
   */
  allowedHosts: string[];
  /** Behind a reverse proxy: trust its X-Forwarded-* headers (WORKLYN_TRUST_PROXY=true). */
  trustProxy: boolean;
  /** Stop this computer sleeping while agents work (WORKLYN_KEEP_AWAKE=false to allow it). */
  keepAwake: boolean;
  /** Daily database copies in <data>/backups (WORKLYN_BACKUPS=false to turn off). */
  backups: boolean;
}

/** Resolve configuration from environment variables with zero-setup defaults. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = env.WORKLYN_PORT ? Number(env.WORKLYN_PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid WORKLYN_PORT: ${env.WORKLYN_PORT}`);
  }
  const dataDir = env.WORKLYN_DATA_DIR ?? join(homedir(), '.worklyn');

  let publicUrl: string | undefined;
  if (env.WORKLYN_PUBLIC_URL) {
    let parsed: URL;
    try {
      parsed = new URL(env.WORKLYN_PUBLIC_URL);
    } catch {
      throw new Error(`Invalid WORKLYN_PUBLIC_URL: ${env.WORKLYN_PUBLIC_URL}`);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`WORKLYN_PUBLIC_URL must start with https:// or http://`);
    }
    publicUrl = parsed.origin;
  }

  const dbType = env.WORKLYN_DB_TYPE ?? 'sqlite';
  let db: DbConfig;
  if (dbType === 'sqlite') {
    db = { type: 'sqlite', file: env.WORKLYN_DB_FILE ?? join(dataDir, 'worklyn.db') };
  } else if (dbType === 'postgres') {
    if (!env.WORKLYN_DB_URL)
      throw new Error('WORKLYN_DB_URL is required when WORKLYN_DB_TYPE=postgres');
    db = { type: 'postgres', url: env.WORKLYN_DB_URL };
  } else {
    throw new Error(`Invalid WORKLYN_DB_TYPE: ${dbType} (use sqlite or postgres)`);
  }

  return {
    port,
    // Localhost by default; LAN/remote exposure is opt-in (architecture §9).
    host: env.WORKLYN_HOST ?? '127.0.0.1',
    dataDir,
    db,
    localWorker: env.WORKLYN_LOCAL_WORKER !== 'false',
    claudeCommand: [env.WORKLYN_CLAUDE_BIN || 'claude'],
    ...(publicUrl && { publicUrl }),
    allowedHosts: (env.WORKLYN_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
    trustProxy: env.WORKLYN_TRUST_PROXY === 'true' || env.WORKLYN_TRUST_PROXY === '1',
    keepAwake: env.WORKLYN_KEEP_AWAKE !== 'false',
    backups: env.WORKLYN_BACKUPS !== 'false',
  };
}
