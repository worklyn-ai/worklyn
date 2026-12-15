import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { cloneInputSchema, type Clone, type CloneReview } from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { answerChoice } from '../services/chat.js';
import {
  cloneSuggestedAnswer,
  getClone,
  latestCloneReview,
  updateClone,
} from '../services/clone.js';

/** Your shadow clone (D185), and its review of a task. */
export async function cloneRoutes(
  app: FastifyInstance,
  { db, bus, dispatch }: { db: Kysely<Database>; bus: LiveBus; dispatch: () => void },
) {
  app.get('/api/me/clone', async (request): Promise<Clone> => getClone(requireScope(request, db)));

  app.put('/api/me/clone', async (request): Promise<Clone> =>
    updateClone(requireScope(request, db), parse(cloneInputSchema, request.body)),
  );

  app.get<{ Params: { id: string } }>(
    '/api/tasks/:id/clone-review',
    async (request): Promise<CloneReview | null> =>
      latestCloneReview(requireScope(request, db), request.params.id),
  );

  /** "Use this answer" (D186): you answer the agent with your clone's suggestion. */
  app.post<{ Params: { id: string } }>(
    '/api/tasks/:id/clone-review/use',
    async (request): Promise<{ ok: true }> => {
      const scope = requireScope(request, db);
      const q = await cloneSuggestedAnswer(scope, request.params.id);
      await answerChoice(scope, bus, q.conversationId, q.messageId, q.answer);
      dispatch();
      return { ok: true };
    },
  );
}
