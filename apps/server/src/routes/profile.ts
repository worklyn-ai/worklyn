import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  avatarUploadSchema,
  passwordChangeSchema,
  profileInputSchema,
  type Me,
} from '@worklyn/shared';
import { LoginLimiter, requireScope } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import { loadMe } from '../services/identity.js';
import {
  changePassword,
  readAvatar,
  removeAvatar,
  setAvatar,
  updateProfile,
} from '../services/profile.js';

/** Your profile (D93): your name and photo. Each person changes only their own. */
export async function profileRoutes(
  app: FastifyInstance,
  { db, dataDir }: { db: Kysely<Database>; dataDir: string },
) {
  app.patch('/api/me/profile', async (request): Promise<Me> => {
    const scope = requireScope(request, db);
    await updateProfile(scope, parse(profileInputSchema, request.body));
    return loadMe(db, scope.actor.id!);
  });

  // A signed-in session can't be used to guess the password: a few wrong tries, then a wait.
  const guesses = new LoginLimiter(5);
  app.put('/api/me/password', async (request, reply) => {
    const scope = requireScope(request, db);
    const input = parse(passwordChangeSchema, request.body);
    const who = scope.actor.id!;
    guesses.check(who);
    if (!(await changePassword(scope, input, request.sessionToken))) {
      guesses.fail(who);
      throw new HttpError(400, 'wrong_password', 'Your current password is incorrect', [
        { path: 'currentPassword', message: 'Incorrect password' },
      ]);
    }
    guesses.succeed(who);
    return reply.code(204).send();
  });

  app.put(
    '/api/me/avatar',
    // Base64 of a photo under 512 KB, plus a little JSON.
    { bodyLimit: 1024 * 1024 },
    async (request): Promise<Me> => {
      const scope = requireScope(request, db);
      await setAvatar(scope, dataDir, parse(avatarUploadSchema, request.body).image);
      return loadMe(db, scope.actor.id!);
    },
  );

  app.delete('/api/me/avatar', async (request): Promise<Me> => {
    const scope = requireScope(request, db);
    await removeAvatar(scope, dataDir);
    return loadMe(db, scope.actor.id!);
  });

  app.get<{ Params: { id: string } }>('/api/avatars/:id', async (request, reply) => {
    const { bytes, type } = await readAvatar(requireScope(request, db), dataDir, request.params.id);
    return (
      reply
        .header('content-type', type)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'")
        // The id changes with every new photo, so the browser can keep this one.
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(bytes)
    );
  });
}
