import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  loginInputSchema,
  passwordResetTokenSchema,
  passwordResetUseSchema,
  setupInputSchema,
  type Me,
  type PasswordResetPreview,
  type SetupStatus,
} from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import {
  clearSessionCookie,
  LoginLimiter,
  requireScope,
  setSessionCookie,
} from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import {
  authenticate,
  createSession,
  deleteSession,
  needsSetup,
  resolveSession,
  setupOwner,
} from '../services/identity.js';
import { previewReset, applyReset } from '../services/password-resets.js';

export async function authRoutes(
  app: FastifyInstance,
  {
    db,
    bus,
    onSetupComplete,
    setupToken,
  }: {
    db: Kysely<Database>;
    bus: LiveBus;
    onSetupComplete?: () => Promise<void> | undefined;
    /**
     * When set, creating the first account needs this one-time token (from the setup link the
     * server prints), so whoever reaches a fresh server first can't claim it.
     */
    setupToken?: string;
  },
) {
  // One address on one account; one account from anywhere (so many addresses can't guess one
  // password together; a little higher, so a stranger can't easily lock someone out); and one
  // address on all accounts (high, because an office can share one address) (D256).
  const byPerson = new LoginLimiter(10);
  const byAccount = new LoginLimiter(20);
  const byAddress = new LoginLimiter(50);

  app.get('/api/setup', async (): Promise<SetupStatus> => ({ needsSetup: await needsSetup(db) }));

  app.post('/api/setup', async (request, reply): Promise<Me> => {
    if (setupToken && !sameSecret(request.headers['x-setup-token'], setupToken)) {
      throw new HttpError(
        403,
        'setup_token_required',
        process.env.WORKLYN_DOCKER
          ? 'Open the newest Setup link: run "docker logs worklyn" to see it. Each restart makes a new one.'
          : 'Open the newest setup link shown in the terminal where Worklyn is running. Each restart makes a new one.',
      );
    }
    const input = parse(setupInputSchema, request.body);
    const user = await setupOwner(db, input);
    // Start the built-in worker now that an organization exists.
    await onSetupComplete?.()?.catch((err: unknown) => request.log.error(err));
    const { token } = await createSession(db, user.id);
    setSessionCookie(request, reply, token);
    reply.code(201);
    return (await resolveSession(db, token))!;
  });

  app.post('/api/auth/login', async (request, reply): Promise<Me> => {
    const input = parse(loginInputSchema, request.body);
    const account = input.email.trim().toLowerCase();
    const person = `${request.ip} ${account}`;
    byAddress.check(request.ip);
    byAccount.check(account);
    byPerson.take(person);
    byAccount.take(account);
    byAddress.take(request.ip);
    const user = await authenticate(db, input.email, input.password);
    if (!user) {
      throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect');
    }
    byPerson.succeed(person);
    byAccount.succeed(account);
    // Only this try: signing in to one's own account doesn't clear guesses at others.
    byAddress.giveBack(request.ip);
    const { token } = await createSession(db, user.id);
    setSessionCookie(request, reply, token);
    return (await resolveSession(db, token))!;
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionToken) await deleteSession(db, request.sessionToken);
    clearSessionCookie(reply);
    return reply.code(204).send();
  });

  /* A forgotten password (D250): whoever has the link. It comes in the body, never the address. */
  const byLink = new LoginLimiter(20);
  const tried = async <T>(ip: string, act: () => Promise<T>): Promise<T> => {
    byLink.take(ip);
    try {
      const done = await act();
      byLink.giveBack(ip);
      return done;
    } catch (err) {
      if (!(err instanceof HttpError && err.code === 'reset_invalid')) byLink.giveBack(ip);
      throw err;
    }
  };

  app.post(
    '/api/password-resets/preview',
    async (request, reply): Promise<PasswordResetPreview> => {
      const { token } = parse(passwordResetTokenSchema, request.body);
      reply.header('cache-control', 'no-store');
      return tried(request.ip, () => previewReset(db, token));
    },
  );

  app.post('/api/password-resets/use', async (request): Promise<{ email: string }> => {
    const { token, password } = parse(passwordResetUseSchema, request.body);
    const done = await tried(request.ip, () => applyReset(db, bus, token, password));
    // They may have guessed too often before they asked for the link.
    byAccount.succeed(done.email.toLowerCase());
    byPerson.succeed(`${request.ip} ${done.email.toLowerCase()}`);
    return done;
  });

  app.get('/api/auth/me', async (request): Promise<Me> => {
    requireScope(request, db);
    return request.me!;
  });
}

/** Constant-time comparison of a presented secret with the expected one. */
function sameSecret(presented: unknown, expected: string): boolean {
  if (typeof presented !== 'string') return false;
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(presented), digest(expected));
}
