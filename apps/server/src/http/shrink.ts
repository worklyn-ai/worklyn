import type { FastifyReply, FastifyRequest } from 'fastify';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const zip = promisify(gzip);
/** Smaller answers gain nothing. */
const FROM = 8 * 1024;

/** Long lists travel about ten times smaller (D258): it counts on a phone or over a VPN. */
export async function shrinkAnswer(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): Promise<unknown> {
  if (typeof payload !== 'string' || payload.length < FROM) return payload;
  if (!/\bjson\b/.test(String(reply.getHeader('content-type') ?? ''))) return payload;
  if (reply.hasHeader('content-encoding')) return payload;
  reply.header('vary', 'accept-encoding');
  if (!/\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))) return payload;
  reply.header('content-encoding', 'gzip');
  reply.removeHeader('content-length');
  return zip(payload, { level: 4 });
}
