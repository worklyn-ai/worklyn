import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Database } from '@worklyn/db';
import {
  connectorInputSchema,
  connectorOAuthStartSchema,
  connectorUpdateSchema,
  myServiceTokenSchema,
  type Connector,
} from '@worklyn/shared';
import { requireOwner, requireScope } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import { publicOrigin } from '../http/security.js';
import { audit } from '../services/context.js';
import {
  checkConnection,
  connectorToken,
  describeNew,
  getConnectorRow,
  isReadOnlyTool,
  listConnectors,
  nowIso,
  personalConnectorToken,
  saveConnector,
  savePersonalAccount,
  type ConnectorAccountRow,
  toConnector,
  toolsFor,
  type ConnectorRow,
} from '../services/connectors.js';
import type { FlowClient, FlowClientFactory } from '../services/flow-client.js';
import type { FlowOAuth } from '../services/flow-oauth.js';
import { listServiceTools } from '../services/service-tools.js';
import type { SecretBox } from '../services/secrets.js';
import { ACTIVE_EXECUTION } from '../services/tasks.js';
import { looksUnauthorized } from './flow-agent.js';
import { resultText, runToken, serveMcp, verifyRunToken } from './mcp-proxy.js';
import { chatChangesOf, mayChangeServices } from '../services/run-writes.js';

type IdParams = { Params: { id: string } };

/** Where agents reach a connector through Worklyn (D92). */
export const CONNECTOR_AGENT_PATH = '/mcp/connectors';
const RUN_PURPOSE = 'connector-run';
const CALLBACK_PATH = '/api/connectors/oauth/callback';

export const connectorRunToken = (secrets: SecretBox, executionId: string) =>
  runToken(secrets, RUN_PURPOSE, executionId);

/** The connectors a run's project allows (D103); null = all of the workspace's. */
async function projectConnectors(
  db: Kysely<Database>,
  executionId: string,
): Promise<string[] | null> {
  const row = await db
    .selectFrom('executions')
    .innerJoin('tasks', 'tasks.id', 'executions.task_id')
    .innerJoin('projects', 'projects.id', 'tasks.project_id')
    .select('projects.connector_ids')
    .where('executions.id', '=', executionId)
    .executeTakeFirst();
  return row?.connector_ids ? (JSON.parse(row.connector_ids) as string[]) : null;
}

/** What an agent run gets: one MCP server per enabled connector its project allows (D92, D103). */
export async function connectorsForRun(
  db: Kysely<Database>,
  secrets: SecretBox,
  run: { executionId: string; orgId: string; kind: string },
) {
  const allowed = await projectConnectors(db, run.executionId);
  const rows = (
    await db
      .selectFrom('connectors')
      .select(['id', 'key', 'name', 'write'])
      .where('organization_id', '=', run.orgId)
      .where('enabled', '=', 1)
      .orderBy('created_at')
      .execute()
  ).filter((r) => !allowed || allowed.includes(r.id));
  const token = connectorRunToken(secrets, run.executionId);
  const chatChanges = await chatChangesOf(db, run.orgId);
  return rows.map((r) => ({
    key: r.key,
    name: r.name,
    path: `${CONNECTOR_AGENT_PATH}/${r.id}`,
    token,
    // Tasks and chats change things where an owner allowed it (D168); planning only reads.
    write: mayChangeServices(run.kind, chatChanges) && r.write === 1,
  }));
}

interface Upstream {
  client: FlowClient;
  tools: Tool[];
  expires: number;
}

const CACHE_MS = 5 * 60_000;

export async function connectorRoutes(
  app: FastifyInstance,
  {
    db,
    secrets,
    connect,
    oauth,
    publicUrl,
  }: {
    db: Kysely<Database>;
    secrets: SecretBox;
    connect: FlowClientFactory;
    oauth: FlowOAuth;
    publicUrl?: string;
  },
) {
  const deps = { db, secrets, oauth };

  /* ---------- Settings (owners connect; everyone sees what agents can use) ---------- */

  app.get('/api/connectors', async (request): Promise<Connector[]> => {
    const scope = requireScope(request, db);
    return listConnectors(db, scope.orgId);
  });

  // Connect with an access token, or with no sign-in.
  app.post('/api/connectors', async (request, reply): Promise<Connector> => {
    const scope = requireOwner(request, db);
    const input = parse(connectorInputSchema, request.body);
    const { catalogId, name } = describeNew(input.catalogId, input.name);
    const token = input.auth === 'token' ? (input.token ?? '') : '';
    const { toolCount } = await checkConnection(connect, input.url, token);
    const row = await saveConnector(db, {
      orgId: scope.orgId,
      userId: scope.actor.id,
      catalogId,
      name,
      url: input.url,
      auth: input.auth,
      sealedSecret: token ? secrets.seal(token) : null,
      toolCount,
    });
    await audit(
      scope,
      'connector.connected',
      { type: 'connector', id: row.id },
      {
        name,
        url: input.url,
        auth: input.auth,
      },
    );
    reply.code(201);
    return toConnector(row);
  });

  // Sign in on the service's own page (MCP authorization: OAuth with PKCE).
  app.post('/api/connectors/oauth/start', async (request) => {
    const scope = requireOwner(request, db);
    const input = parse(connectorOAuthStartSchema, request.body ?? {});
    const { catalogId, name } = describeNew(input.catalogId, input.name);
    try {
      const authorizationUrl = await oauth.start({
        url: input.url,
        redirectUri: `${publicOrigin(request, publicUrl)}${CALLBACK_PATH}`,
        orgId: scope.orgId,
        userId: scope.actor.id ?? '',
        target: 'connector',
        subject: JSON.stringify({ catalogId, name }),
      });
      return { authorizationUrl };
    } catch (err) {
      throw new HttpError(
        400,
        'connection_failed',
        `Could not start the sign-in: ${err instanceof Error ? err.message : String(err)}. If this service doesn't offer sign-in, use an access token.`,
        [{ path: 'url', message: 'Check the MCP server address' }],
      );
    }
  });

  app.get<{
    Querystring: { code?: string; state?: string; error?: string; error_description?: string };
  }>(CALLBACK_PATH, async (request, reply) => {
    const { code, state, error, error_description } = request.query;
    const back = (params: string) => reply.redirect(`/settings?${params}`);
    const fail = (why: string) => back(`connector_error=${encodeURIComponent(why.slice(0, 200))}`);
    if (error || !code || !state) {
      if (state) oauth.cancel(state);
      return fail(
        error === 'access_denied'
          ? 'Sign-in was cancelled'
          : error_description || error || 'Sign-in did not finish',
      );
    }
    try {
      const done = await oauth.finish({ state, code, userId: request.me?.user.id ?? null });
      // Your own account in a service (D113): kept for you, used for work you ask for.
      if (done.target === 'connector-mine' && done.subject) {
        const service = await getConnectorRow(db, done.orgId, done.subject);
        await checkConnection(connect, service.url, done.credential.tokens.access_token);
        await savePersonalAccount(db, {
          connector_id: service.id,
          user_id: done.userId,
          organization_id: done.orgId,
          auth: 'oauth',
          secret: secrets.seal(JSON.stringify(done.credential)),
          account: null,
        });
        await audit(
          { db, orgId: done.orgId, actor: { type: 'user', id: done.userId }, projects: null },
          'account.service_connected',
          { type: 'connector', id: service.id },
          { name: service.name, auth: 'oauth' },
        );
        return reply.redirect(`/?account=${encodeURIComponent(service.name)}`);
      }
      if (done.target !== 'connector' || !done.subject) throw new Error('Not a connector sign-in');
      const { catalogId, name } = JSON.parse(done.subject) as { catalogId: string; name: string };
      const { toolCount } = await checkConnection(
        connect,
        done.url,
        done.credential.tokens.access_token,
      );
      const scope = {
        db,
        orgId: done.orgId,
        actor: { type: 'user' as const, id: done.userId },
        projects: null,
      };
      const row = await saveConnector(db, {
        orgId: done.orgId,
        userId: done.userId,
        catalogId,
        name,
        url: done.url,
        auth: 'oauth',
        sealedSecret: secrets.seal(JSON.stringify(done.credential)),
        toolCount,
      });
      await audit(
        scope,
        'connector.connected',
        { type: 'connector', id: row.id },
        {
          name,
          url: done.url,
          auth: 'oauth',
        },
      );
      return back(`connector=${encodeURIComponent(row.key)}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  });

  // The tools a flow can call in a service (D116): read tools, and changes where allowed.
  app.get<IdParams>('/api/connectors/:id/tools', async (request) => {
    const scope = requireScope(request, db);
    try {
      return await listServiceTools(
        { db, secrets, oauth, connect },
        scope.orgId,
        request.params.id,
        scope.actor.id,
      );
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(
        502,
        'connector_unavailable',
        `Could not reach the service: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });

  /* ---------- Your own account in a service (D113) ---------- */

  /** A service everyone may use their own account in: enabled, and it takes a sign-in. */
  const serviceFor = async (orgId: string, id: string) => {
    const row = await getConnectorRow(db, orgId, id);
    if (row.enabled !== 1 || row.auth === 'none') {
      throw new HttpError(409, 'invalid_state', `${row.name} doesn't use a sign-in`);
    }
    return row;
  };

  app.post<IdParams>('/api/me/services/:id/oauth/start', async (request) => {
    const scope = requireScope(request, db);
    const service = await serviceFor(scope.orgId, request.params.id);
    try {
      const authorizationUrl = await oauth.start({
        url: service.url,
        redirectUri: `${publicOrigin(request, publicUrl)}${CALLBACK_PATH}`,
        orgId: scope.orgId,
        userId: scope.actor.id ?? '',
        target: 'connector-mine',
        subject: service.id,
      });
      return { authorizationUrl };
    } catch (err) {
      throw new HttpError(
        400,
        'connection_failed',
        `Could not start the sign-in to ${service.name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });

  app.put<IdParams>('/api/me/services/:id/token', async (request, reply) => {
    const scope = requireScope(request, db);
    const service = await serviceFor(scope.orgId, request.params.id);
    const { token } = parse(myServiceTokenSchema, request.body);
    // Checked with the service first: never keep a sign-in that doesn't work.
    await checkConnection(connect, service.url, token);
    await savePersonalAccount(db, {
      connector_id: service.id,
      user_id: scope.actor.id!,
      organization_id: scope.orgId,
      auth: 'token',
      secret: secrets.seal(token),
      account: null,
    });
    await audit(
      scope,
      'account.service_connected',
      { type: 'connector', id: service.id },
      { name: service.name, auth: 'token' },
    );
    return reply.code(204).send();
  });

  app.delete<IdParams>('/api/me/services/:id', async (request, reply) => {
    const scope = requireScope(request, db);
    await db
      .deleteFrom('connector_accounts')
      .where('connector_id', '=', request.params.id)
      .where('user_id', '=', scope.actor.id ?? '')
      .where('organization_id', '=', scope.orgId)
      .execute();
    await audit(
      scope,
      'account.service_disconnected',
      { type: 'connector', id: request.params.id },
      {},
    );
    return reply.code(204).send();
  });

  app.patch<IdParams>('/api/connectors/:id', async (request): Promise<Connector> => {
    const scope = requireOwner(request, db);
    const input = parse(connectorUpdateSchema, request.body ?? {});
    const row = await getConnectorRow(db, scope.orgId, request.params.id);
    const set = {
      ...(input.enabled !== undefined && { enabled: input.enabled ? 1 : 0 }),
      ...(input.write !== undefined && { write: input.write ? 1 : 0 }),
    };
    if (Object.keys(set).length) {
      await db
        .updateTable('connectors')
        .set({ ...set, updated_at: nowIso() })
        .where('id', '=', row.id)
        .execute();
      await audit(scope, 'connector.updated', { type: 'connector', id: row.id }, input);
    }
    return toConnector({ ...row, ...set });
  });

  // Check the connection again (and refresh the tool count).
  app.post<IdParams>('/api/connectors/:id/check', async (request): Promise<Connector> => {
    const scope = requireOwner(request, db);
    const row = await getConnectorRow(db, scope.orgId, request.params.id);
    let update: Pick<ConnectorRow, 'tool_count' | 'last_error'>;
    try {
      const token = await connectorToken(deps, row);
      const { toolCount } = await checkConnection(connect, row.url, token);
      update = { tool_count: toolCount, last_error: null };
    } catch (err) {
      update = {
        tool_count: row.tool_count,
        last_error: err instanceof Error ? err.message : String(err),
      };
    }
    await db
      .updateTable('connectors')
      .set({ ...update, updated_at: nowIso() })
      .where('id', '=', row.id)
      .execute();
    return toConnector({ ...row, ...update });
  });

  app.delete<IdParams>('/api/connectors/:id', async (request, reply) => {
    const scope = requireOwner(request, db);
    const row = await getConnectorRow(db, scope.orgId, request.params.id);
    await db.deleteFrom('connectors').where('id', '=', row.id).execute();
    await audit(
      scope,
      'connector.disconnected',
      { type: 'connector', id: row.id },
      {
        name: row.name,
      },
    );
    return reply.code(204).send();
  });

  /* ---------- For agents: each connector as an MCP server, through Worklyn ---------- */

  // One upstream connection per run and connector, reused for a few minutes.
  const upstreams = new Map<string, Promise<Upstream>>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, p] of upstreams) {
      void p
        .then((u) => {
          if (u.expires < now) {
            upstreams.delete(id);
            void u.client.close().catch(() => undefined);
          }
        })
        .catch(() => upstreams.delete(id));
    }
  }, 60_000);
  app.addHook('onClose', async () => clearInterval(sweep));

  const upstreamFor = (
    cacheKey: string,
    row: ConnectorRow,
    write: boolean,
    own: ConnectorAccountRow | undefined,
    refresh = false,
  ) => {
    const cached = refresh ? undefined : upstreams.get(cacheKey);
    if (cached) return cached;
    const created = (async (): Promise<Upstream> => {
      const token = own
        ? await personalConnectorToken(deps, own, refresh)
        : await connectorToken(deps, row, refresh);
      const client = await connect(row.url, token);
      const tools = toolsFor((await client.listTools?.()) ?? [], write);
      return { client, tools, expires: Date.now() + CACHE_MS };
    })();
    upstreams.set(cacheKey, created);
    created.catch(() => upstreams.delete(cacheKey));
    return created;
  };

  app.all<IdParams>(`${CONNECTOR_AGENT_PATH}/:id`, async (request, reply) => {
    const executionId = verifyRunToken(secrets, RUN_PURPOSE, request.headers.authorization);
    const run = executionId
      ? await db
          .selectFrom('executions')
          .innerJoin('tasks', 'tasks.id', 'executions.task_id')
          .leftJoin('goals', 'goals.id', 'tasks.goal_id')
          .select([
            'executions.status',
            'tasks.id as taskId',
            'tasks.kind',
            'tasks.organization_id as orgId',
            'tasks.created_by',
            'goals.created_by as goal_creator',
          ])
          .where('executions.id', '=', executionId)
          .executeTakeFirst()
      : undefined;
    if (!run || !(ACTIVE_EXECUTION as readonly string[]).includes(run.status)) {
      return reply
        .code(401)
        .send({ error: 'unauthorized', message: 'This link is for an active Worklyn run' });
    }
    const row = await db
      .selectFrom('connectors')
      .selectAll()
      .where('id', '=', request.params.id)
      .where('organization_id', '=', run.orgId)
      .where('enabled', '=', 1)
      .executeTakeFirst();
    // Its project may limit which connectors its agents use (D103), whatever path they call.
    const allowed = row && (await projectConnectors(db, executionId!));
    if (!row || (allowed && !allowed.includes(row.id))) {
      return reply.code(404).send({ error: 'not_found', message: 'This connector is off' });
    }
    const write =
      mayChangeServices(run.kind, await chatChangesOf(db, run.orgId)) && row.write === 1;
    // As the person who asked (D113): their own account when they have one, else the team's.
    // Someone's own account is only ever used for work they asked for.
    const requester = run.goal_creator ?? run.created_by;
    const own = requester
      ? await db
          .selectFrom('connector_accounts')
          .selectAll()
          .where('connector_id', '=', row.id)
          .where('user_id', '=', requester)
          .where('organization_id', '=', run.orgId)
          .executeTakeFirst()
      : undefined;
    const cacheKey = `${executionId}:${row.id}`;
    let upstream: Upstream;
    try {
      upstream = await upstreamFor(cacheKey, row, write, own);
    } catch (err) {
      return reply.code(502).send({
        error: 'connector_unavailable',
        message: `${row.name} is not reachable: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    let { client } = upstream;
    const { tools } = upstream;

    // An expired sign-in is renewed once, mid-run, instead of failing the agent's work.
    const call = async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
      const attempt = () => client.callRaw!(name, args);
      try {
        const result = await attempt();
        if (!(result.isError && looksUnauthorized(resultText(result)))) return result;
      } catch (err) {
        if (!looksUnauthorized(err instanceof Error ? err.message : String(err))) throw err;
      }
      if ((own?.auth ?? row.auth) !== 'oauth') {
        throw new Error(`${row.name} refused the access token`);
      }
      const old = client;
      client = (await upstreamFor(cacheKey, row, write, own, true)).client;
      void old.close().catch(() => undefined);
      return attempt();
    };

    await serveMcp(request, reply, {
      name: `worklyn-${row.key}`,
      instructions: write
        ? `${row.name} through Worklyn, as the person who asked: read, and make the changes the work needs; delete only when explicitly asked to delete that specific thing.`
        : `Read-only access to ${row.name} through Worklyn. Changes are not available to this agent.`,
      tools,
      denied: (name) =>
        write
          ? `${name} is not a ${row.name} tool.`
          : `${name} is not available: here ${row.name} is read-only. An owner can allow changes in Settings → Integrations.`,
      call: async (name, args) => {
        const result = await call(name, args);
        // Every change is on record: which tool, for which task, as whom (the person who asked).
        if (!isReadOnlyTool(tools.find((t) => t.name === name)!)) {
          await audit(
            { db, orgId: run.orgId, actor: { type: 'user', id: requester }, projects: null },
            'connector.agent_write',
            { type: 'task', id: run.taskId },
            {
              connector: row.name,
              account: own ? 'personal' : 'team',
              tool: name,
              arguments: JSON.stringify(args).slice(0, 2000),
              ok: result.isError !== true,
            },
          ).catch((err: unknown) =>
            request.log.error({ err }, `Could not record a ${row.name} change`),
          );
        }
        return result;
      },
    });
  });
}
