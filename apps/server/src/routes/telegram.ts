import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { telegramBotInputSchema, telegramLinkInputSchema } from '@worklyn/shared';
import { requireOwner, requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import { audit } from '../services/context.js';
import type { TelegramBridge } from '../services/telegram.js';

/** Telegram (D119): an owner connects the bot; each person links their own chat. */
export async function telegramRoutes(
  app: FastifyInstance,
  { db, telegram }: { db: Kysely<Database>; telegram: TelegramBridge },
) {
  app.get('/api/telegram', async (request) => telegram.status(requireScope(request, db)));

  app.put('/api/telegram/bot', async (request) => {
    const scope = requireOwner(request, db);
    const { token } = parse(telegramBotInputSchema, request.body ?? {});
    const status = await telegram.connect(scope, token);
    await audit(scope, 'telegram.connected', { type: 'telegram', id: null });
    return status;
  });

  app.delete('/api/telegram/bot', async (request, reply) => {
    const scope = requireOwner(request, db);
    await telegram.disconnect(scope);
    await audit(scope, 'telegram.disconnected', { type: 'telegram', id: null });
    return reply.status(204).send();
  });

  app.post('/api/telegram/link', async (request) => telegram.startLink(requireScope(request, db)));

  app.patch('/api/telegram/link', async (request) => {
    const scope = requireScope(request, db);
    const { send } = parse(telegramLinkInputSchema, request.body ?? {});
    return telegram.setSend(scope, send);
  });

  app.delete('/api/telegram/link', async (request, reply) => {
    await telegram.unlink(requireScope(request, db));
    return reply.status(204).send();
  });
}
