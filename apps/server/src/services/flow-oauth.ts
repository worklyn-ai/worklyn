import { randomBytes } from 'node:crypto';
import {
  discoverAuthorizationServerMetadata,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  AuthorizationServerMetadata,
  OAuthClientInformationFull,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';

/** A Flow sign-in saved for an organization (D61). Sealed with the SecretBox like tokens. */
export interface FlowOAuthCredential {
  v: 'oauth';
  authServer: string;
  resource: string;
  clientInformation: OAuthClientInformationFull;
  tokens: OAuthTokens;
  /** When the tokens were issued (ms), to know when they expire. */
  obtainedAt: number;
}

export type FlowCredential = { v: 'token'; token: string } | FlowOAuthCredential;

/** Saved secrets are either a pasted access token or a sign-in (JSON). */
export function readCredential(plain: string): FlowCredential {
  if (plain.startsWith('{')) {
    try {
      const parsed = JSON.parse(plain) as FlowOAuthCredential;
      if (parsed.v === 'oauth' && parsed.tokens?.access_token) return parsed;
    } catch {
      // Fall through: treat it as a token.
    }
  }
  return { v: 'token', token: plain };
}

/** Whose connection a sign-in is for: the workspace, or the person who started it (D66). */
export type FlowTarget = 'workspace' | 'personal' | 'connector' | 'connector-mine';

interface Pending {
  target: FlowTarget;
  /** What the sign-in is for, e.g. a connector id (D92). */
  subject: string | null;
  orgId: string;
  userId: string;
  url: string;
  authServer: string;
  resource: string;
  metadata: AuthorizationServerMetadata | undefined;
  clientInformation: OAuthClientInformationFull;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

const PENDING_TTL_MS = 10 * 60_000;
/** Refresh a little before the access token actually expires. */
const REFRESH_MARGIN_MS = 60_000;

/**
 * "Connect with Flow": the standard MCP authorization flow (OAuth 2.1 + PKCE with dynamic
 * client registration), with Worklyn's server as the client. The browser only visits
 * Flow's sign-in page; codes and tokens never pass through the web app.
 */
export class FlowOAuth {
  private readonly pending = new Map<string, Pending>();
  /** Client registrations, per authorization server and redirect URI. */
  private readonly clients = new Map<string, OAuthClientInformationFull>();

  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  /** Discover, register if needed, and return the URL of Flow's sign-in page. */
  async start(opts: {
    url: string;
    redirectUri: string;
    orgId: string;
    userId: string;
    target?: FlowTarget;
    subject?: string;
  }): Promise<string> {
    this.prune();
    const info = await discoverOAuthServerInfo(opts.url, { fetchFn: this.fetchFn });
    const authServer = info.authorizationServerUrl;
    const metadata = info.authorizationServerMetadata;
    const resource = info.resourceMetadata?.resource ?? opts.url;
    const scope =
      info.resourceMetadata?.scopes_supported?.join(' ') ??
      metadata?.scopes_supported?.join(' ') ??
      undefined;

    const key = `${authServer} ${opts.redirectUri}`;
    let clientInformation = this.clients.get(key);
    if (!clientInformation) {
      clientInformation = await registerClient(authServer, {
        ...(metadata && { metadata }),
        clientMetadata: {
          client_name: 'Worklyn',
          redirect_uris: [opts.redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          ...(scope && { scope }),
        },
        fetchFn: this.fetchFn,
      });
      this.clients.set(key, clientInformation);
    }

    const state = randomBytes(32).toString('base64url');
    const { authorizationUrl, codeVerifier } = await startAuthorization(authServer, {
      ...(metadata && { metadata }),
      clientInformation,
      redirectUrl: opts.redirectUri,
      state,
      resource,
      ...(scope && { scope }),
    });
    this.pending.set(state, {
      target: opts.target ?? 'workspace',
      subject: opts.subject ?? null,
      orgId: opts.orgId,
      userId: opts.userId,
      url: opts.url,
      authServer,
      resource,
      metadata,
      clientInformation,
      codeVerifier,
      redirectUri: opts.redirectUri,
      createdAt: Date.now(),
    });
    return authorizationUrl.toString();
  }

  /** Complete a sign-in from Flow's redirect. The state is single-use. */
  async finish(opts: { state: string; code: string; userId: string | null }): Promise<{
    target: FlowTarget;
    subject: string | null;
    orgId: string;
    userId: string;
    url: string;
    credential: FlowOAuthCredential;
  }> {
    this.prune();
    const p = this.pending.get(opts.state);
    if (!p) throw new Error('This sign-in link has expired. Start again from Settings.');
    // A sign-in finishes only in the session that started it, so nobody can attach their
    // own Flow account to someone else (login CSRF).
    if (p.userId !== opts.userId) {
      throw new Error('Finish the sign-in in the same browser and account that started it.');
    }
    this.pending.delete(opts.state);
    const tokens = await exchangeAuthorization(p.authServer, {
      ...(p.metadata && { metadata: p.metadata }),
      clientInformation: p.clientInformation,
      authorizationCode: opts.code,
      codeVerifier: p.codeVerifier,
      redirectUri: p.redirectUri,
      resource: p.resource,
      fetchFn: this.fetchFn,
    });
    return {
      target: p.target,
      subject: p.subject,
      orgId: p.orgId,
      userId: p.userId,
      url: p.url,
      credential: {
        v: 'oauth',
        authServer: p.authServer,
        resource: p.resource,
        clientInformation: p.clientInformation,
        tokens,
        obtainedAt: Date.now(),
      },
    };
  }

  /** Forget a started sign-in (e.g. the user cancelled on Flow's page). */
  cancel(state: string) {
    this.pending.delete(state);
  }

  /**
   * A usable access token, refreshing it when it is about to expire. Returns the updated
   * credential when it changed so the caller can save it.
   */
  async accessToken(
    credential: FlowCredential,
    /** Refresh even if the token looks valid: Flow just refused it (D86). */
    options: { force?: boolean } = {},
  ): Promise<{ token: string; updated: FlowOAuthCredential | null }> {
    if (credential.v === 'token') return { token: credential.token, updated: null };
    const { tokens } = credential;
    const expiresAt = tokens.expires_in
      ? credential.obtainedAt + tokens.expires_in * 1000
      : Number.POSITIVE_INFINITY;
    if (!(options.force && tokens.refresh_token) && Date.now() < expiresAt - REFRESH_MARGIN_MS) {
      return { token: tokens.access_token, updated: null };
    }
    if (!tokens.refresh_token) {
      throw new Error('Flow sign-in expired. Reconnect in Settings → Flow.');
    }
    const metadata = await discoverAuthorizationServerMetadata(credential.authServer, {
      fetchFn: this.fetchFn,
    });
    let fresh: OAuthTokens;
    try {
      fresh = await refreshAuthorization(credential.authServer, {
        ...(metadata && { metadata }),
        clientInformation: credential.clientInformation,
        refreshToken: tokens.refresh_token,
        resource: credential.resource,
        fetchFn: this.fetchFn,
      });
    } catch (err) {
      throw new Error(
        `Flow sign-in expired. Reconnect in Settings → Flow. (${err instanceof Error ? err.message : String(err)})`,
        { cause: err },
      );
    }
    const updated: FlowOAuthCredential = {
      ...credential,
      // Servers may rotate the refresh token, or keep the old one.
      tokens: { ...fresh, refresh_token: fresh.refresh_token ?? tokens.refresh_token },
      obtainedAt: Date.now(),
    };
    return { token: updated.tokens.access_token, updated };
  }

  private prune() {
    const now = Date.now();
    for (const [state, p] of this.pending) {
      if (now - p.createdAt > PENDING_TTL_MS) this.pending.delete(state);
    }
  }
}
