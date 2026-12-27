import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  askingSettingsInputSchema,
  followUpSchema,
  requestActionSchema,
  requestFormSchema,
  sendPartsSchema,
  sendRequestSchema,
  type AskingSettings,
  type Conversation,
  type DraftListItem,
  type Request,
  type RequestProject,
  type RequestSummary,
  type WorkRequest,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import {
  confirmDraft,
  deleteDraft,
  draftPage,
  draftPolicy,
  listDrafts,
  openDraft,
  requestOfWork,
} from '../services/request-drafts.js';
import { askingSettings, discussRequest, setAskingSettings } from '../services/request-people.js';
import {
  actOnRequest,
  getRequest,
  listRequests,
  removeRequest,
  requestProjects,
  sendFollowUp,
  sendForm,
  sendParts,
  sendRequest,
} from '../services/requests.js';

type IdParams = { Params: { id: string } };

/** Requests from people who don't build (D218). What each person may do is in the service. */
export async function requestRoutes(
  app: FastifyInstance,
  {
    db,
    bus,
    repos,
    dispatch,
  }: { db: Kysely<Database>; bus: LiveBus; repos: ServerRepos; dispatch: () => void },
) {
  app.get('/api/requests', async (request): Promise<RequestSummary[]> =>
    listRequests(requireScope(request, db)),
  );

  app.get('/api/request-projects', async (request): Promise<RequestProject[]> =>
    requestProjects(requireScope(request, db)),
  );

  app.post('/api/requests', async (request, reply): Promise<Request> => {
    const sent = await sendRequest(
      requireScope(request, db),
      bus,
      parse(sendRequestSchema, request.body),
    );
    reply.code(201);
    return sent;
  });

  /** Written by hand: how clients ask (D224). */
  app.post('/api/request-forms', async (request, reply): Promise<Request> => {
    const sent = await sendForm(
      requireScope(request, db),
      bus,
      parse(requestFormSchema, request.body),
    );
    reply.code(201);
    return sent;
  });

  /** A big need as several requests (D221). */
  app.post('/api/request-parts', async (request, reply): Promise<{ ids: string[] }> => {
    const ids = await sendParts(
      requireScope(request, db),
      bus,
      parse(sendPartsSchema, request.body),
    );
    reply.code(201);
    return { ids };
  });

  /** The request a goal or task was started for, or null (D249). */
  app.get<{ Querystring: { taskId?: string; goalId?: string } }>(
    '/api/work-request',
    async (request): Promise<{ request: WorkRequest | null }> => ({
      request: await requestOfWork(requireScope(request, db), {
        taskId: String(request.query.taskId ?? ''),
        goalId: String(request.query.goalId ?? ''),
      }),
    }),
  );

  app.get<IdParams>('/api/requests/:id', async (request): Promise<Request> =>
    getRequest(requireScope(request, db), request.params.id),
  );

  app.delete<IdParams>('/api/requests/:id', async (request, reply) => {
    await removeRequest(requireScope(request, db), bus, request.params.id);
    return reply.code(204).send();
  });

  /** A developer talks it through with the AI before it starts (D220). */
  app.post<IdParams>('/api/requests/:id/discuss', async (request): Promise<Conversation> =>
    discussRequest(requireScope(request, db), request.params.id),
  );

  app.get('/api/me/asking', async (request): Promise<AskingSettings> =>
    askingSettings(requireScope(request, db)),
  );

  app.patch('/api/me/asking', async (request): Promise<AskingSettings> =>
    setAskingSettings(requireScope(request, db), parse(askingSettingsInputSchema, request.body)),
  );

  app.get('/api/request-drafts', async (request): Promise<DraftListItem[]> =>
    listDrafts(requireScope(request, db)),
  );

  /** A draft as a page, for the locked frame that shows it (D219). */
  app.get<IdParams>('/api/request-drafts/:id', async (request, reply) => {
    const draft = await openDraft(requireScope(request, db), request.params.id);
    const nonce = randomBytes(16).toString('base64');
    return reply
      .header('Content-Security-Policy', draftPolicy(nonce))
      .header('X-Frame-Options', 'SAMEORIGIN')
      .header('Cache-Control', 'private, no-store')
      .type('text/html; charset=utf-8')
      .send(draftPage(draft, nonce));
  });

  app.delete<IdParams>('/api/request-drafts/:id', async (request, reply) => {
    await deleteDraft(requireScope(request, db), bus, request.params.id);
    return reply.code(204).send();
  });

  app.post<IdParams>('/api/request-drafts/:id/confirm', async (request, reply) => {
    await confirmDraft(requireScope(request, db), bus, request.params.id);
    return reply.code(204).send();
  });

  /** Something to fix or change once it is done (D227). */
  app.post<IdParams>('/api/requests/:id/follow-ups', async (request, reply): Promise<Request> => {
    const sent = await sendFollowUp(
      requireScope(request, db),
      bus,
      request.params.id,
      parse(followUpSchema, request.body),
    );
    reply.code(201);
    return sent;
  });

  app.post<IdParams>('/api/requests/:id/act', async (request): Promise<Request> => {
    const done = await actOnRequest(
      requireScope(request, db),
      bus,
      request.params.id,
      parse(requestActionSchema, request.body),
      { repos },
    );
    dispatch();
    return done;
  });
}
