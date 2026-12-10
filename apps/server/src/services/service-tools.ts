import type { Kysely } from 'kysely';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Database } from '@worklyn/db';
import { HttpError } from '../http/errors.js';
import { connectorToken, isReadOnlyTool, personalConnectorToken } from './connectors.js';
import type { FlowClientFactory } from './flow-client.js';
import type { FlowOAuth } from './flow-oauth.js';
import type { SecretBox } from './secrets.js';

/**
 * A connected service's tools, used directly by flows (D116): no AI, so fast, free and
 * predictable. It signs in as the person the work is for when they connected their own
 * account (D113), otherwise with the team's. Reading is always allowed; changes, deleting
 * included, only where an owner allowed them (D168).
 */
export interface ServiceToolDeps {
  db: Kysely<Database>;
  secrets: SecretBox;
  oauth: FlowOAuth;
  connect: FlowClientFactory;
}

export interface ServiceTool {
  name: string;
  description: string;
  /** It only reads. */
  readOnly: boolean;
  /** Its argument names, for the flow builder. */
  args: string[];
}

async function open(
  deps: ServiceToolDeps,
  orgId: string,
  serviceId: string,
  userId: string | null,
) {
  const row = await deps.db
    .selectFrom('connectors')
    .selectAll()
    .where('id', '=', serviceId)
    .where('organization_id', '=', orgId)
    .executeTakeFirst();
  if (!row || row.enabled !== 1) {
    throw new HttpError(404, 'not_found', 'That service is not connected');
  }
  const own = userId
    ? await deps.db
        .selectFrom('connector_accounts')
        .selectAll()
        .where('connector_id', '=', row.id)
        .where('user_id', '=', userId)
        .executeTakeFirst()
    : undefined;
  const token = own ? await personalConnectorToken(deps, own) : await connectorToken(deps, row);
  const client = await deps.connect(row.url, token);
  return { row, client };
}

const describe = (t: Tool): ServiceTool => ({
  name: t.name,
  description: (t.description ?? '').slice(0, 300),
  readOnly: isReadOnlyTool(t),
  args: Object.keys((t.inputSchema as { properties?: Record<string, unknown> })?.properties ?? {}),
});

/** The tools a flow may call: everything it reads, and every other tool where changes are allowed. */
export async function listServiceTools(
  deps: ServiceToolDeps,
  orgId: string,
  serviceId: string,
  userId: string | null,
): Promise<ServiceTool[]> {
  const { row, client } = await open(deps, orgId, serviceId, userId);
  try {
    const tools = (await client.listTools?.()) ?? [];
    return (
      tools
        // Every tool the service provides where changes are allowed (D168).
        .filter((t) => isReadOnlyTool(t) || row.write === 1)
        .map(describe)
    );
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Arguments are texts; one that is JSON (a number, a list, true) is passed as that value. */
export function argValue(text: string): unknown {
  const t = text.trim();
  if (/^(-?\d+(\.\d+)?|true|false|null|\[.*\]|\{.*\})$/s.test(t)) {
    try {
      return JSON.parse(t);
    } catch {
      return text;
    }
  }
  return text;
}

/** Call one tool. Returns its text (JSON as text) or why it failed. */
export async function callServiceTool(
  deps: ServiceToolDeps,
  input: {
    orgId: string;
    serviceId: string;
    userId: string | null;
    tool: string;
    args: Record<string, string>;
  },
): Promise<{ ok: boolean; text: string; service: string }> {
  const { row, client } = await open(deps, input.orgId, input.serviceId, input.userId);
  try {
    const tools = (await client.listTools?.()) ?? [];
    const tool = tools.find((t) => t.name === input.tool);
    if (!tool)
      return { ok: false, text: `${row.name} has no tool "${input.tool}"`, service: row.name };
    if (!isReadOnlyTool(tool) && row.write !== 1) {
      return {
        ok: false,
        text: `Changes in ${row.name} are not allowed: an owner can allow them in Settings → Integrations`,
        service: row.name,
      };
    }
    const args = Object.fromEntries(Object.entries(input.args).map(([k, v]) => [k, argValue(v)]));
    const result = await client.callRaw!(input.tool, args);
    const text = (result.content ?? [])
      .map((c) => (c.type === 'text' ? c.text : ''))
      .filter(Boolean)
      .join('\n')
      .slice(0, 20_000);
    const structured = result.structuredContent ? JSON.stringify(result.structuredContent) : '';
    return { ok: result.isError !== true, text: text || structured, service: row.name };
  } catch (err) {
    return { ok: false, text: err instanceof Error ? err.message : String(err), service: row.name };
  } finally {
    await client.close().catch(() => undefined);
  }
}

/**
 * The items in a tool's result, for "new item in a service" (D116): a JSON list, or the first
 * list inside a JSON object (issues, items, results…), each with an id (key, id, number…).
 */
export function itemsIn(text: string): { id: string; item: unknown }[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (Object.values(data as Record<string, unknown>).find(Array.isArray) as
          unknown[] | undefined)
      : undefined;
  if (!list) return [];
  return list.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const o = item as Record<string, unknown>;
    const id = ['key', 'id', 'identifier', 'number', 'url'].map((k) => o[k]).find((v) => v != null);
    return id === undefined ? [] : [{ id: String(id), item }];
  });
}
