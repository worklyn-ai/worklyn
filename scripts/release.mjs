// Builds the publishable `worklyn` npm package into release/worklyn and packs it.
//
//   pnpm build && node scripts/release.mjs
//
// The five internal workspace packages are bundled into one CLI file; third-party libraries
// stay regular dependencies; the built web UI ships in dist/web. No native modules.
import { execSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'release', 'worklyn');
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const workspaces = ['packages/cli', 'apps/server', 'apps/worker', 'packages/db', 'packages/shared'];
const cli = read('packages/cli/package.json');
const rootPkg = read('package.json');

// Union of third-party runtime dependencies (exact versions) across bundled workspaces.
const dependencies = {};
for (const ws of workspaces) {
  for (const [name, version] of Object.entries(read(`${ws}/package.json`).dependencies ?? {})) {
    if (name.startsWith('@worklyn/') || name === 'worklyn') continue;
    if (dependencies[name] && dependencies[name] !== version) {
      throw new Error(`Conflicting versions of ${name}: ${dependencies[name]} vs ${version}`);
    }
    dependencies[name] = version;
  }
}

const webDist = join(root, 'apps/web/dist');
if (!existsSync(join(webDist, 'index.html')))
  throw new Error('Run `pnpm build` first (apps/web/dist missing)');

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'dist'), { recursive: true });

await build({
  entryPoints: [join(root, 'packages/cli/src/index.ts')],
  outfile: join(out, 'dist', 'worklyn.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Keep third-party packages (and their subpaths) as runtime dependencies.
  external: Object.keys(dependencies).flatMap((name) => [name, `${name}/*`]),
  // Bundled code may still use require() for Node built-ins. (The entry file's shebang is
  // preserved by esbuild, so the banner must not add another.)
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  legalComments: 'none',
  logLevel: 'warning',
});

cpSync(webDist, join(out, 'dist', 'web'), { recursive: true });
cpSync(join(root, 'README.md'), join(out, 'README.md'));
// Apache-2.0 (D167): the license, its NOTICE, and the notices of the libraries the built web
// interface bundles (their license comments don't survive minifying, so they're listed here).
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
cpSync(join(root, 'NOTICE'), join(out, 'NOTICE'));
writeFileSync(join(out, 'THIRD_PARTY_NOTICES.md'), thirdPartyNotices());

/** Every production library of the web interface, with its license text. */
function thirdPartyNotices() {
  const listed = JSON.parse(
    execSync('pnpm licenses list --prod --json --filter @worklyn/web', {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const entries = Object.values(listed)
    .flat()
    .sort((a, b) => a.name.localeCompare(b.name));
  const licenseText = (dir) => {
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
    return file ? readFileSync(join(dir, file), 'utf8').trim() : null;
  };
  const parts = [
    '# Third-party notices',
    '',
    'The web interface in `dist/web` bundles these open-source libraries.',
    "Each is used under its own license, reproduced below as its authors provide it. Worklyn's own",
    'license is in `LICENSE`.',
  ];
  for (const e of entries) {
    // A library that ships no license file but declares MIT gets the standard MIT text.
    const text =
      (e.paths?.[0] ? licenseText(e.paths[0]) : null) ??
      (e.license === 'MIT' ? mitText(e.author) : null);
    parts.push(
      '',
      `## ${e.name} ${e.versions.join(', ')}`,
      '',
      `License: ${e.license}${e.homepage ? `  \nHomepage: ${e.homepage}` : ''}`,
      ...(text ? ['', '```text', text.replace(/```/g, "'''"), '```'] : []),
    );
  }
  return `${parts.join('\n')}\n`;
}

/** The standard MIT license, for libraries that declare MIT without shipping its text. */
function mitText(author) {
  return `MIT License

Copyright (c) ${author || 'the authors'}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
}

writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'worklyn',
      version: cli.version,
      description: cli.description,
      type: 'module',
      bin: { worklyn: './dist/worklyn.js' },
      files: ['dist', 'NOTICE', 'THIRD_PARTY_NOTICES.md'],
      engines: rootPkg.engines,
      // Apache-2.0 (D167).
      license: 'Apache-2.0',
      // Where it comes from: npm checks this against the build's provenance (D170).
      repository: { type: 'git', url: 'git+https://github.com/worklyn-ai/worklyn.git' },
      homepage: 'https://www.worklyn.team',
      bugs: { url: 'https://github.com/worklyn-ai/worklyn/issues' },
      keywords: [
        'ai',
        'ai-agents',
        'claude-code',
        'codex',
        'gemini',
        'self-hosted',
        'developer-tools',
      ],
      dependencies: Object.fromEntries(
        Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)),
      ),
    },
    null,
    2,
  )}\n`,
);

// Fixed command strings (no user input); a shell is needed to find npm on Windows.
// Pack once, ship that package inside the release as dist/worklyn-worker.tgz so a running
// server can hand it to teammates' machines (D65), then pack the final release.
const first = execSync('npm pack --silent', { cwd: out }).toString().trim();
cpSync(join(out, first), join(out, 'dist', 'worklyn-worker.tgz'));
rmSync(join(out, first));
const tgz = execSync('npm pack --silent', { cwd: out }).toString().trim();
console.log(`Packed ${join(out, tgz)}`);
