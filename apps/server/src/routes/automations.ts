import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { Database } from '@worklyn/db';
import {
  automationCreateSchema,
  automationUpdateSchema,
  inboxViewSchema,
  type Automation,
  type AutomationRunPage,
  type Inbox,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { assertDraftMessage, markDraftUsed } from '../services/chat.js';
import {
  createAutomation,
  deleteAutomation,
  listAutomations,
  pageRuns,
  updateAutomation,
  WEBHOOK_PATH,
  type AutomationEngine,
} from '../services/automations.js';
import { getInbox, markRead } from '../services/notifications.js';

type IdParams = { Params: { id: string } };

const inboxQuerySchema = z.object({
  view: inboxViewSchema.optional(),
  before: z.string().max(200).optional(),
});
const markReadSchema = z.object({ ids: z.array(z.string()).max(200).optional() });
const decisionSchema = z.object({ approve: z.boolean() });

/** Automations and the Inbox (D110). */
export async function automationRoutes(
  app: FastifyInstance,
  { db, bus, engine }: { db: Kysely<Database>; bus: LiveBus; engine: AutomationEngine },
) {
  const changed = (orgId: string) => {
    bus.publish(orgId, { type: 'automations.updated' });
    void engine.reschedule();
  };

  app.get<{ Querystring: { projectId?: string } }>(
    '/api/automations',
    async (request): Promise<Automation[]> =>
      listAutomations(requireScope(request, db), request.query.projectId || undefined),
  );

  app.get<IdParams & { Querystring: { limit?: string; offset?: string } }>(
    '/api/automations/:id/runs',
    async (request): Promise<AutomationRunPage> =>
      pageRuns(requireScope(request, db), request.params.id, {
        limit: Math.min(100, Math.max(1, Math.trunc(Number(request.query.limit)) || 10)),
        offset: Math.max(0, Math.trunc(Number(request.query.offset)) || 0),
      }),
  );

  app.post('/api/automations', async (request, reply): Promise<Automation> => {
    const scope = requireScope(request, db);
    const { fromMessageId, ...input } = parse(automationCreateSchema, request.body);
    // Made from an AI draft: check the draft first, then mark it used.
    const conversationId = fromMessageId
      ? await assertDraftMessage(scope, fromMessageId, 'automation')
      : null;
    const automation = await createAutomation(scope, input);
    if (conversationId && fromMessageId) {
      await markDraftUsed(scope, bus, conversationId, fromMessageId, {
        automationId: automation.id,
      });
    }
    changed(scope.orgId);
    reply.code(201);
    return automation;
  });

  app.patch<IdParams>('/api/automations/:id', async (request): Promise<Automation> => {
    const scope = requireScope(request, db);
    const automation = await updateAutomation(
      scope,
      request.params.id,
      parse(automationUpdateSchema, request.body),
    );
    changed(scope.orgId);
    return automation;
  });

  app.delete<IdParams>('/api/automations/:id', async (request, reply) => {
    const scope = requireScope(request, db);
    await deleteAutomation(scope, request.params.id);
    changed(scope.orgId);
    return reply.code(204).send();
  });

  app.post<IdParams>('/api/automations/:id/run', async (request): Promise<Automation> =>
    engine.runNow(requireScope(request, db), request.params.id),
  );

  // A person approves or declines a flow's waiting step (D116).
  app.post<IdParams>('/api/automations/runs/:id/decision', async (request) => {
    const { approve } = parse(decisionSchema, request.body);
    return engine.decide(requireScope(request, db), request.params.id, approve);
  });

  // A new webhook secret (D115), shown once.
  app.post<IdParams>('/api/automations/:id/webhook-secret', async (request) =>
    engine.newWebhookSecret(requireScope(request, db), request.params.id),
  );

  app.get('/api/inbox', async (request): Promise<Inbox> =>
    getInbox(requireScope(request, db), parse(inboxQuerySchema, request.query)),
  );

  app.post('/api/inbox/read', async (request, reply) => {
    const { ids } = parse(markReadSchema, request.body ?? {});
    await markRead(requireScope(request, db), bus, ids);
    return reply.code(204).send();
  });
}

/**
 * Webhook calls (D115): outside /api and without a session, proven by the automation's own
 * secret. The body is read as text (signatures cover the exact bytes) and kept small.
 */
export async function automationHookRoutes(
  app: FastifyInstance,
  { engine }: { engine: AutomationEngine },
) {
  // Only in this plugin: every body arrives as plain text, at most 64 KB.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_req, body, done) =>
    done(null, body),
  );
  app.post<IdParams>(`${WEBHOOK_PATH}/:id`, async (request, reply) => {
    const body = typeof request.body === 'string' ? request.body : '';
    const result = await engine.webhook(request.params.id, request.headers, body);
    return reply.code(result.status).send({ message: result.message });
  });
}
