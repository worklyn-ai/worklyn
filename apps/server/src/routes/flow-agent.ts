import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Database } from '@worklyn/db';
import type { FlowClient } from '../services/flow-client.js';
import type { FlowSync } from '../services/flow-sync.js';
import type { SecretBox } from '../services/secrets.js';
import { audit } from '../services/context.js';
import { ACTIVE_EXECUTION } from '../services/tasks.js';
import { resultText, runToken, serveMcp, verifyRunToken } from './mcp-proxy.js';
import { chatChangesOf, mayChangeServices } from '../services/run-writes.js';

/* ---------- Flow for agents (D75) ---------- */

export const FLOW_AGENT_PATH = '/mcp/flow';

/** A run's Flow token: its execution id, signed. Valid only while that run is active. */
export const flowRunToken = (secrets: SecretBox, executionId: string) =>
  runToken(secrets, 'flow-run', executionId);

/**
 * Agents read Flow (D75). Changes (posting, commenting, assigning, changing tasks) need the
 * workspace's Allow changes (D112) and a run that may change services (D168, D169).
 */
export function isReadOnlyFlowTool(tool: Pick<Tool, 'name' | 'annotations'>): boolean {
  if (/^flow_(search|find_|query_|get_|list_|read_)/.test(tool.name)) return true;
  return tool.annotations?.readOnlyHint === true && !/^flow_(start_|mark_)/.test(tool.name);
}

/** The Flow tools a run gets: read-only, or (D168) every tool Flow provides. */
export const flowToolsFor = (tools: Tool[], write: boolean) =>
  write ? tools : tools.filter((t) => isReadOnlyFlowTool(t));

/** Flow refused the sign-in (an expired or revoked token) rather than the request. */
export const looksUnauthorized = (text: string) =>
  /OAUTH_TOKEN_INVALID|\b401\b|unauthori[sz]ed|token (is )?(invalid|expired)/i.test(text);

/**
 * Masked stand-ins (like `<<phone-0>>` or `<<passport-1>>`) that an agent's tools can show in
 * place of real text. Writing them to Flow replaces the real values for good, so writes that
 * carry them are refused (D121).
 */
const MASK_PLACEHOLDER = /<<[a-z][a-z_]*-\d+>>/gi;

/** The masked stand-ins found in a write's arguments, each once. */
export function maskedPlaceholders(args: unknown): string[] {
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const m of value.matchAll(MASK_PLACEHOLDER)) found.add(m[0]);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(visit);
    }
  };
  visit(args);
  return [...found];
}

interface Upstream {
  client: FlowClient;
  tools: Tool[];
  write: boolean;
  expires: number;
}

interface FlowRun {
  executionId: string;
  taskId: string;
  orgId: string;
  userId: string | null;
  /** This run may change things in Flow (D112, D168, D169). */
  write: boolean;
}

const CACHE_MS = 5 * 60_000;

export async function flowAgentRoutes(
  app: FastifyInstance,
  { db, secrets, sync }: { db: Kysely<Database>; secrets: SecretBox; sync: FlowSync },
) {
  // Flow connections, shared by the runs of one person for a few minutes (D133).
  const upstreams = new Map<string, Promise<Upstream | null>>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, p] of upstreams) {
      void p.then((u) => {
        if (!u || u.expires < now) {
          upstreams.delete(id);
          void u?.client.close().catch(() => undefined);
        }
      });
    }
  }, 60_000);
  app.addHook('onClose', async () => clearInterval(sweep));

  /** The run behind a token, if it is real and still active. */
  async function runFor(header: string | undefined): Promise<FlowRun | null> {
    const executionId = verifyRunToken(secrets, 'flow-run', header);
    if (!executionId) return null;
    const run = await db
      .selectFrom('executions')
      .innerJoin('tasks', 'tasks.id', 'executions.task_id')
      .leftJoin('goals', 'goals.id', 'tasks.goal_id')
      .select([
        'executions.id',
        'executions.status',
        'tasks.organization_id as orgId',
        'tasks.id as taskId',
        'tasks.kind',
        'tasks.role',
        'tasks.agent_id',
        'tasks.created_by',
        'goals.created_by as goal_creator',
      ])
      .where('executions.id', '=', executionId)
      .executeTakeFirst();
    if (!run || !(ACTIVE_EXECUTION as readonly string[]).includes(run.status)) return null;

    // Write access (D112, D168): the workspace allows changes in Flow, like any connector's
    // "Allow changes"; work tasks and chats get it. Planning and checks only ever read.
    let write = false;
    if (mayChangeServices(run.kind, await chatChangesOf(db, run.orgId))) {
      const org = await db
        .selectFrom('organizations')
        .select('flow_write')
        .where('id', '=', run.orgId)
        .executeTakeFirst();
      write = org?.flow_write === 1;
    }
    return {
      executionId: run.id,
      taskId: run.taskId,
      orgId: run.orgId,
      userId: run.goal_creator ?? run.created_by,
      write,
    };
  }

  /**
   * The Flow connection depends only on whose account it is and whether it may write, so runs
   * of the same person share it for a few minutes (D133): a new run doesn't wait on a fresh
   * handshake with Flow. Writes are still recorded per run.
   */
  const keyOf = (run: FlowRun) =>
    `${run.orgId}:${run.userId ?? ''}:${run.write ? 'write' : 'read'}`;

  function upstreamFor(run: FlowRun, refresh = false) {
    const key = keyOf(run);
    const cached = refresh ? undefined : upstreams.get(key);
    if (cached) return cached;
    const created = (async (): Promise<Upstream | null> => {
      const client = await sync.clientFor(run.orgId, run.userId, { refresh });
      if (!client?.listTools || !client.callRaw) return null;
      const tools = flowToolsFor(await client.listTools(), run.write);
      return { client, tools, write: run.write, expires: Date.now() + CACHE_MS };
    })();
    upstreams.set(key, created);
    // A failed connection isn't cached: the next request tries again.
    created.catch(() => upstreams.delete(key));
    return created;
  }

  app.all(FLOW_AGENT_PATH, async (request, reply) => {
    const run = await runFor(request.headers.authorization);
    if (!run) {
      return reply
        .code(401)
        .send({ error: 'unauthorized', message: 'This Flow link is for an active Worklyn run' });
    }
    let upstream: Upstream | null;
    try {
      upstream = await upstreamFor(run);
    } catch (err) {
      return reply.code(502).send({
        error: 'flow_unavailable',
        message: `Flow is not reachable: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    if (!upstream) {
      return reply.code(404).send({ error: 'not_found', message: 'No Flow account is connected' });
    }
    // In use: kept a while longer, so it isn't closed under a run that is using it (D133).
    upstream.expires = Date.now() + CACHE_MS;
    const { tools, write } = upstream;
    let { client } = upstream;

    /**
     * A sign-in can expire in the middle of a long run (D86). When Flow refuses the token,
     * refresh the sign-in and try that call once more, instead of failing the agent's work.
     */
    const call = async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
      const attempt = () => client.callRaw!(name, args);
      try {
        const result = await attempt();
        if (!(result.isError && looksUnauthorized(resultText(result)))) return result;
      } catch (err) {
        if (!looksUnauthorized(err instanceof Error ? err.message : String(err))) throw err;
      }
      const old = client;
      const fresh = await upstreamFor(run, true);
      if (!fresh) throw new Error('No Flow account is connected');
      client = fresh.client;
      void old.close().catch(() => undefined);
      return attempt();
    };

    await serveMcp(request, reply, {
      name: 'worklyn-flow',
      instructions: write
        ? "The team's Flow workspace through Worklyn, as the person who asked: read, post, comment, assign, create, update, and delete only when explicitly asked to delete that specific thing."
        : "Read-only access to the team's Flow workspace through Worklyn: search, find, get, list and read. Writes are not available to this agent.",
      tools,
      denied: (name) =>
        write
          ? `${name} is not a Flow tool.`
          : `${name} is not available: here Flow is read-only. An owner can allow changes in Settings → Flow.`,
      call: async (name, args) => {
        const isWrite = !isReadOnlyFlowTool(tools.find((t) => t.name === name)!);
        // Never write masked stand-ins over the real text (D121).
        const masked = isWrite ? maskedPlaceholders(args) : [];
        if (masked.length > 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `${name} was not sent: the text holds masked stand-ins (${masked.slice(0, 5).join(', ')}) instead of the real values. Read the source again with a shell command (cat) and send the real text.`,
              },
            ],
          };
        }
        const result = await call(name, args);
        // Every write is on record (D81): which tool, for which task, as whom.
        if (isWrite) {
          await audit(
            { db, orgId: run.orgId, actor: { type: 'user', id: run.userId }, projects: null },
            'flow.agent_write',
            { type: 'task', id: run.taskId },
            {
              tool: name,
              arguments: JSON.stringify(args).slice(0, 2000),
              ok: result.isError !== true,
            },
          ).catch((err: unknown) => request.log.error({ err }, 'Could not record a Flow change'));
        }
        return result;
      },
    });
  });
}
