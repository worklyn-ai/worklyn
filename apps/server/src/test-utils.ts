import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import { buildApp } from './app.js';
import type { WorkerHub } from './live/worker-hub.js';

export const OWNER = {
  organizationName: 'Acme',
  name: 'Owner',
  email: 'owner@example.com',
  password: 'correct-horse-battery',
};

export interface TestApp {
  app: FastifyInstance;
  handle: DbHandle;
  /** Every route the server has, e.g. `/api/tasks/:id`. */
  routes?: string[];
  /** The same with their method, e.g. `GET /api/tasks/:id`. */
  endpoints?: string[];
  hub?: WorkerHub;
  close: () => Promise<void>;
}

/**
 * Fresh database + app per test: SQLite in memory, or PostgreSQL when WORKLYN_TEST_PG_URL is set
 * (CI runs some files on it, one at a time, because they share that database).
 */
export async function createTestApp(webDistDir?: string): Promise<TestApp> {
  const pgUrl = process.env.WORKLYN_TEST_PG_URL;
  const handle = connect(
    pgUrl ? { type: 'postgres', url: pgUrl } : { type: 'sqlite', file: ':memory:' },
  );
  if (pgUrl) {
    await sql`drop schema public cascade`.execute(handle.db);
    await sql`create schema public`.execute(handle.db);
  }
  await migrateToLatest(handle.db);
  const routes: string[] = [];
  const endpoints: string[] = [];
  let hub: WorkerHub | undefined;
  const app = await buildApp({
    db: handle.db,
    onRoute: (url, methods) => {
      routes.push(url);
      endpoints.push(...methods.map((m) => `${m} ${url}`));
    },
    onHub: (h) => (hub = h),
    ...(webDistDir && { webDistDir }),
  });
  return {
    app,
    handle,
    routes,
    endpoints,
    ...(hub && { hub }),
    close: async () => {
      await app.close();
      await handle.destroy();
    },
  };
}

export function sessionCookie(res: LightMyRequestResponse): string {
  const cookie = res.cookies.find((c) => c.name === 'worklyn_session');
  if (!cookie) throw new Error('No session cookie set');
  return `worklyn_session=${cookie.value}`;
}

/** Runs first-run setup and returns the owner's cookie header. */
export async function setupOwnerSession(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER });
  if (res.statusCode !== 201) throw new Error(`Setup failed: ${res.statusCode} ${res.body}`);
  return sessionCookie(res);
}
