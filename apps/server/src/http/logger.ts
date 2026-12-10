import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { formatDuration, paint, type Logger } from '@worklyn/shared/log';

/** Fastify's own chatter we replace with our banner and request lines. */
const SKIP = [/^Server listening at/, /^incoming request$/, /^request completed$/];

/**
 * Fastify expects a pino-style logger. This one prints through Worklyn's logger instead, so
 * route errors (`request.log.error(err)`) show up as readable, coloured lines.
 */
export function fastifyLogger(log: Logger): FastifyBaseLogger {
  const call =
    (kind: 'debug' | 'info' | 'warn' | 'error') =>
    (first: unknown, second?: unknown): void => {
      let msg: string;
      let err: unknown;
      if (first instanceof Error) {
        err = first;
        msg = typeof second === 'string' ? second : 'Request failed';
      } else if (typeof first === 'string') {
        msg = first;
      } else if (first && typeof first === 'object') {
        const o = first as { err?: unknown; msg?: unknown };
        err = o.err;
        msg = typeof second === 'string' ? second : typeof o.msg === 'string' ? o.msg : '';
      } else {
        msg = String(first);
      }
      if (!msg && err instanceof Error) msg = err.message;
      if (SKIP.some((re) => re.test(msg))) return;
      if (kind === 'error') log.error(msg, err);
      else log[kind](msg);
    };

  const adapter: FastifyBaseLogger = {
    level: 'debug',
    fatal: call('error'),
    error: call('error'),
    warn: call('warn'),
    info: call('info'),
    debug: call('debug'),
    trace: () => undefined,
    silent: () => undefined,
    child: () => adapter,
  } as unknown as FastifyBaseLogger;
  return adapter;
}

const statusStyle = (code: number) =>
  code >= 500 ? 'red' : code >= 400 ? 'yellow' : code >= 300 ? 'cyan' : 'green';

/**
 * One line per API request at debug level (WORKLYN_LOG_LEVEL=debug):
 *   GET     /api/tasks/page  200  12ms
 * Server errors are always shown (by the error handler); static files are never logged.
 */
export function registerRequestLog(app: FastifyInstance, log: Logger) {
  if (!log.enabled('debug')) return;
  app.addHook('onResponse', async (request, reply) => {
    const url = request.url.split('?')[0] ?? request.url;
    if (!url.startsWith('/api/') && !url.startsWith('/git/')) return;
    const code = reply.statusCode;
    log.debug(
      `${paint('bold', request.method.padEnd(6))} ${url}  ${paint(statusStyle(code), String(code))}  ${paint('gray', formatDuration(reply.elapsedTime))}`,
    );
  });
}
