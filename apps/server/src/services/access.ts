import { sql, type Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { isBuilder, type UserRole } from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import type { Scope } from './context.js';

/*
 * Which projects a person can open (D217). Someone invited to some projects sees nothing of the
 * others: not their tasks, goals, chats, automations, files, live activity or Inbox items, and
 * their computers get none of their code. Owners, and Worklyn itself, open every project.
 *
 * Two layers: every Scope says which projects it can open and the queries follow it, and
 * `gateOf` checks the subject of each request before its route runs.
 */

/**
 * The projects a person can open; null: all of them. Someone unknown opens none, and neither do
 * Business people (D218) and clients (D224): no code, no agents' work, nothing assigned to them.
 * What they ask for is in `requestProjectsOf`.
 */
export async function projectsOf(
  db: Kysely<Database>,
  userId: string | null,
): Promise<string[] | null> {
  // Work nobody asked for by name is Worklyn's own.
  if (!userId) return null;
  const user = await db
    .selectFrom('users')
    .select(['role', 'all_projects'])
    .where('id', '=', userId)
    .executeTakeFirst();
  if (!user) return [];
  if (!isBuilder(user.role)) return [];
  if (user.role === 'owner' || Number(user.all_projects) === 1) return null;
  return chosenProjects(db, userId);
}

/** The projects a person can send requests for and follow them in (D218); null: all. */
export async function requestProjectsOf(
  db: Kysely<Database>,
  userId: string,
): Promise<string[] | null> {
  const user = await db
    .selectFrom('users')
    .select(['role', 'all_projects'])
    .where('id', '=', userId)
    .executeTakeFirst();
  if (!user) return [];
  // Someone from outside (D224) only ever has the projects chosen for them.
  if (user.role === 'client') return chosenProjects(db, userId);
  if (user.role === 'owner' || Number(user.all_projects) === 1) return null;
  return chosenProjects(db, userId);
}

/** Whether this person is a client (D224), inside a query. */
const isClient = (userId: string | null) =>
  sql<boolean>`exists (select 1 from users as viewer where viewer.id = ${userId ?? ''} and viewer.role = 'client')`;

/**
 * For queries on `requests`: a client sees only those of their own company (D224); a member sees
 * all but the ones Business looks at first (D230). Beside the check of the project, never in
 * place of it.
 */
export const requestsSeenBy = (userId: string | null) =>
  sql<boolean>`((not ${isClient(userId)} or requests.client_id = (select client_id from users where id = ${userId ?? ''})) and (requests.with_business = 0 or not exists (select 1 from users as viewer where viewer.id = ${userId ?? ''} and viewer.role = 'member')))`;

/** Whether this person may know about this request, when they can open its project. */
export async function seesRequest(
  db: Kysely<Database>,
  userId: string | null,
  requestId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('requests')
    .select('requests.id')
    .where('requests.id', '=', requestId)
    .where(requestsSeenBy(userId))
    .executeTakeFirst();
  return !!row;
}

async function chosenProjects(db: Kysely<Database>, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('project_members')
    .select('project_id')
    .where('user_id', '=', userId)
    .execute();
  return rows.map((r) => r.project_id);
}

/** Acting for a person outside a request: an automation's creator, a Telegram button, a clone. */
export async function scopeOf(
  db: Kysely<Database>,
  orgId: string,
  userId: string | null,
): Promise<Scope> {
  return {
    db,
    orgId,
    actor: { type: 'user', id: userId },
    projects: await projectsOf(db, userId),
  };
}

export const opens = (projects: string[] | null, projectId: string) =>
  projects === null || projects.includes(projectId);

export const canOpen = (scope: Pick<Scope, 'projects'>, projectId: string) =>
  opens(scope.projects, projectId);

/** For `where project_id in (…)`: never an empty list, which Postgres refuses. */
export const idsIn = (projects: string[]) => (projects.length ? projects : ['']);

/** A hidden project looks like one that doesn't exist. */
export function assertOpen(scope: Pick<Scope, 'projects'>, projectId: string): void {
  if (!canOpen(scope, projectId)) throw notFound('Project');
}

export type Subject =
  | 'project'
  | 'task'
  | 'goal'
  | 'conversation'
  | 'automation'
  | 'run'
  | 'memory'
  | 'share'
  | 'request'
  | 'draft';

/** The project something belongs to; null when it doesn't exist (any more). */
export async function projectOf(
  db: Kysely<Database>,
  subject: Subject,
  id: string,
): Promise<string | null> {
  switch (subject) {
    case 'project':
      return id;
    case 'run': {
      const run = await db
        .selectFrom('automation_runs')
        .innerJoin('automations', 'automations.id', 'automation_runs.automation_id')
        .select('automations.project_id')
        .where('automation_runs.id', '=', id)
        .executeTakeFirst();
      return run?.project_id ?? null;
    }
    case 'share': {
      const link = await db
        .selectFrom('share_links')
        .select(['kind', 'subject_id'])
        .where('id', '=', id)
        .executeTakeFirst();
      return link ? projectOf(db, link.kind === 'goal' ? 'goal' : 'task', link.subject_id) : null;
    }
    default: {
      const table = (
        {
          task: 'tasks',
          goal: 'goals',
          conversation: 'conversations',
          automation: 'automations',
          memory: 'memories',
          request: 'requests',
          draft: 'request_drafts',
        } as const
      )[subject];
      const row = await db
        .selectFrom(table)
        .select('project_id')
        .where('id', '=', id)
        .executeTakeFirst();
      return row?.project_id ?? null;
    }
  }
}

/** The project an Inbox item's link leads to; null when it is about no single project. */
export async function projectOfLink(
  db: Kysely<Database>,
  link: string | null,
): Promise<string | null> {
  const m = /^\/(?:(tasks|goals|chat|requests)\/|automations\?run=)([\w-]+)/.exec(link ?? '');
  if (!m) return null;
  const subject =
    m[1] === 'tasks'
      ? 'task'
      : m[1] === 'goals'
        ? 'goal'
        : m[1] === 'chat'
          ? 'conversation'
          : m[1] === 'requests'
            ? 'request'
            : 'run';
  return projectOf(db, subject, m[2]!);
}

/** What a request's `:id` is, by its route. First match wins. */
const GATES: [RegExp, Subject][] = [
  [/^\/api\/projects\/:id(\/|$)/, 'project'],
  [/^\/api\/tasks\/:id(\/|$)/, 'task'],
  [/^\/api\/goals\/:id(\/|$)/, 'goal'],
  [/^\/api\/conversations\/:id(\/|$)/, 'conversation'],
  [/^\/api\/automations\/runs\/:id(\/|$)/, 'run'],
  [/^\/api\/automations\/:id(\/|$)/, 'automation'],
  [/^\/api\/memories\/:id(\/|$)/, 'memory'],
  [/^\/api\/share-links\/:linkId$/, 'share'],
  [/^\/api\/requests\/:id(\/|$)/, 'request'],
  [/^\/api\/request-drafts\/:id(\/|$)/, 'draft'],
];
/** Where a request can name a project besides its address. */
const FIELDS = ['projectId', 'harnessFrom'];

/** Whether a route's `:id` is checked here (tests make sure every route is thought of). */
export const isGated = (route: string) => GATES.some(([r]) => r.test(route));

/** Refuses a request about a project this person can't open, before its route runs. */
export async function gateRequest(
  db: Kysely<Database>,
  projects: string[],
  request: { route: string; params: unknown; query: unknown; body: unknown; userId: string },
): Promise<void> {
  const params = (request.params ?? {}) as Record<string, string>;
  const gate = GATES.find(([route]) => route.test(request.route));
  if (gate) {
    const project = await projectOf(db, gate[1], params['id'] ?? params['linkId'] ?? '');
    // Something that doesn't exist: the route says so itself.
    if (project !== null && !projects.includes(project)) throw notFound('Page');
  }
  for (const from of [request.query, request.body]) {
    if (!from || typeof from !== 'object') continue;
    for (const field of FIELDS) {
      // `?projectId=a&projectId=b` arrives as a list.
      for (const id of [(from as Record<string, unknown>)[field]].flat()) {
        if (typeof id === 'string' && id && !projects.includes(id)) throw notFound('Project');
      }
    }
  }
}

/**
 * Files, for everyone (D258), also people who open every project: one that wasn't sent yet, or
 * was sent in someone else's private chat, is only its owner's.
 */
export async function gateFiles(
  db: Kysely<Database>,
  projects: string[] | null,
  request: { route: string; params: unknown; query: unknown; body: unknown; userId: string },
): Promise<void> {
  const ids: unknown[] = [];
  if (request.route === '/api/attachments/:id') {
    ids.push((request.params as Record<string, string> | null)?.['id'] ?? '');
  }
  // Sending a file on shows it to the agent, and lets the task's people open it.
  for (const from of [request.query, request.body]) {
    const sent = from && typeof from === 'object' ? (from as Record<string, unknown>) : {};
    if (Array.isArray(sent['attachmentIds'])) ids.push(...sent['attachmentIds'].slice(0, 20));
  }
  for (const id of new Set(ids)) {
    if (typeof id === 'string' && !(await seesFile(db, projects, id, request.userId))) {
      throw notFound('Attachment');
    }
  }
}

/** A file is seen by who added it, and where the task or chat it was sent to can be opened. */
async function seesFile(
  db: Kysely<Database>,
  projects: string[] | null,
  id: string,
  userId: string,
) {
  const file = await db
    .selectFrom('attachments')
    .select(['id', 'created_by'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!file) return false;
  if (file.created_by === userId) return true;
  if (await sentWithRequest(db, projects, file.id, userId)) return true;
  const open = idsIn(projects ?? []);
  const task = await db
    .selectFrom('tasks')
    .select('id')
    .$if(projects !== null, (q) => q.where('project_id', 'in', open))
    .where('kind', '!=', 'chat')
    .where('attachments', 'like', `%"${file.id}"%`)
    .executeTakeFirst();
  if (task) return true;
  // Screenshots a UI kit was compared with (D254) show on the project's page.
  const kit = await db
    .selectFrom('project_kits')
    .select('id')
    .$if(projects !== null, (q) => q.where('project_id', 'in', open))
    .where('pictures', 'like', `%"${file.id}"%`)
    .executeTakeFirst();
  if (kit) return true;
  const message = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select('messages.id')
    .$if(projects !== null, (q) => q.where('conversations.project_id', 'in', open))
    // Someone else's private chat stays theirs (D76).
    .where((eb) =>
      eb.or([
        eb('conversations.task_id', 'is not', null),
        eb('conversations.created_by', '=', userId),
      ]),
    )
    .where('messages.attachments', 'like', `%"${file.id}"%`)
    .executeTakeFirst();
  return !!message;
}

/** Files sent with a request are seen by everyone who can open it (D218). */
async function sentWithRequest(
  db: Kysely<Database>,
  projects: string[] | null,
  fileId: string,
  userId: string,
) {
  const request = await db
    .selectFrom('requests')
    .select('requests.id')
    .where(requestsSeenBy(userId))
    .$if(projects !== null, (q) => q.where('project_id', 'in', idsIn(projects ?? [])))
    .where((eb) =>
      eb.or([
        eb('attachments', 'like', `%"${fileId}"%`),
        // Or with a message in its conversation (D219).
        eb.exists(
          eb
            .selectFrom('request_events')
            .select('request_events.id')
            .whereRef('request_events.request_id', '=', 'requests.id')
            .where('request_events.attachments', 'like', `%"${fileId}"%`)
            // What the team keeps to itself (D224).
            .where((e) =>
              e.or([e('request_events.internal', '=', 0), sql<boolean>`not ${isClient(userId)}`]),
            ),
        ),
      ]),
    )
    .executeTakeFirst();
  return !!request;
}

/**
 * Files of a client's request that Business still looks at (D230): closed to members, also to
 * those who open every project and so pass no other check here.
 */
export async function assertNotHeld(
  db: Kysely<Database>,
  fileId: string,
  userId: string | null,
): Promise<void> {
  const held = await db
    .selectFrom('requests')
    .select('requests.id')
    .where('with_business', '=', 1)
    .where(sql<boolean>`not ${requestsSeenBy(userId)}`)
    .where((eb) =>
      eb.or([
        eb('attachments', 'like', `%"${fileId}"%`),
        eb.exists(
          eb
            .selectFrom('request_events')
            .select('request_events.id')
            .whereRef('request_events.request_id', '=', 'requests.id')
            .where('request_events.attachments', 'like', `%"${fileId}"%`),
        ),
      ]),
    )
    .executeTakeFirst();
  if (held) throw notFound('Attachment');
}

/**
 * Everything a Business person's browser may ask the server for (D218). Anything else is
 * refused, so a new route is closed to them until someone adds it here on purpose.
 */
const BUSINESS_ROUTES = new Set([
  'GET /api/health',
  'GET /api/setup',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'GET /api/auth/me',
  'GET /api/events',
  'GET /api/inbox',
  'POST /api/inbox/read',
  'PATCH /api/me/profile',
  'PUT /api/me/password',
  'GET /api/me/asking',
  'PATCH /api/me/asking',
  'PUT /api/me/avatar',
  'DELETE /api/me/avatar',
  'GET /api/avatars/:id',
  'GET /api/project-logos',
  'GET /api/project-logos/:id',
  'POST /api/attachments',
  'GET /api/attachments/:id',
  'GET /api/conversations',
  'POST /api/conversations',
  'GET /api/conversations/:id',
  'PATCH /api/conversations/:id',
  'DELETE /api/conversations/:id',
  'POST /api/conversations/:id/messages',
  'POST /api/conversations/:id/messages/:messageId/choose',
  'POST /api/conversations/:id/stop',
  // Which AI answers in their chat (D243), without machines or accounts.
  'GET /api/ai',
  'GET /api/requests',
  'POST /api/requests',
  'POST /api/request-parts',
  'GET /api/requests/:id',
  'DELETE /api/requests/:id',
  'POST /api/requests/:id/act',
  'POST /api/requests/:id/follow-ups',
  'GET /api/request-projects',
  'GET /api/request-drafts',
  'GET /api/request-drafts/:id',
  'DELETE /api/request-drafts/:id',
  'POST /api/request-drafts/:id/confirm',
  // Open to anyone with the link, signed in or not.
  'GET /api/invites/:token',
  'POST /api/invites/:token/accept',
  'POST /api/password-resets/preview',
  'POST /api/password-resets/use',
  'GET /api/public/share/:token',
]);

/**
 * And everything a client's browser may ask for (D224): a list of its own, so what opens for
 * Business people stays closed to those outside. No chats: a client doesn't talk to the AI.
 */
const CLIENT_ROUTES = new Set([
  'GET /api/health',
  'GET /api/setup',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'GET /api/auth/me',
  'GET /api/events',
  'GET /api/inbox',
  'POST /api/inbox/read',
  'PATCH /api/me/profile',
  'PUT /api/me/password',
  'GET /api/me/asking',
  'PATCH /api/me/asking',
  'PUT /api/me/avatar',
  'DELETE /api/me/avatar',
  'GET /api/avatars/:id',
  'GET /api/project-logos',
  'GET /api/project-logos/:id',
  'POST /api/attachments',
  'GET /api/attachments/:id',
  'GET /api/requests',
  'GET /api/requests/:id',
  'DELETE /api/requests/:id',
  'POST /api/requests/:id/act',
  'POST /api/requests/:id/follow-ups',
  'POST /api/request-forms',
  'GET /api/request-projects',
  'GET /api/invites/:token',
  'POST /api/invites/:token/accept',
  'POST /api/password-resets/preview',
  'POST /api/password-resets/use',
  'GET /api/public/share/:token',
]);

/**
 * What an owner reads while they look as a client does (D225). Never the client's Inbox, and
 * nothing that changes anything.
 */
export const SEE_AS_ROUTES = new Set([
  'GET /api/health',
  'GET /api/setup',
  'GET /api/auth/me',
  'GET /api/me/asking',
  'GET /api/avatars/:id',
  'GET /api/project-logos',
  'GET /api/project-logos/:id',
  'GET /api/attachments/:id',
  'GET /api/requests',
  'GET /api/requests/:id',
  'GET /api/request-projects',
]);

export async function gateAsker(
  db: Kysely<Database>,
  projects: string[] | null,
  request: {
    role: UserRole;
    method: string;
    route: string;
    params: unknown;
    body: unknown;
    userId: string;
  },
): Promise<void> {
  // The web app's own files and pages.
  if (!/^\/(api|mcp|git|hooks|download)\//.test(request.route)) return;
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  // Anyone who doesn't build and isn't Business gets the shorter list.
  const open = request.role === 'business' ? BUSINESS_ROUTES : CLIENT_ROUTES;
  if (!open.has(`${method} ${request.route}`)) {
    throw new HttpError(403, 'forbidden', 'Your role can’t do this');
  }
  const id = ((request.params ?? {}) as Record<string, string>)['id'] ?? '';
  const body = (request.body ?? {}) as {
    purpose?: unknown;
    taskId?: unknown;
    attachmentIds?: unknown;
  };
  // They only talk about what they need: no chat about the code, and none of a task.
  if (`${method} ${request.route}` === 'POST /api/conversations') {
    if (body.taskId) throw notFound('Conversation');
  }
  if (request.route.startsWith('/api/conversations/:id')) {
    // A chat from when they were a developer has code in it.
    const chat = await db
      .selectFrom('conversations')
      .select('purpose')
      .where('id', '=', id)
      .executeTakeFirst();
    if (chat?.purpose !== 'request') throw notFound('Conversation');
  }
  const sent = body.attachmentIds;
  const files = [
    ...(request.route === '/api/attachments/:id' ? [id] : []),
    ...(Array.isArray(sent) ? sent.slice(0, 20) : []),
  ];
  for (const file of new Set(files)) {
    const row = await db
      .selectFrom('attachments')
      .select('created_by')
      .where('id', '=', String(file))
      .executeTakeFirst();
    if (row?.created_by === request.userId) continue;
    if (!row || !(await sentWithRequest(db, projects, String(file), request.userId))) {
      throw notFound('Attachment');
    }
  }
}

/** Inbox items about projects a person can no longer open go away. */
export async function dropHiddenItems(db: Kysely<Database>, userId: string): Promise<void> {
  const projects = await projectsOf(db, userId);
  if (projects === null) return;
  const asks = await requestProjectsOf(db, userId);
  const items = await db
    .selectFrom('notifications')
    .select(['id', 'link'])
    .where('user_id', '=', userId)
    .where('link', 'is not', null)
    .execute();
  const hidden: string[] = [];
  const seen = new Map<string, string | null>();
  for (const { id, link } of items) {
    if (!seen.has(link!)) seen.set(link!, await projectOfLink(db, link));
    const project = seen.get(link!);
    const open = link!.startsWith('/requests/') ? asks : projects;
    if (project && !opens(open, project)) hidden.push(id);
  }
  for (let i = 0; i < hidden.length; i += 500) {
    await db
      .deleteFrom('notifications')
      .where('id', 'in', hidden.slice(i, i + 500))
      .execute();
  }
}
