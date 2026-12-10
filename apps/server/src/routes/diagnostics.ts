import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { cleanupInputSchema, type CleanupResult, type Diagnostics } from '@worklyn/shared';
import { requireOwner } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import { cleanupStorage, detectDialect, readDiagnostics } from '../services/diagnostics.js';

/** Storage and health (D151): owners only. */
export async function diagnosticsRoutes(
  app: FastifyInstance,
  { db, dataDir }: { db: Kysely<Database>; dataDir: string },
) {
  let running = false;
  app.get('/api/admin/diagnostics', async (request): Promise<Diagnostics> => {
    requireOwner(request, db);
    return readDiagnostics(db, await detectDialect(db), dataDir);
  });
  app.post('/api/admin/cleanup', async (request, reply): Promise<CleanupResult | void> => {
    const scope = requireOwner(request, db);
    const { eventsDays } = parse(cleanupInputSchema, request.body);
    if (running) {
      reply.code(409).send({ error: 'busy', message: 'A cleanup is already running' });
      return;
    }
    running = true;
    try {
      return await cleanupStorage(scope, await detectDialect(db), eventsDays);
    } finally {
      running = false;
    }
  });
}
