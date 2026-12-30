import { randomBytes, timingSafeEqual } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { isBuilder, SEE_AS_HEADER, type Me } from '@worklyn/shared';
import { resolveAccessToken } from '../services/access-tokens.js';
import { loadMe, resolveSession, SESSION_TTL_MS } from '../services/identity.js';
import {
  gateAsker,
  gateFiles,
  gateRequest,
  projectsOf,
  requestProjectsOf,
  SEE_AS_ROUTES,
} from '../services/access.js';
import type { Scope } from '../services/context.js';
import { HttpError } from './errors.js';

export const SESSION_COOKIE = 'worklyn_session';

declare module 'fastify' {
  interface FastifyRequest {
    me: Me | null;
    /** The projects they can open (D217); null: all. Nobody signed in opens none. */
    projects: string[] | null;
    sessionToken: string | null;
    /** An owner looks as a client does (D225): `me` is that client, and nothing can change. */
    looking: boolean;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function registerAuth(
  app: FastifyInstance,
  db: Kysely<Database>,
  /** Exact origins Worklyn is published at behind a proxy (D154), e.g. https://pc.tailnet.ts.net. */
  proxyOrigins?: ReadonlySet<string>,
) {
  await app.register(fastifyCookie);
  app.decorateRequest('me', null);
  app.decorateRequest('projects', null);
  app.decorateRequest('sessionToken', null);
  app.decorateRequest('looking', false);

  app.addHook('onRequest', async (request) => {
    // CSRF defense: state-changing requests must come from our own origin. Combined with
    // SameSite=Lax cookies and JSON-only bodies this blocks cross-site form posts.
    if (!SAFE_METHODS.has(request.method)) {
      const origin = request.headers.origin;
      if (origin) {
        let host: string | null = null;
        try {
          host = new URL(origin).host;
        } catch {
          // fall through: malformed origin is rejected below
        }
        const sameHost = host === request.headers.host;
        // Behind a proxy (Tailscale Serve, Caddy) the Host header can differ from the page's
        // address: the exact public origins configured for it are still us.
        const published = !!proxyOrigins?.has(origin.toLowerCase().replace(/\/$/, ''));
        if (!sameHost && !published) {
          throw new HttpError(403, 'forbidden_origin', 'Cross-origin request rejected');
        }
      }
    }

    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      request.sessionToken = token;
      request.me = await resolveSession(db, token);
      if (request.me && request.headers[SEE_AS_HEADER] !== undefined) await lookAs(db, request);
    } else if (accessTokenAllowed(request)) {
      // A personal access token (D146): only for Worklyn's MCP endpoint, and the calls it
      // makes on the person's behalf; never for the rest of the API.
      const auth = request.headers.authorization;
      if (auth?.startsWith('Bearer ')) request.me = await resolveAccessToken(db, auth.slice(7));
      // Their own AI tools would read code (D218).
      if (onlyAsks(request)) request.me = null;
    }
    // Read on every request, so a change counts at once.
    // For who only asks they are those they ask about; the gate below keeps the rest closed.
    request.projects = !request.me
      ? []
      : onlyAsks(request)
        ? await requestProjectsOf(db, request.me.user.id)
        : await projectsOf(db, request.me.user.id);
  });

  // Someone invited to some projects (D217) can't reach the others, whatever the route does.
  app.addHook('preHandler', async (request) => {
    if (!request.me) return;
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    if (request.looking && !SEE_AS_ROUTES.has(`${method} ${request.routeOptions.url ?? ''}`)) {
      throw new HttpError(403, 'only_looking', 'You are only looking. Nothing was changed.');
    }
    if (onlyAsks(request)) {
      await gateAsker(db, request.projects, {
        role: request.me.user.role,
        method: request.method,
        route: request.routeOptions.url ?? '',
        params: request.params,
        body: request.body,
        userId: request.me.user.id,
      });
    }
    const asked = {
      route: request.routeOptions.url ?? '',
      params: request.params,
      query: request.query,
      body: request.body,
      userId: request.me.user.id,
    };
    await gateFiles(db, request.projects, asked);
    if (!request.projects) return;
    await gateRequest(db, request.projects, asked);
  });
}

/**
 * From here on this request is the client's, with everything that is closed to them, so what an
 * owner sees is what the client sees. Only owners, only clients of their own workspace, and only
 * to read: never a teammate's private chats.
 */
async function lookAs(db: Kysely<Database>, request: FastifyRequest): Promise<void> {
  const owner = request.me!;
  request.me = null;
  if (owner.user.role !== 'owner') {
    throw new HttpError(403, 'owner_only', 'Only workspace owners can do this');
  }
  const client = await db
    .selectFrom('users')
    .select('id')
    .where('id', '=', String(request.headers[SEE_AS_HEADER]))
    .where('organization_id', '=', owner.organization.id)
    .where('role', '=', 'client')
    .executeTakeFirst();
  if (!client) throw new HttpError(404, 'see_as_gone', 'This client is no longer here');
  request.me = await loadMe(db, client.id);
  request.looking = true;
}

/** Asks for work, never sees code: Business people (D218) and clients (D224). */
export const onlyAsks = (request: FastifyRequest) =>
  !!request.me && !isBuilder(request.me.user.role);

/** Marks the MCP endpoint's own calls into the API (D146); new for every server start. */
export const INTERNAL_CALL_SECRET = randomBytes(24).toString('hex');
export const INTERNAL_CALL_HEADER = 'x-worklyn-internal';
export const WORKLYN_MCP_PATH = '/mcp/worklyn';

function accessTokenAllowed(request: FastifyRequest): boolean {
  const path = request.url.split('?')[0];
  if (path === WORKLYN_MCP_PATH) return true;
  const mark = request.headers[INTERNAL_CALL_HEADER];
  return typeof mark === 'string' && safeEqual(mark, INTERNAL_CALL_SECRET);
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function setSessionCookie(request: FastifyRequest, reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: request.protocol === 'https',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Returns the signed-in user's scope or throws 401. */
export function requireScope(request: FastifyRequest, db: Kysely<Database>): Scope {
  const me = request.me;
  if (!me) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
  return {
    db,
    orgId: me.organization.id,
    actor: { type: 'user', id: me.user.id },
    projects: request.projects,
  };
}

/** Like requireScope, but only workspace owners may continue (D63). */
export function requireOwner(request: FastifyRequest, db: Kysely<Database>): Scope {
  const scope = requireScope(request, db);
  if (request.me!.user.role !== 'owner') {
    throw new HttpError(403, 'owner_only', 'Only workspace owners can do this');
  }
  return scope;
}

/** Small in-memory limiter for failed logins: `max` failures per key per 15 minutes. */
export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 15 * 60 * 1000,
  ) {}

  check(key: string) {
    const entry = this.failures.get(key);
    if (entry && entry.resetAt > Date.now() && entry.count >= this.max) {
      throw new HttpError(429, 'too_many_attempts', 'Too many failed sign-ins. Try again later.');
    }
  }

  /**
   * Counts a try before its password is checked, so many tries at once can't all pass (D256).
   * `succeed` or `giveBack` takes it off again.
   */
  take(key: string) {
    this.check(key);
    this.fail(key);
  }

  giveBack(key: string) {
    const entry = this.failures.get(key);
    if (entry) entry.count -= 1;
  }

  fail(key: string) {
    const now = Date.now();
    // Forget expired entries now and then, so the map can't grow without bound.
    if (this.failures.size > 10_000) {
      for (const [k, e] of this.failures) if (e.resetAt <= now) this.failures.delete(k);
    }
    const entry = this.failures.get(key);
    if (!entry || entry.resetAt <= now) {
      this.failures.set(key, { count: 1, resetAt: now + this.windowMs });
    } else {
      entry.count += 1;
    }
  }

  succeed(key: string) {
    this.failures.delete(key);
  }
}
