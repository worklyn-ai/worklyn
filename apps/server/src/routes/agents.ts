import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { agentCreateSchema, agentUpdateSchema, type Agent } from '@worklyn/shared';
import { requireScope, requireOwner } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { assertDraftMessage, markDraftUsed } from '../services/chat.js';
import { createAgent, deleteAgent, getAgent, listAgents, updateAgent } from '../services/agents.js';

type IdParams = { Params: { id: string } };

export async function agentRoutes(
  app: FastifyInstance,
  { db, bus }: { db: Kysely<Database>; bus: LiveBus },
) {
  app.get('/api/agents', async (request): Promise<Agent[]> =>
    listAgents(requireScope(request, db)),
  );

  app.get<IdParams>('/api/agents/:id', async (request): Promise<Agent> =>
    getAgent(requireScope(request, db), request.params.id),
  );

  // Agent studio (D73): owners make custom agents.
  app.post('/api/agents', async (request, reply): Promise<Agent> => {
    const scope = requireOwner(request, db);
    const { fromMessageId, ...input } = parse(agentCreateSchema, request.body);
    // Made from an AI draft (D100): check the draft first, then mark it used.
    const conversationId = fromMessageId
      ? await assertDraftMessage(scope, fromMessageId, 'agent')
      : null;
    const agent = await createAgent(scope, input);
    if (conversationId && fromMessageId) {
      await markDraftUsed(scope, bus, conversationId, fromMessageId, { agentId: agent.id });
    }
    reply.code(201);
    return agent;
  });

  app.patch<IdParams>('/api/agents/:id', async (request): Promise<Agent> => {
    const scope = requireOwner(request, db);
    const changes = parse(agentUpdateSchema, request.body);
    return updateAgent(scope, request.params.id, changes);
  });

  app.delete<IdParams>('/api/agents/:id', async (request, reply) => {
    await deleteAgent(requireOwner(request, db), request.params.id);
    return reply.code(204).send();
  });
}
