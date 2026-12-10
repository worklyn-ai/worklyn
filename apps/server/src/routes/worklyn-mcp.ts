import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Database } from '@worklyn/db';
import {
  accessTokenInputSchema,
  type AccessToken,
  type CreatedAccessToken,
  type Project,
  type Task,
  type TaskPage,
} from '@worklyn/shared';
import {
  INTERNAL_CALL_HEADER,
  INTERNAL_CALL_SECRET,
  requireScope,
  WORKLYN_MCP_PATH,
} from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import {
  createAccessToken,
  deleteAccessToken,
  listAccessTokens,
} from '../services/access-tokens.js';
import { serveMcp } from './mcp-proxy.js';

/* ---------- Worklyn for your own AI tools (D146) ---------- */

const TOOLS: Tool[] = [
  {
    name: 'worklyn_list_projects',
    description: 'List the Worklyn projects you can see (id, name, default branch).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'worklyn_list_tasks',
    description:
      'List Worklyn tasks you can see, newest first. Filter by project, status (queued, running, review, merge_conflict, failed, done, cancelled; comma-separated) or text.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        status: { type: 'string' },
        q: { type: 'string', description: 'Text in the title or description' },
        limit: { type: 'number', description: '1-50, default 20' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'worklyn_get_task',
    description:
      "One task: what was asked, its status, the agent's summary, changed files, branch and PR.",
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'worklyn_create_task',
    description:
      'Give a Worklyn agent a task in a project. It runs on a team machine, on its own branch, and waits for a person to review it.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string', description: 'Short, at most 120 characters' },
        description: { type: 'string', description: 'What to do and how to know it is done' },
        role: {
          type: 'string',
          enum: ['architect', 'backend', 'frontend', 'qa'],
          description: 'Which agent; default backend',
        },
      },
      required: ['projectId', 'title', 'description'],
    },
  },
  {
    name: 'worklyn_request_changes',
    description:
      'Send a task in review (or failed, or with a conflict) back to its agent with what to change. It continues on the same branch.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, comment: { type: 'string' } },
      required: ['id', 'comment'],
    },
  },
];

const INSTRUCTIONS =
  "Worklyn is the team's AI workforce. Use these tools to see projects and tasks, give an agent a task, and send a result back with changes. Approving, merging and deleting stay with people in Worklyn.";

const brief = (t: Task) => ({
  id: t.id,
  project: t.projectName,
  title: t.title,
  status: t.status,
  role: t.role,
  branch: t.branch,
  prUrl: t.prUrl,
  askedBy: t.askedBy,
  updatedAt: t.updatedAt,
});

const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function worklynMcpRoutes(app: FastifyInstance, opts: { db: Kysely<Database> }) {
  const { db } = opts;

  /** Your tokens (session only: a token can't make or list tokens). */
  const sessionScope = (request: FastifyRequest) => {
    if (!request.sessionToken) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
    return requireScope(request, db);
  };
  app.get('/api/me/tokens', async (request): Promise<AccessToken[]> =>
    listAccessTokens(sessionScope(request)),
  );
  app.post('/api/me/tokens', async (request, reply): Promise<CreatedAccessToken> => {
    const { name } = parse(accessTokenInputSchema, request.body);
    reply.code(201);
    return createAccessToken(sessionScope(request), name);
  });
  app.delete<{ Params: { id: string } }>('/api/me/tokens/:id', async (request, reply) => {
    await deleteAccessToken(sessionScope(request), request.params.id);
    reply.code(204);
  });

  app.all(WORKLYN_MCP_PATH, async (request, reply) => {
    if (!request.me) {
      reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send({ error: 'Use a Worklyn access token: Settings → Profile → AI tools' });
      return;
    }
    const authorization = request.headers.authorization!;

    /** The API, as this person: the same rules as the web app. */
    const call = async <T>(method: 'GET' | 'POST', url: string, payload?: unknown) => {
      const res = await app.inject({
        method,
        url,
        headers: { authorization, [INTERNAL_CALL_HEADER]: INTERNAL_CALL_SECRET },
        ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
      });
      if (res.statusCode >= 400) {
        let message = res.body;
        try {
          message = (JSON.parse(res.body) as { message?: string }).message ?? message;
        } catch {
          // keep the raw body
        }
        throw new Error(message);
      }
      return res.json<T>();
    };

    await serveMcp(request, reply, {
      name: 'worklyn',
      instructions: INSTRUCTIONS,
      tools: TOOLS,
      denied: (name) => `Worklyn has no tool called ${name}`,
      call: async (name, args) => {
        try {
          switch (name) {
            case 'worklyn_list_projects': {
              const projects = await call<Project[]>('GET', '/api/projects');
              return json(
                projects.map((p) => ({ id: p.id, name: p.name, defaultBranch: p.defaultBranch })),
              );
            }
            case 'worklyn_list_tasks': {
              const q = new URLSearchParams();
              if (str(args.projectId)) q.set('projectId', str(args.projectId));
              if (str(args.status)) q.set('status', str(args.status));
              if (str(args.q)) q.set('q', str(args.q));
              const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
              q.set('limit', String(limit));
              const page = await call<TaskPage>('GET', `/api/tasks/page?${q}`);
              return json({ total: page.total, tasks: page.items.map(brief) });
            }
            case 'worklyn_get_task': {
              const t = await call<Task>('GET', `/api/tasks/${encodeURIComponent(str(args.id))}`);
              const e = t.latestExecution;
              return json({
                ...brief(t),
                description: t.description,
                attempt: e?.attempt ?? null,
                summary: e?.summary ?? null,
                exitReason: e?.exitReason ?? null,
                changes: e?.changes.map((c) => `${c.path} +${c.additions} -${c.deletions}`) ?? [],
              });
            }
            case 'worklyn_create_task': {
              const t = await call<Task>('POST', '/api/tasks', {
                projectId: str(args.projectId),
                title: str(args.title),
                description: str(args.description),
                role: str(args.role) || 'backend',
              });
              return json(brief(t));
            }
            case 'worklyn_request_changes': {
              const t = await call<Task>(
                'POST',
                `/api/tasks/${encodeURIComponent(str(args.id))}/rework`,
                { comment: str(args.comment) },
              );
              return json(brief(t));
            }
            default:
              return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
          }
        } catch (err) {
          return {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          };
        }
      },
    });
  });
}
