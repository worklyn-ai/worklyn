import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, errorMessage } from './api';

const answer = (status: number, body: unknown, json = true) =>
  vi.fn(async () =>
    json
      ? new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })
      : new Response(String(body), { status, headers: { 'content-type': 'text/html' } }),
  );

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return errorMessage(err);
  }
  throw new Error('expected a failure');
};

describe('api errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows Worklyn's own reason for a failed merge, not 'can't reach the server'", async () => {
    vi.stubGlobal(
      'fetch',
      answer(502, {
        error: 'ship_failed',
        message: 'main changed since this goal started; conflicts in: src/app.ts',
      }),
    );
    expect(await failure(api('POST', '/api/goals/g1/ship', {}))).toBe(
      'main changed since this goal started; conflicts in: src/app.ts',
    );
  });

  it("says the server can't be reached when a proxy answers instead of Worklyn", async () => {
    vi.stubGlobal('fetch', answer(502, '<html>Bad gateway</html>', false));
    expect(await failure(api('GET', '/api/me'))).toMatch(/^Can't reach the Worklyn server/);
  });

  it("says the server can't be reached when nothing answers", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    expect(await failure(api('GET', '/api/me'))).toMatch(/^Can't reach the Worklyn server/);
  });
});
