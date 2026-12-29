import { randomUUID } from 'node:crypto';
import type { Kysely, Selectable } from 'kysely';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ConnectorsTable, Database } from '@worklyn/db';
import { catalogEntry, CUSTOM_CONNECTOR, type Connector } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { FlowClient, FlowClientFactory } from './flow-client.js';
import { readCredential, type FlowCredential, type FlowOAuth } from './flow-oauth.js';
import type { SecretBox } from './secrets.js';

/* ---------- Connectors (D92): other services' MCP servers, for agents ---------- */

export type ConnectorRow = Selectable<ConnectorsTable>;

export const nowIso = () => new Date().toISOString();

export function toConnector(r: ConnectorRow): Connector {
  return {
    id: r.id,
    catalogId: r.catalog_id,
    key: r.key,
    name: r.name,
    url: r.url,
    auth: r.auth,
    account: r.account,
    enabled: r.enabled === 1,
    write: r.write === 1,
    toolCount: r.tool_count,
    lastError: r.last_error,
    createdAt: r.created_at,
  };
}

export async function listConnectors(db: Kysely<Database>, orgId: string): Promise<Connector[]> {
  const rows = await db
    .selectFrom('connectors')
    .selectAll()
    .where('organization_id', '=', orgId)
    .orderBy('created_at')
    .execute();
  return rows.map(toConnector);
}

export async function getConnectorRow(
  db: Kysely<Database>,
  orgId: string,
  id: string,
): Promise<ConnectorRow> {
  const row = await db
    .selectFrom('connectors')
    .selectAll()
    .where('organization_id', '=', orgId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw new HttpError(404, 'not_found', 'Connector not found');
  return row;
}

/** Names Worklyn itself uses for agents' MCP servers. */
const RESERVED_KEYS = new Set(['flow', 'worklyn']);

/** A short MCP server name, unique in the workspace: linear, linear-2, my-api… */
export async function uniqueKey(db: Kysely<Database>, orgId: string, base: string) {
  const slug =
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'connector';
  const taken = new Set(
    (
      await db.selectFrom('connectors').select('key').where('organization_id', '=', orgId).execute()
    ).map((r) => r.key),
  );
  for (let n = 1; ; n++) {
    const key = n === 1 ? slug : `${slug}-${n}`;
    if (!taken.has(key) && !RESERVED_KEYS.has(key)) return key;
  }
}

/** Display name and catalog id for a connector being added. */
export function describeNew(catalogId: string, name: string | undefined) {
  if (catalogId === CUSTOM_CONNECTOR) {
    if (!name) {
      throw new HttpError(400, 'validation_failed', 'Name the server', [
        { path: 'name', message: 'Name it' },
      ]);
    }
    return { catalogId, name };
  }
  const entry = catalogEntry(catalogId);
  if (!entry) throw new HttpError(400, 'validation_failed', `Unknown connector: ${catalogId}`);
  return { catalogId, name: entry.name };
}

/**
 * Agents read (D92); with changes allowed, they may use every tool (D168).
 * The server's own hints decide; names are the fallback for servers that don't give them.
 */
const READ_VERB =
  /^(?:[a-z0-9]+[_-])?(get|list|search|find|read|query|fetch|describe|view|lookup)(?:[_-]|$)/;
const READ_VERB_CAMEL = /^(get|list|search|find|read|query|fetch|describe|view|lookup)[A-Z]/;

export function isReadOnlyTool(tool: Pick<Tool, 'name' | 'annotations'>): boolean {
  const hint = tool.annotations?.readOnlyHint;
  if (typeof hint === 'boolean') return hint;
  return READ_VERB.test(tool.name) || READ_VERB_CAMEL.test(tool.name);
}

/**
 * The tools a run gets from a service (D168): every tool its MCP server provides where an owner
 * allowed changes, otherwise the read-only ones.
 */
export const toolsFor = (tools: Tool[], write: boolean) =>
  write ? tools : tools.filter((t) => isReadOnlyTool(t));

/** A web page instead of a tool server answers with its whole HTML: say that instead (D256). */
export const plainReason = (message: string) =>
  /<(!doctype|html|head|body)\b/i.test(message)
    ? 'this address is a web page, not an MCP server'
    : message.length > 300
      ? `${message.slice(0, 300)}…`
      : message;

/** Connects to a connector's MCP server and counts its tools, to check a new connection. */
export async function checkConnection(
  connect: FlowClientFactory,
  url: string,
  token: string,
): Promise<{ toolCount: number }> {
  let client: FlowClient | undefined;
  try {
    client = await connect(url, token);
    const tools = (await client.listTools?.()) ?? [];
    return { toolCount: tools.length };
  } catch (err) {
    throw new HttpError(
      400,
      'connection_failed',
      `Could not connect: ${plainReason(err instanceof Error ? err.message : String(err))}`,
      [{ path: 'url', message: 'Check the address and the sign-in' }],
    );
  } finally {
    await client?.close().catch(() => undefined);
  }
}

/**
 * The bearer token to call a connector with ('' for no sign-in). OAuth sign-ins are renewed
 * when they are about to expire (or `refresh`), and the renewed tokens are saved.
 */
export async function connectorToken(
  deps: { db: Kysely<Database>; secrets: SecretBox; oauth: FlowOAuth },
  row: ConnectorRow,
  refresh = false,
): Promise<string> {
  if (!row.secret) return '';
  const credential: FlowCredential = readCredential(deps.secrets.open(row.secret));
  const { token, updated } = await deps.oauth.accessToken(credential, { force: refresh });
  if (updated) {
    await deps.db
      .updateTable('connectors')
      .set({ secret: deps.secrets.seal(JSON.stringify(updated)), updated_at: nowIso() })
      .where('id', '=', row.id)
      .execute();
  }
  return token;
}

/** Save a new connector, or a new sign-in for the same service and address. */
export async function saveConnector(
  db: Kysely<Database>,
  input: {
    orgId: string;
    userId: string | null;
    catalogId: string;
    name: string;
    url: string;
    auth: 'oauth' | 'token' | 'none';
    sealedSecret: string | null;
    toolCount: number;
  },
): Promise<ConnectorRow> {
  const now = nowIso();
  const existing = await db
    .selectFrom('connectors')
    .selectAll()
    .where('organization_id', '=', input.orgId)
    .where('catalog_id', '=', input.catalogId)
    .where('url', '=', input.url)
    .where('name', '=', input.name)
    .executeTakeFirst();
  if (existing) {
    await db
      .updateTable('connectors')
      .set({
        auth: input.auth,
        secret: input.sealedSecret,
        tool_count: input.toolCount,
        last_error: null,
        updated_at: now,
      })
      .where('id', '=', existing.id)
      .execute();
    return { ...existing, auth: input.auth, tool_count: input.toolCount, last_error: null };
  }
  const row: ConnectorRow = {
    id: randomUUID(),
    organization_id: input.orgId,
    catalog_id: input.catalogId,
    key: await uniqueKey(
      db,
      input.orgId,
      input.catalogId === CUSTOM_CONNECTOR ? input.name : input.catalogId,
    ),
    name: input.name,
    url: input.url,
    auth: input.auth,
    secret: input.sealedSecret,
    account: null,
    enabled: 1,
    write: 0,
    tool_count: input.toolCount,
    last_error: null,
    created_by: input.userId,
    created_at: now,
    updated_at: now,
  };
  await db.insertInto('connectors').values(row).execute();
  return row;
}

/** A person's own account in a connected service (D113). */
export type ConnectorAccountRow = Selectable<Database['connector_accounts']>;

/**
 * The bearer token for someone's own account in a service (D113), renewed like the team's
 * when it is about to expire (or `refresh`); renewed tokens are saved, still encrypted.
 */
export async function personalConnectorToken(
  deps: { db: Kysely<Database>; secrets: SecretBox; oauth: FlowOAuth },
  account: ConnectorAccountRow,
  refresh = false,
): Promise<string> {
  const credential: FlowCredential = readCredential(deps.secrets.open(account.secret));
  const { token, updated } = await deps.oauth.accessToken(credential, { force: refresh });
  if (updated) {
    await deps.db
      .updateTable('connector_accounts')
      .set({ secret: deps.secrets.seal(JSON.stringify(updated)), updated_at: nowIso() })
      .where('connector_id', '=', account.connector_id)
      .where('user_id', '=', account.user_id)
      .execute();
  }
  return token;
}

/** Save (or replace) someone's own account in a service (D113). */
export async function savePersonalAccount(
  db: Kysely<Database>,
  row: Omit<ConnectorAccountRow, 'updated_at' | 'last_error'>,
): Promise<void> {
  const values = { ...row, last_error: null, updated_at: nowIso() };
  await db
    .insertInto('connector_accounts')
    .values(values)
    .onConflict((oc) =>
      oc.columns(['connector_id', 'user_id']).doUpdateSet({
        auth: values.auth,
        secret: values.secret,
        account: values.account,
        last_error: null,
        updated_at: values.updated_at,
      }),
    )
    .execute();
}
