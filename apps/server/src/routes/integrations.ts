import { publicOrigin } from '../http/security.js';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  chatChangesInputSchema,
  type ChatChanges,
  flowOAuthStartSchema,
  flowPermissionsSchema,
  flowSettingsInputSchema,
  type FlowSettings,
} from '@worklyn/shared';
import { requireScope, requireOwner } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import { audit, nowIso, type Scope } from '../services/context.js';
import type { FlowClientFactory } from '../services/flow-client.js';
import { saveFlowConnection } from '../services/connections.js';
import { readCredential, type FlowOAuth } from '../services/flow-oauth.js';
import type { FlowSync } from '../services/flow-sync.js';
import type { SecretBox } from '../services/secrets.js';
import { chatChangesOf } from '../services/run-writes.js';

async function readSettings(scope: Scope, secrets: SecretBox): Promise<FlowSettings> {
  const row = await scope.db
    .selectFrom('integrations')
    .select(['url', 'account', 'last_sync_at', 'last_error', 'secret'])
    .where('organization_id', '=', scope.orgId)
    .where('kind', '=', 'flow')
    .executeTakeFirst();
  const org = await scope.db
    .selectFrom('organizations')
    .select('flow_write')
    .where('id', '=', scope.orgId)
    .executeTakeFirst();
  return {
    configured: Boolean(row),
    allowChanges: org?.flow_write === 1,
    authMethod: row ? readCredential(secrets.open(row.secret)).v : null,
    url: row?.url ?? null,
    account: row?.account ?? null,
    lastSyncAt: row?.last_sync_at ?? null,
    lastError: row?.last_error ?? null,
  };
}

/** Check a Flow connection by reading the signed-in profile; returns an account label. */
async function verifyFlow(connect: FlowClientFactory, url: string, token: string) {
  const client = await connect(url, token);
  try {
    const me = await client.call('flow_get_my_profile', {});
    const name = typeof me.fullname === 'string' ? me.fullname : null;
    const division = typeof me.divisionName === 'string' ? me.divisionName : null;
    return [name, division].filter(Boolean).join(' · ') || 'Connected';
  } finally {
    await client.close().catch(() => undefined);
  }
}

async function saveFlow(
  scope: Scope,
  secrets: SecretBox,
  values: { url: string; secret: string; account: string },
) {
  const row = {
    ...values,
    secret: secrets.seal(values.secret),
    last_error: null,
    updated_at: nowIso(),
  };
  await scope.db
    .insertInto('integrations')
    .values({ organization_id: scope.orgId, kind: 'flow', last_sync_at: null, ...row })
    .onConflict((oc) => oc.columns(['organization_id', 'kind']).doUpdateSet(row))
    .execute();
}

/** Flow connection settings (D24): URL + token, verified before saving, token encrypted. */
export async function integrationRoutes(
  app: FastifyInstance,
  {
    db,
    secrets,
    connect,
    sync,
    oauth,
    publicUrl,
  }: {
    db: Kysely<Database>;
    secrets: SecretBox;
    connect: FlowClientFactory;
    sync: FlowSync;
    oauth: FlowOAuth;
    publicUrl?: string;
  },
) {
  /* ---------- Connect with Flow (OAuth, D61) ---------- */

  app.post('/api/integrations/flow/oauth/start', async (request) => {
    const scope = requireOwner(request, db);
    const { url } = parse(flowOAuthStartSchema, request.body ?? {});
    // Flow sends the browser back to the address people use Worklyn on.
    const origin = publicOrigin(request, publicUrl);
    try {
      const authorizationUrl = await oauth.start({
        url,
        redirectUri: `${origin}/api/integrations/flow/oauth/callback`,
        orgId: scope.orgId,
        userId: scope.actor.id ?? '',
      });
      return { authorizationUrl };
    } catch (err) {
      throw new HttpError(
        400,
        'connection_failed',
        `Could not start Flow sign-in: ${err instanceof Error ? err.message : String(err)}`,
        [{ path: 'url', message: 'Check the Flow MCP server URL' }],
      );
    }
  });

  // Flow redirects the browser here. The single-use state ties it to the owner who started.
  app.get<{
    Querystring: { code?: string; state?: string; error?: string; error_description?: string };
  }>('/api/integrations/flow/oauth/callback', async (request, reply) => {
    const { code, state, error, error_description } = request.query;
    const back = (params: string) => reply.redirect(`/settings?${params}`);
    if (error || !code || !state) {
      if (state) oauth.cancel(state);
      const why =
        error === 'access_denied'
          ? 'Sign-in was cancelled'
          : error_description || error || 'Sign-in did not finish';
      return back(`flow_error=${encodeURIComponent(why.slice(0, 200))}`);
    }
    try {
      const done = await oauth.finish({ state, code, userId: request.me?.user.id ?? null });
      if (done.target === 'connector' || done.target === 'connector-mine') {
        throw new Error('This is not a Flow sign-in');
      }
      const account = await verifyFlow(connect, done.url, done.credential.tokens.access_token);
      if (done.target === 'personal') {
        await saveFlowConnection(db, secrets, {
          orgId: done.orgId,
          userId: done.userId,
          url: done.url,
          account,
          credential: done.credential,
        });
        await audit(
          { db, orgId: done.orgId, actor: { type: 'user', id: done.userId }, projects: null },
          'account.flow_connected',
          { type: 'user', id: done.userId },
          { url: done.url, account },
        );
        sync.poke();
        return reply.redirect('/?account=Flow');
      }
      const scope: Scope = {
        db,
        orgId: done.orgId,
        actor: { type: 'user', id: done.userId || null },
        projects: null,
      };
      await saveFlow(scope, secrets, {
        url: done.url,
        secret: JSON.stringify(done.credential),
        account,
      });
      await audit(
        scope,
        'integration.flow_connected',
        { type: 'integration', id: 'flow' },
        { url: done.url, account, method: 'oauth' },
      );
      sync.poke();
      return back('flow=connected');
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return back(`flow_error=${encodeURIComponent(why.slice(0, 200))}`);
    }
  });

  app.get('/api/integrations/flow', async (request): Promise<FlowSettings> =>
    readSettings(requireScope(request, db), secrets),
  );

  app.put('/api/integrations/flow', async (request): Promise<FlowSettings> => {
    const scope = requireOwner(request, db);
    const { url, token } = parse(flowSettingsInputSchema, request.body);

    // Test the connection first: never store settings that don't work.
    let account: string;
    try {
      account = await verifyFlow(connect, url, token);
    } catch (err) {
      throw new HttpError(
        400,
        'connection_failed',
        `Could not connect to Flow: ${err instanceof Error ? err.message : String(err)}`,
        [{ path: 'token', message: 'Check the URL and token' }],
      );
    }

    await saveFlow(scope, secrets, { url, secret: token, account });
    await audit(
      scope,
      'integration.flow_connected',
      { type: 'integration', id: 'flow' },
      { url, account },
    );
    sync.poke();
    return readSettings(scope, secrets);
  });

  // Whether agents may make changes in Flow (D112): one workspace setting, owners only.
  app.put('/api/integrations/flow/permissions', async (request): Promise<FlowSettings> => {
    const scope = requireOwner(request, db);
    const { allowChanges } = parse(flowPermissionsSchema, request.body);
    await db
      .updateTable('organizations')
      .set({ flow_write: allowChanges ? 1 : 0 })
      .where('id', '=', scope.orgId)
      .execute();
    await audit(
      scope,
      'integration.flow_permissions',
      { type: 'integration', id: 'flow' },
      { allowChanges },
    );
    return readSettings(scope, secrets);
  });

  // Changes from chat (D169): what a chat may change in Flow and the services. Owners set it.
  app.get('/api/settings/chat-changes', async (request): Promise<{ chatChanges: ChatChanges }> => {
    const scope = requireScope(request, db);
    return { chatChanges: await chatChangesOf(db, scope.orgId) };
  });
  app.put('/api/settings/chat-changes', async (request): Promise<{ chatChanges: ChatChanges }> => {
    const scope = requireOwner(request, db);
    const { chatChanges } = parse(chatChangesInputSchema, request.body);
    await db
      .updateTable('organizations')
      .set({ chat_changes: chatChanges })
      .where('id', '=', scope.orgId)
      .execute();
    await audit(
      scope,
      'settings.chat_changes',
      { type: 'organization', id: scope.orgId },
      { chatChanges },
    );
    return { chatChanges };
  });

  app.delete('/api/integrations/flow', async (request, reply) => {
    const scope = requireOwner(request, db);
    await db
      .deleteFrom('integrations')
      .where('organization_id', '=', scope.orgId)
      .where('kind', '=', 'flow')
      .execute();
    await audit(scope, 'integration.flow_disconnected', { type: 'integration', id: 'flow' });
    return reply.code(204).send();
  });

  /** Run a sync pass now (e.g. after fixing a Flow project id). */
  app.post('/api/integrations/flow/sync', async (request) => {
    requireOwner(request, db);
    await sync.syncAll();
    return { ok: true };
  });
}
