import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import { buildApp } from './app.js';

export const OWNER = {
  organizationName: 'Acme',
  name: 'Owner',
  email: 'owner@example.com',
  password: 'correct-horse-battery',
};

export interface TestApp {
  app: FastifyInstance;
  handle: DbHandle;
  close: () => Promise<void>;
}

/** Fresh in-memory database + app per test. */
export async function createTestApp(webDistDir?: string): Promise<TestApp> {
  const handle = connect({ type: 'sqlite', file: ':memory:' });
  await migrateToLatest(handle.db);
  const app = await buildApp({ db: handle.db, ...(webDistDir && { webDistDir }) });
  return {
    app,
    handle,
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
