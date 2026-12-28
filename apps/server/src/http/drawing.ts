import { randomBytes } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { draftPage, draftPolicy } from '../services/request-drafts.js';

/** What an AI drew, as a page for the locked frame that shows it (D219). */
export function sendDrawing(reply: FastifyReply, drawing: { title: string; html: string }) {
  const nonce = randomBytes(16).toString('base64');
  return reply
    .header('Content-Security-Policy', draftPolicy(nonce))
    .header('X-Frame-Options', 'SAMEORIGIN')
    .header('Cache-Control', 'private, no-store')
    .type('text/html; charset=utf-8')
    .send(draftPage(drawing, nonce));
}
