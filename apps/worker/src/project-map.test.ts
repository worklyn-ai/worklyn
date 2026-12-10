import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from './git.js';
import { buildProjectMap } from './project-map.js';

async function repo(files: Record<string, string>): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-map-'));
  await git(dir, ['init', '--quiet', '-b', 'main']);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  await git(dir, ['add', '-A']);
  await git(dir, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  return dir;
}

describe('project map (D106)', () => {
  it('describes folders, stack, commands, tests and the README from tracked files only', async () => {
    const dir = await repo({
      'package.json': JSON.stringify({
        scripts: { dev: 'vite', build: 'vite build', test: 'vitest run', lint: 'eslint .' },
        dependencies: { react: '19', fastify: '5' },
        devDependencies: { vitest: '4' },
      }),
      'pnpm-lock.yaml': 'lockfileVersion: 9\n',
      'pnpm-workspace.yaml': 'packages: ["apps/*"]\n',
      'apps/web/src/main.tsx': 'export {}\n',
      'apps/web/src/app.test.tsx': 'export {}\n',
      'apps/api/src/server.ts': 'export {}\n',
      'README.md':
        '# Demo\n\nA small demo app that tracks the team’s tasks and shows them on a board.\n',
      '.gitignore': '.env\n',
    });
    // An ignored secret never shows up.
    writeFileSync(join(dir, '.env'), 'API_KEY=secret\n');

    const map = await buildProjectMap(dir);
    expect(map).toMatch(/^## Project map/);
    expect(map).toContain('`apps/` (3 files): web/ (2), api/ (1)');
    expect(map).toContain('Stack: React, Fastify, Vitest');
    expect(map).toContain('Install: `pnpm install`');
    expect(map).toContain('`pnpm dev`, `pnpm build`, `pnpm test`, `pnpm lint`');
    expect(map).toContain('pnpm --filter <package> <script>');
    expect(map).toContain('Tests: 1 file, mostly in apps/web');
    expect(map).toContain('README: A small demo app');
    expect(map).not.toContain('API_KEY');
    expect(map).not.toContain('.env\n');
  });

  it('knows other ecosystems', async () => {
    const dir = await repo({
      'pyproject.toml': '[project]\ndependencies = ["fastapi", "pytest"]\n',
      'uv.lock': '',
      'app/main.py': 'print(1)\n',
      Makefile: 'build:\n\techo b\ntest:\n\techo t\n',
      'go.mod': 'module x\n',
    });
    const map = await buildProjectMap(dir);
    expect(map).toContain('Python install: `uv sync`');
    expect(map).toContain('Python tests: `pytest`');
    expect(map).toContain('Stack: FastAPI, pytest');
    expect(map).toContain('`make build`, `make test`');
    expect(map).toContain('Go: `go build ./...`');
  });

  it('is empty for something that is not a repository', async () => {
    expect(await buildProjectMap(mkdtempSync(join(tmpdir(), 'worklyn-none-')))).toBe('');
  });
});
