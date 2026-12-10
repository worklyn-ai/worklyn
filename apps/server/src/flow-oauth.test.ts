import { afterEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { FlowSettings } from '@worklyn/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import type { FlowClientFactory } from './services/flow-client.js';
import { FlowOAuth, readCredential } from './services/flow-oauth.js';
import { OWNER, sessionCookie } from './test-utils.js';

const MCP = 'https://flow.example/ai/mcp';
const AS = 'https://auth.example';

/** A fake Flow: protected-resource + authorization-server metadata, DCR and a token endpoint. */
function fakeFlow() {
  const calls = { register: 0, refresh: 0 };
  let issued = 0;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    );
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      if (url.origin !== 'https://flow.example') return json({}, 404);
      return json({ resource: MCP, authorization_servers: [AS], scopes_supported: ['user'] });
    }
    if (url.origin === AS && url.pathname.startsWith('/.well-known/')) {
      if (!url.pathname.startsWith('/.well-known/oauth-authorization-server')) return json({}, 404);
      return json({
        issuer: AS,
        authorization_endpoint: `${AS}/authorize`,
        token_endpoint: `${AS}/token`,
        registration_endpoint: `${AS}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (url.href === `${AS}/register`) {
      calls.register++;
      const meta = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return json({ ...meta, client_id: 'client-1' }, 201);
    }
    if (url.href === `${AS}/token`) {
      const form = new URLSearchParams(String(init?.body));
      if (form.get('grant_type') === 'authorization_code') {
        if (form.get('code') !== 'good-code' || !form.get('code_verifier')) {
          return json({ error: 'invalid_grant' }, 400);
        }
      } else if (form.get('grant_type') === 'refresh_token') {
        calls.refresh++;
        if (form.get('refresh_token') !== 'refresh-1') return json({ error: 'invalid_grant' }, 400);
        // Rotates the access token but keeps the refresh token.
        return json({ access_token: `access-${++issued}`, token_type: 'Bearer', expires_in: 3600 });
      }
      return json({
        access_token: `access-${++issued}`,
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }
    return json({ error: 'not found' }, 404);
  }) as typeof fetch;
  return { fetchFn, calls };
}

describe('FlowOAuth (Connect with Flow)', () => {
  it('discovers, registers, signs in with PKCE, and refreshes before expiry', async () => {
    const flow = fakeFlow();
    const oauth = new FlowOAuth(flow.fetchFn);
    const redirectUri = 'http://localhost:5690/api/integrations/flow/oauth/callback';
    const link = new URL(await oauth.start({ url: MCP, redirectUri, orgId: 'o1', userId: 'u1' }));
    expect(link.origin + link.pathname).toBe(`${AS}/authorize`);
    expect(link.searchParams.get('client_id')).toBe('client-1');
    expect(link.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(link.searchParams.get('code_challenge_method')).toBe('S256');
    expect(link.searchParams.get('resource')).toBe(MCP);
    const state = link.searchParams.get('state')!;
    expect(state.length).toBeGreaterThan(30);

    await expect(oauth.finish({ state, code: 'good-code', userId: 'u2' })).rejects.toThrow(
      /same browser/,
    );
    const done = await oauth.finish({ state, code: 'good-code', userId: 'u1' });
    expect(done).toMatchObject({ orgId: 'o1', userId: 'u1', url: MCP });
    expect(done.credential.tokens.access_token).toBe('access-1');
    // The state is single-use.
    await expect(oauth.finish({ state, code: 'good-code', userId: 'u1' })).rejects.toThrow(
      /expired/,
    );

    // A second sign-in reuses the registration.
    await oauth.start({ url: MCP, redirectUri, orgId: 'o1', userId: 'u1' });
    expect(flow.calls.register).toBe(1);

    // Fresh tokens are used as-is; nearly expired ones are refreshed.
    expect(await oauth.accessToken(done.credential)).toEqual({ token: 'access-1', updated: null });
    const old = { ...done.credential, obtainedAt: Date.now() - 3_590_000 };
    const refreshed = await oauth.accessToken(old);
    expect(refreshed.token).toBe('access-2');
    expect(refreshed.updated?.tokens.refresh_token).toBe('refresh-1');
    expect(flow.calls.refresh).toBe(1);

    // A rejected refresh asks the owner to reconnect.
    const revoked = { ...old, tokens: { ...old.tokens, refresh_token: 'revoked' } };
    await expect(oauth.accessToken(revoked)).rejects.toThrow(/Reconnect in Settings/);
  });

  it('reads saved secrets as a pasted token or a sign-in', () => {
    expect(readCredential('plain-token')).toEqual({ v: 'token', token: 'plain-token' });
    expect(readCredential('{not json')).toEqual({ v: 'token', token: '{not json' });
    const saved = JSON.stringify({
      v: 'oauth',
      tokens: { access_token: 'a', token_type: 'Bearer' },
    });
    expect(readCredential(saved).v).toBe('oauth');
  });
});

describe('Connect with Flow routes', () => {
  let handle: DbHandle;
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  async function setup() {
    const flow = fakeFlow();
    const tokensSeen: string[] = [];
    const connectFlow: FlowClientFactory = async (_url, token) => {
      tokensSeen.push(token);
      return {
        call: async () => ({ fullname: 'Test Owner', divisionName: 'Platform' }),
        close: async () => undefined,
      };
    };
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    app = await buildApp({ db: handle.db, connectFlow, flowOAuth: new FlowOAuth(flow.fetchFn) });
    const cookie = sessionCookie(
      await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }),
    );
    return { cookie, tokensSeen };
  }

  it('signs in through Flow and saves the connection', async () => {
    const { cookie, tokensSeen } = await setup();
    const start = await app.inject({
      method: 'POST',
      url: '/api/integrations/flow/oauth/start',
      headers: { cookie, host: 'localhost:5690', origin: 'http://localhost:5690' },
      payload: { url: MCP },
    });
    expect(start.statusCode).toBe(200);
    const link = new URL((start.json() as { authorizationUrl: string }).authorizationUrl);
    expect(link.searchParams.get('redirect_uri')).toBe(
      'http://localhost:5690/api/integrations/flow/oauth/callback',
    );

    const callback = `/api/integrations/flow/oauth/callback?code=good-code&state=${link.searchParams.get('state')}`;
    // A browser without the owner's session can't finish it (login CSRF), and the link
    // stays usable for the owner.
    const stranger = await app.inject({ method: 'GET', url: callback });
    expect(stranger.headers.location).toMatch(/flow_error=.*same%20browser/);
    expect(tokensSeen).toEqual([]);

    // Flow sends the owner's browser back (SameSite=Lax sends the cookie on this redirect).
    const back = await app.inject({ method: 'GET', url: callback, headers: { cookie } });
    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe('/settings?flow=connected');
    expect(tokensSeen).toEqual(['access-1']);

    const settings = (
      await app.inject({ method: 'GET', url: '/api/integrations/flow', headers: { cookie } })
    ).json() as FlowSettings;
    expect(settings).toMatchObject({
      configured: true,
      authMethod: 'oauth',
      url: MCP,
      account: 'Test Owner · Platform',
    });
  });

  it('reports a cancelled or stale sign-in back to Settings', async () => {
    await setup();
    const cancelled = await app.inject({
      method: 'GET',
      url: '/api/integrations/flow/oauth/callback?error=access_denied&state=x',
    });
    expect(cancelled.headers.location).toBe('/settings?flow_error=Sign-in%20was%20cancelled');
    const stale = await app.inject({
      method: 'GET',
      url: '/api/integrations/flow/oauth/callback?code=good-code&state=unknown',
    });
    expect(String(stale.headers.location)).toMatch(/^\/settings\?flow_error=This%20sign-in%20link/);
  });

  it('requires a signed-in owner to start', async () => {
    await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/integrations/flow/oauth/start',
      headers: { host: 'localhost:5690', origin: 'http://localhost:5690' },
      payload: {},
    });
    expect(res.statusCode).toBe(401);
  });
});
