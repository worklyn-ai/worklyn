import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  installKind,
  updatePage,
  updateSteps,
  WORKLYN_VERSION,
  type ServerInfo,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { notFound } from '../http/errors.js';
import { knownUpdate } from '../services/update-check.js';

/** IPv4 addresses other machines on the network can use to reach this one. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) {
        out.push(a.address);
      }
    }
  }
  // Prefer the usual private ranges (home/office networks) first.
  const rank = (ip: string) =>
    ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3;
  return [...new Set(out)].sort((a, b) => rank(a) - rank(b));
}

/**
 * How teammates reach this Worklyn (D65): network addresses for invite links and worker
 * commands, and the worker install package served straight from this server.
 */
export async function serverInfoRoutes(
  app: FastifyInstance,
  { db, workerPackage }: { db: Kysely<Database>; workerPackage: string | null },
) {
  app.get('/api/server-info', async (request): Promise<ServerInfo> => {
    requireScope(request, db);
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : null;
    const host = typeof address === 'object' && address ? address.address : '';
    const kind = installKind(process.argv[1] ?? '', process.env);
    const onNetwork = host === '0.0.0.0' || host === '::' || host === '';
    return {
      version: WORKLYN_VERSION,
      reachableFromNetwork: onNetwork,
      networkUrls: port ? lanAddresses().map((ip) => `http://${ip}:${port}`) : [],
      workerPackage: Boolean(workerPackage && existsSync(workerPackage)),
      update: knownUpdate(),
      updateSteps: updateSteps(kind),
      updatePage: updatePage(kind),
    };
  });

  // Which build the package is (D78): workers compare it to update themselves.
  let cached: { mtime: number; build: string } | null = null;
  app.get('/download/worklyn.json', async () => {
    if (!workerPackage || !existsSync(workerPackage)) throw notFound('Worker package');
    const mtime = statSync(workerPackage).mtimeMs;
    if (cached?.mtime !== mtime) {
      const build = createHash('sha256').update(readFileSync(workerPackage)).digest('hex');
      cached = { mtime, build };
    }
    return { version: WORKLYN_VERSION, build: cached.build };
  });

  // Public: the package isn't secret, and a new machine has no credentials yet.
  app.get('/download/worklyn.tgz', async (_request, reply) => {
    if (!workerPackage || !existsSync(workerPackage)) throw notFound('Worker package');
    return reply
      .header('content-type', 'application/gzip')
      .header('content-length', statSync(workerPackage).size)
      .header('content-disposition', `attachment; filename="worklyn-${WORKLYN_VERSION}.tgz"`)
      .send(createReadStream(workerPackage));
  });
}
