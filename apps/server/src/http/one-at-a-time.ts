import type { FastifyInstance } from 'fastify';

/** Things whose state a write checks first and changes after. */
const OBJECT = /^\/api\/(tasks|goals|requests)\/:id(\/|$)/;

/**
 * Changes to one task, goal or request run one after another (D256). A route looks at
 * the state and then acts on it, with git work in between, so two people who press a button in
 * the same moment both got through: a result could be accepted and sent back at once. Now the
 * second one meets the new state, and gets its usual message. Reading never waits.
 */
export function registerOneAtATime(app: FastifyInstance) {
  const last = new Map<string, Promise<unknown>>();
  app.addHook('onRoute', (route) => {
    const kind = OBJECT.exec(route.url)?.[1];
    // Stopping work must never wait for the work.
    if (!kind || /\/(cancel|stop)$/.test(route.url)) return;
    if ([route.method].flat().every((m) => m === 'GET' || m === 'HEAD' || m === 'OPTIONS')) return;
    const { handler } = route;
    route.handler = async function (request, reply) {
      const key = `${kind} ${(request.params as { id: string }).id}`;
      const before = last.get(key);
      const run = (before ?? Promise.resolve()).then(() => handler.call(this, request, reply));
      // The next one waits for the end, however it ends.
      const ended = run.then(
        () => undefined,
        () => undefined,
      );
      last.set(key, ended);
      try {
        return await run;
      } finally {
        if (last.get(key) === ended) last.delete(key);
      }
    };
  });
}
