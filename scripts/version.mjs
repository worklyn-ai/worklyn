// Sets Worklyn's version everywhere it is written (D170), or checks they all agree:
//
//   node scripts/version.mjs 0.2.0     set it
//   node scripts/version.mjs --check   fail if any differ (the release workflow runs this)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packages = [
  'packages/cli',
  'apps/desktop',
  'packages/db',
  'packages/shared',
  'apps/server',
  'apps/web',
  'apps/worker',
].map((p) => join(root, p, 'package.json'));
// Shown in the app, the CLI and the worker handshake.
const constantFile = join(root, 'packages/shared/src/index.ts');
const CONSTANT = /export const WORKLYN_VERSION = '([^']+)';/;

const current = () => ({
  ...Object.fromEntries(
    packages.map((p) => [p.slice(root.length + 1), JSON.parse(readFileSync(p, 'utf8')).version]),
  ),
  WORKLYN_VERSION: CONSTANT.exec(readFileSync(constantFile, 'utf8'))?.[1],
});

const arg = process.argv[2];
if (arg === '--check') {
  const versions = current();
  const distinct = new Set(Object.values(versions));
  if (distinct.size !== 1) {
    console.error('Versions differ:', versions);
    process.exit(1);
  }
  console.log(`Version ${[...distinct][0]} everywhere`);
} else if (arg && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(arg)) {
  for (const p of packages) {
    // Only the version line changes, so the files keep their formatting.
    const text = readFileSync(p, 'utf8');
    writeFileSync(p, text.replace(/"version": "[^"]+"/, `"version": "${arg}"`));
  }
  const text = readFileSync(constantFile, 'utf8');
  writeFileSync(constantFile, text.replace(CONSTANT, `export const WORKLYN_VERSION = '${arg}';`));
  console.log(`Version set to ${arg}. Tag it after merging: git tag v${arg}`);
} else {
  console.error('Usage: node scripts/version.mjs <version> | --check');
  process.exit(1);
}
