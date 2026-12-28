import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  acceptProposalSchema,
  conversationInputSchema,
  conversationUpdateSchema,
  sendMessageSchema,
  type Conversation,
  type ConversationDetail,
} from '@worklyn/shared';
import { onlyAsks, requireScope } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { tellDeleted } from '../services/notifications.js';
import {
  acceptProposal,
  setProposalAside,
  answerChoice,
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  runningAnswer,
  updateConversation,
  sendMessage,
} from '../services/chat.js';

type IdParams = { Params: { id: string } };

/** Chat (D69): everyone on the team can chat about projects and tasks. */
export async function chatRoutes(
  app: FastifyInstance,
  {
    db,
    bus,
    dispatch = () => undefined,
    cancel = async () => undefined,
  }: {
    db: Kysely<Database>;
    bus: LiveBus;
    /** Hand new work to a machine now instead of at the next queue check (D95). */
    dispatch?: () => void;
    /** Stop a run, by its execution's id. */
    cancel?: (executionId: string) => Promise<void>;
  },
) {
  app.get<{ Querystring: { projectId?: string; taskId?: string; purpose?: string } }>(
    '/api/conversations',
    async (request): Promise<Conversation[]> =>
      listConversations(requireScope(request, db), {
        ...(request.query.projectId && { projectId: request.query.projectId }),
        ...(request.query.taskId && { taskId: request.query.taskId }),
        requests: onlyAsks(request) || request.query.purpose === 'request',
      }),
  );

  app.post('/api/conversations', async (request, reply): Promise<Conversation> => {
    const scope = requireScope(request, db);
    const input = parse(conversationInputSchema, request.body);
    // Designing an agent with the AI (D100) is for those who may create agents.
    if (input.purpose === 'agent' && request.me!.user.role !== 'owner') {
      throw new HttpError(403, 'forbidden', 'Only workspace owners create agents');
    }
    // Reading a project (D248) is started from its page, one at a time.
    if (input.purpose === 'study' || input.purpose === 'kit') {
      throw new HttpError(400, 'validation_error', 'Start this from the project’s page');
    }
    reply.code(201);
    // Business people only ask for work (D218).
    if (onlyAsks(request)) {
      return createConversation(scope, { ...input, taskId: null, purpose: 'request' });
    }
    return createConversation(scope, input);
  });

  app.get<IdParams>('/api/conversations/:id', async (request): Promise<ConversationDetail> =>
    getConversation(requireScope(request, db), request.params.id),
  );

  app.patch<IdParams>('/api/conversations/:id', async (request): Promise<Conversation> => {
    const changes = parse(conversationUpdateSchema, request.body);
    return updateConversation(requireScope(request, db), request.params.id, changes);
  });

  app.delete<IdParams>('/api/conversations/:id', async (request, reply) => {
    const scope = requireScope(request, db);
    const { id } = request.params;
    const answering = await runningAnswer(scope, id);
    await deleteConversation(scope, id);
    // Nobody will read the answer that is being written.
    if (answering) await cancel(answering);
    await tellDeleted(db, bus, scope.orgId, `/chat/${id}`);
    return reply.code(204).send();
  });

  app.post<IdParams>(
    '/api/conversations/:id/messages',
    async (request): Promise<ConversationDetail> => {
      const detail = await sendMessage(
        requireScope(request, db),
        bus,
        request.params.id,
        parse(sendMessageSchema, request.body),
      );
      dispatch();
      return detail;
    },
  );

  /** Stop the answer being written in your own chat (D218). */
  app.post<IdParams>('/api/conversations/:id/stop', async (request, reply) => {
    const id = await runningAnswer(requireScope(request, db), request.params.id);
    if (id) await cancel(id);
    return reply.code(204).send();
  });

  /** Answer a question card with one of its options, or in their own words (D174). */
  app.post<{ Params: { id: string; messageId: string }; Body: { choice?: string } }>(
    '/api/conversations/:id/messages/:messageId/choose',
    async (request): Promise<ConversationDetail> => {
      const detail = await answerChoice(
        requireScope(request, db),
        bus,
        request.params.id,
        request.params.messageId,
        String(request.body?.choice ?? ''),
      );
      dispatch();
      return detail;
    },
  );

  /** "Not now" on a suggestion, or "Show it" again (D166). */
  app.post<{ Params: { id: string; messageId: string }; Body: { aside?: boolean } }>(
    '/api/conversations/:id/messages/:messageId/aside',
    async (request): Promise<ConversationDetail> =>
      setProposalAside(
        requireScope(request, db),
        bus,
        request.params.id,
        request.params.messageId,
        request.body?.aside !== false,
      ),
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    '/api/conversations/:id/messages/:messageId/accept',
    async (request): Promise<ConversationDetail> => {
      const { proposal, assigneeId, managerPlans } = parse(acceptProposalSchema, request.body);
      const detail = await acceptProposal(
        requireScope(request, db),
        bus,
        request.params.id,
        request.params.messageId,
        proposal,
        { assigneeId: assigneeId ?? null, managerPlans: managerPlans ?? false },
      );
      dispatch();
      return detail;
    },
  );
}
