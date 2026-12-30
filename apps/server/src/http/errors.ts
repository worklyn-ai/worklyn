import type { FastifyError, FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { ApiError } from '@worklyn/shared';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly issues?: ApiError['issues'],
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} not found`);

/** Validate untrusted input with a shared zod schema; throws a 400 with field issues. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  throw new HttpError(
    400,
    'validation_error',
    'Some fields are invalid',
    result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

/**
 * Git said no (a wrong address, no access, a full disk): people see why and what to do (D256),
 * not "Something went wrong". Business and clients never see the project's addresses.
 */
export function gitProblem(err: Error, role: string | undefined): string | null {
  const said = /^git [\w-]+ failed: ([\s\S]+)$/.exec(err.message)?.[1];
  if (!said) return null;
  const what = 'Worklyn could not open the project’s code';
  if (role !== 'owner' && role !== 'member') return `${what}. Ask a developer to look at it.`;
  // An address can hold a password.
  return `${what}: ${said.replace(/\/\/[^\s/@]+@/g, '//')}`;
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError | HttpError, request, reply) => {
    if (err instanceof HttpError) {
      const body: ApiError = { error: err.code, message: err.message };
      if (err.issues) body.issues = err.issues;
      return reply.code(err.statusCode).send(body);
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply
        .code(err.statusCode)
        .send({ error: err.code ?? 'bad_request', message: err.message });
    }
    request.log.error(err);
    const git = gitProblem(err, request.me?.user.role);
    if (git) return reply.code(502).send({ error: 'git_failed', message: git });
    return reply.code(500).send({ error: 'internal_error', message: 'Something went wrong' });
  });
}
