import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { z } from 'zod';
import { aiChoiceSchema, usageQuerySchema, type AiOverview, type Usage } from '@worklyn/shared';
import { requireOwner, requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { aiOverview, setQuickFast, setWorkspaceAi } from '../services/ai.js';
import { audit } from '../services/context.js';
import { readUsage } from '../services/usage.js';

/** The workspace's coding AI (D96): what each machine has, and what new work uses. */
export async function aiRoutes(
  app: FastifyInstance,
  { db, hub, bus }: { db: Kysely<Database>; hub: WorkerHub; bus: LiveBus },
) {
  app.get('/api/ai', async (request): Promise<AiOverview> =>
    aiOverview(requireScope(request, db), hub.live),
  );

  /**
   * Usage (D131): runs, tokens and cost from Worklyn's own records, no AI asked. Your own by
   * default; the whole team only for owners.
   */
  app.get('/api/usage', async (request): Promise<Usage> => {
    const query = parse(usageQuerySchema, request.query);
    const scope = query.view === 'team' ? requireOwner(request, db) : requireScope(request, db);
    return readUsage(scope, query);
  });

  /** Owners choose the workspace's AI and model; agents, tasks and chats can still pick their own. */
  app.put('/api/ai', async (request): Promise<AiOverview> => {
    const scope = requireOwner(request, db);
    const choice = parse(aiChoiceSchema, request.body);
    await setWorkspaceAi(scope, choice);
    await audit(scope, 'workspace.ai_changed', { type: 'organization', id: scope.orgId }, choice);
    bus.publish(scope.orgId, { type: 'workers.updated' });
    void hub.dispatch();
    return aiOverview(scope, hub.live);
  });

  /** Owners choose whether quick tasks run on each AI's fastest model (D107). */
  app.put('/api/ai/quick', async (request): Promise<AiOverview> => {
    const scope = requireOwner(request, db);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), request.body);
    await setQuickFast(scope, enabled);
    await audit(
      scope,
      'workspace.quick_fast_changed',
      { type: 'organization', id: scope.orgId },
      {
        enabled,
      },
    );
    return aiOverview(scope, hub.live);
  });
}
