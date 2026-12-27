import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectLook } from '@worklyn/shared';
import { git } from './git.js';
import { lookText, readLook } from './project-look.js';

/*
 * The project map (D106): a short, factual briefing built from the repository itself
 * (tracked files only, so ignored files and secrets never appear): its folders, languages,
 * stack, how to install, run and test it, and its key files. Every agent starts with it
 * instead of spending its first turns exploring. No AI writes it, so it costs nothing and
 * is never out of date; it is cached per commit.
 */

const MAX_CHARS = 4_000;
const TOP_DIRS = 18;
const SUB_DIRS = 8;

const LANGUAGES: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  go: 'Go',
  rs: 'Rust',
  java: 'Java',
  kt: 'Kotlin',
  kts: 'Kotlin',
  swift: 'Swift',
  cs: 'C#',
  fs: 'F#',
  rb: 'Ruby',
  php: 'PHP',
  c: 'C',
  h: 'C',
  cpp: 'C++',
  cc: 'C++',
  hpp: 'C++',
  dart: 'Dart',
  ex: 'Elixir',
  exs: 'Elixir',
  scala: 'Scala',
  vue: 'Vue',
  svelte: 'Svelte',
  sql: 'SQL',
  sh: 'Shell',
  ps1: 'PowerShell',
  css: 'CSS',
  scss: 'CSS',
  html: 'HTML',
};

/** Dependencies worth naming, as they appear in package.json. */
const NODE_STACK: Record<string, string> = {
  react: 'React',
  next: 'Next.js',
  vue: 'Vue',
  nuxt: 'Nuxt',
  svelte: 'Svelte',
  '@sveltejs/kit': 'SvelteKit',
  '@angular/core': 'Angular',
  'solid-js': 'Solid',
  astro: 'Astro',
  vite: 'Vite',
  tailwindcss: 'Tailwind CSS',
  express: 'Express',
  fastify: 'Fastify',
  '@nestjs/core': 'NestJS',
  hono: 'Hono',
  koa: 'Koa',
  'react-native': 'React Native',
  expo: 'Expo',
  electron: 'Electron',
  prisma: 'Prisma',
  'drizzle-orm': 'Drizzle',
  kysely: 'Kysely',
  typeorm: 'TypeORM',
  mongoose: 'Mongoose',
  vitest: 'Vitest',
  jest: 'Jest',
  '@playwright/test': 'Playwright',
  cypress: 'Cypress',
  turbo: 'Turborepo',
  nx: 'Nx',
  zod: 'Zod',
};
const PY_STACK: Record<string, string> = {
  django: 'Django',
  flask: 'Flask',
  fastapi: 'FastAPI',
  pytest: 'pytest',
  sqlalchemy: 'SQLAlchemy',
  pydantic: 'Pydantic',
  numpy: 'NumPy',
  pandas: 'pandas',
  torch: 'PyTorch',
};

/** Root files worth pointing at. */
const KEY_FILES = [
  'CLAUDE.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yaml',
  '.env.example',
  'tsconfig.json',
  'turbo.json',
  'nx.json',
  'pnpm-workspace.yaml',
  'vite.config.ts',
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'pyproject.toml',
  'manage.py',
  'Cargo.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Makefile',
  'Gemfile',
  'composer.json',
];

interface Known {
  map: string;
  look: ProjectLook;
}
const NOTHING: Known = { map: '', look: { files: 0, apps: [] } };
const cache = new Map<string, Known>();

/** What the checkout at `dir` tells about itself; empty when it can't be read. */
async function know(dir: string): Promise<Known> {
  const tree = (await git(dir, ['rev-parse', 'HEAD^{tree}']).catch(() => '')).trim();
  if (tree && cache.has(tree)) return cache.get(tree)!;
  const out = await git(dir, ['ls-files', '-z'], 60_000).catch(() => '');
  const files = out.split('\0').filter(Boolean);
  if (!files.length) return NOTHING;
  const [map, look] = await Promise.all([
    describe(dir, files),
    readLook(dir, files).catch(() => ({ files: files.length, apps: [] })),
  ]);
  const known = { map: [map, lookText(look)].filter(Boolean).join('\n\n'), look };
  if (tree) {
    cache.set(tree, known);
    // Keep the last few commits only.
    if (cache.size > 24) cache.delete(cache.keys().next().value!);
  }
  return known;
}

/** The map for the checkout at `dir`; '' when it can't be read. */
export const buildProjectMap = async (dir: string): Promise<string> => (await know(dir)).map;

/** Its colours, fonts and screens (D248), for the project's page. */
export const projectLook = async (dir: string): Promise<ProjectLook> => (await know(dir)).look;

const read = (dir: string, file: string) => readFile(join(dir, file), 'utf8').catch(() => null);

async function describe(dir: string, files: string[]): Promise<string> {
  const has = new Set(files);
  const lines: string[] = [];
  const section = (title: string, body: string[]) => {
    if (body.length) lines.push('', `### ${title}`, ...body);
  };

  // Folders: each top folder, its biggest sub-folders, file counts.
  const top = new Map<string, { count: number; subs: Map<string, number> }>();
  const rootFiles: string[] = [];
  for (const f of files) {
    const parts = f.split('/');
    if (parts.length === 1) {
      rootFiles.push(f);
      continue;
    }
    const entry = top.get(parts[0]!) ?? { count: 0, subs: new Map<string, number>() };
    entry.count++;
    if (parts.length > 2) entry.subs.set(parts[1]!, (entry.subs.get(parts[1]!) ?? 0) + 1);
    top.set(parts[0]!, entry);
  }
  const folders = [...top]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, TOP_DIRS)
    .map(([name, { count, subs }]) => {
      const inside = [...subs]
        .sort((a, b) => b[1] - a[1])
        .slice(0, SUB_DIRS)
        .map(([s, n]) => `${s}/ (${n})`);
      const extra = subs.size > SUB_DIRS ? `, +${subs.size - SUB_DIRS} more` : '';
      return `- \`${name}/\` (${count} ${count === 1 ? 'file' : 'files'})${inside.length ? `: ${inside.join(', ')}${extra}` : ''}`;
    });
  if (top.size > TOP_DIRS) folders.push(`- …and ${top.size - TOP_DIRS} more folders`);
  section('Folders', folders);
  if (rootFiles.length) {
    lines.push(
      `Top-level files: ${rootFiles.slice(0, 20).join(', ')}${rootFiles.length > 20 ? ', …' : ''}`,
    );
  }

  // Languages by file count.
  const langs = new Map<string, number>();
  let coded = 0;
  for (const f of files) {
    const ext = f.includes('.') ? f.slice(f.lastIndexOf('.') + 1).toLowerCase() : '';
    const lang = LANGUAGES[ext];
    if (!lang) continue;
    langs.set(lang, (langs.get(lang) ?? 0) + 1);
    coded++;
  }
  const languages = [...langs]
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => ({ l, pct: Math.round((n / coded) * 100) }))
    .filter((x) => x.pct >= 1)
    .slice(0, 5)
    .map(({ l, pct }) => `${l} ${pct}%`);

  // Stack, from manifests.
  const stack = new Set<string>();
  const packageJsons = files.filter(
    (f) => /(^|\/)package\.json$/.test(f) && f.split('/').length <= 3,
  );
  let rootPkg: { scripts?: Record<string, string>; workspaces?: unknown } | null = null;
  for (const f of packageJsons.slice(0, 30)) {
    const text = await read(dir, f);
    if (!text) continue;
    try {
      const pkg = JSON.parse(text) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
        workspaces?: unknown;
      };
      if (f === 'package.json') rootPkg = pkg;
      for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
        const name = NODE_STACK[dep];
        if (name) stack.add(name);
      }
    } catch {
      // Not valid JSON: skip it.
    }
  }
  const pyManifest = [
    has.has('pyproject.toml') && (await read(dir, 'pyproject.toml')),
    has.has('requirements.txt') && (await read(dir, 'requirements.txt')),
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  for (const [dep, name] of Object.entries(PY_STACK)) {
    if (new RegExp(`(^|[^a-z0-9_-])${dep}([^a-z0-9_-]|$)`, 'm').test(pyManifest)) stack.add(name);
  }
  section(
    'Languages and stack',
    [
      languages.length ? `- Languages: ${languages.join(', ')}` : '',
      stack.size ? `- Stack: ${[...stack].join(', ')}` : '',
    ].filter(Boolean),
  );

  // How to install, run and test it.
  const commands: string[] = [];
  if (has.has('package.json')) {
    const pm = has.has('pnpm-lock.yaml')
      ? 'pnpm'
      : has.has('yarn.lock')
        ? 'yarn'
        : has.has('bun.lock') || has.has('bun.lockb')
          ? 'bun'
          : 'npm';
    commands.push(`- Install: \`${pm} install\``);
    const run = (s: string) =>
      pm === 'npm' && s !== 'test' && s !== 'start' ? `npm run ${s}` : `${pm} ${s}`;
    const scripts = Object.keys(rootPkg?.scripts ?? {});
    const wanted = ['dev', 'start', 'build', 'test', 'lint', 'typecheck', 'format', 'check', 'e2e'];
    const shown = [
      ...wanted.filter((s) => scripts.includes(s)),
      ...scripts.filter((s) => !wanted.includes(s)),
    ].slice(0, 12);
    if (shown.length) commands.push(`- Scripts: ${shown.map((s) => `\`${run(s)}\``).join(', ')}`);
    if (has.has('pnpm-workspace.yaml') || rootPkg?.workspaces) {
      commands.push(
        pm === 'pnpm'
          ? "- Monorepo: run one package's script with `pnpm --filter <package> <script>`"
          : `- Monorepo (workspaces): run one package's script with \`${pm} --workspace <package> run <script>\``,
      );
    }
  }
  if (has.has('pyproject.toml') || has.has('requirements.txt')) {
    const install = has.has('uv.lock')
      ? 'uv sync'
      : has.has('poetry.lock')
        ? 'poetry install'
        : has.has('requirements.txt')
          ? 'pip install -r requirements.txt'
          : 'pip install -e .';
    commands.push(`- Python install: \`${install}\``);
    if (stack.has('pytest') || files.some((f) => /(^|\/)tests?\//.test(f) && f.endsWith('.py'))) {
      commands.push('- Python tests: `pytest`');
    }
    if (has.has('manage.py'))
      commands.push('- Django: `python manage.py runserver`, `python manage.py test`');
  }
  if (has.has('Cargo.toml')) commands.push('- Rust: `cargo build`, `cargo test`');
  if (has.has('go.mod')) commands.push('- Go: `go build ./...`, `go test ./...`');
  if (has.has('gradlew')) commands.push('- Gradle: `./gradlew build`, `./gradlew test`');
  else if (has.has('pom.xml')) commands.push('- Maven: `mvn package`, `mvn test`');
  if (files.some((f) => /\.(sln|csproj)$/.test(f) && f.split('/').length <= 2)) {
    commands.push('- .NET: `dotnet build`, `dotnet test`');
  }
  if (has.has('composer.json')) commands.push('- PHP: `composer install`');
  if (has.has('Gemfile')) commands.push('- Ruby: `bundle install`');
  if (has.has('Makefile')) {
    const make = (await read(dir, 'Makefile')) ?? '';
    const targets = [...make.matchAll(/^([A-Za-z][\w-]*):(?!=)/gm)].map((m) => m[1]!);
    if (targets.length) {
      commands.push(
        `- Make targets: ${[...new Set(targets)]
          .slice(0, 10)
          .map((t) => `\`make ${t}\``)
          .join(', ')}`,
      );
    }
  }
  section('Install, run and test', commands);

  // Tests: where they live.
  const testFiles = files.filter(
    (f) => /\.(test|spec)\.[a-z]+$/i.test(f) || /(^|\/)(tests?|__tests__|spec)\//.test(f),
  );
  if (testFiles.length) {
    const where = new Map<string, number>();
    for (const f of testFiles) {
      const parts = f.split('/');
      const key = parts.length > 2 ? `${parts[0]}/${parts[1]}` : (parts[0] ?? '');
      where.set(key, (where.get(key) ?? 0) + 1);
    }
    const spots = [...where]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k, n]) => `${k} (${n})`);
    lines.push(
      `Tests: ${testFiles.length} ${testFiles.length === 1 ? 'file' : 'files'}, mostly in ${spots.join(', ')}`,
    );
  }

  // Key files and what the README says first.
  const keys = KEY_FILES.filter((f) => has.has(f));
  if (keys.length) lines.push(`Key files: ${keys.join(', ')}`);
  const readme = files.find((f) => /^readme(\.md|\.txt|\.rst)?$/i.test(f));
  if (readme) {
    const text = (await read(dir, readme)) ?? '';
    const intro = text
      .replace(/<[^>]+>/g, ' ')
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .find(
        (p) =>
          p && !p.startsWith('#') && !p.startsWith('![') && !p.startsWith('[!') && p.length > 30,
      );
    if (intro)
      lines.push(`README: ${intro.length > 300 ? `${intro.slice(0, 300).trimEnd()}…` : intro}`);
  }

  let body = lines.join('\n').trim();
  if (body.length > MAX_CHARS) body = `${body.slice(0, MAX_CHARS).trimEnd()}\n…`;
  return `## Project map\nWorklyn made this from the repository (${files.length} tracked files). Start from it instead of exploring the whole tree.\n\n${body}`;
}
