import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { attachmentUploadSchema, type Attachment } from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import { assertNotHeld } from '../services/access.js';
import { assertClientMay } from '../services/client-limits.js';
import { openAttachment, saveAttachment } from '../services/attachments.js';

type IdParams = { Params: { id: string } };

/** Attachments (D71): upload a file for a chat message, and read it back. */
export async function attachmentRoutes(
  app: FastifyInstance,
  { db, dataDir }: { db: Kysely<Database>; dataDir: string },
) {
  app.post(
    '/api/attachments',
    // Base64 of an 8 MB file, plus a little JSON.
    { bodyLimit: 12 * 1024 * 1024 },
    async (request, reply): Promise<Attachment> => {
      const scope = requireScope(request, db);
      const input = parse(attachmentUploadSchema, request.body);
      await assertClientMay(scope, 'files');
      reply.code(201);
      return saveAttachment(scope, dataDir, input);
    },
  );

  app.get<IdParams>('/api/attachments/:id', async (request, reply) => {
    const scope = requireScope(request, db);
    await assertNotHeld(db, request.params.id, scope.actor.id);
    const { meta, stream } = await openAttachment(scope, dataDir, request.params.id);
    // Images show inline; everything else downloads. Never sniff into HTML.
    const inline = /^image\/(png|jpe?g|gif|webp)$/i.test(meta.mime);
    return reply
      .header('content-type', inline ? meta.mime : 'application/octet-stream')
      .header('x-content-type-options', 'nosniff')
      .header(
        'content-disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(meta.name)}"`,
      )
      .send(stream);
  });
}
