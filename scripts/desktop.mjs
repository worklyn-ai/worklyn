// Puts the Windows app together in release/desktop/Worklyn (D232):
//
//   pnpm build && node scripts/desktop.mjs <folder with the unpacked Electron for Windows>
//
// Electron, the app's own files, and the server bundled into one file with the built screens.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = join(import.meta.dirname, '..');
const electron = process.argv[2] ?? process.env.ELECTRON_DIST;
if (!electron || !existsSync(join(electron, 'electron.exe')))
  throw new Error('Give the folder with the unpacked Electron (electron.exe is in it)');
const web = join(root, 'apps/web/dist');
if (!existsSync(join(web, 'desktop.html'))) throw new Error('Run `pnpm build` first');

const out = join(root, 'release', 'desktop', 'Worklyn');
const app = join(out, 'resources', 'app');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(root, 'release', 'desktop'), { recursive: true });
cpSync(electron, out, { recursive: true });
renameSync(join(out, 'electron.exe'), join(out, 'Worklyn.exe'));
rmSync(join(out, 'resources', 'default_app.asar'), { force: true });

const from = join(root, 'apps', 'desktop');
const pkg = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
mkdirSync(app, { recursive: true });
cpSync(join(from, 'assets'), join(app, 'assets'), { recursive: true });
cpSync(join(from, 'src'), join(app, 'src'), {
  recursive: true,
  filter: (file) => !file.endsWith('.test.js'),
});
writeFileSync(
  join(app, 'package.json'),
  `${JSON.stringify({ name: 'worklyn', productName: 'Worklyn', version: pkg.version, type: 'module', main: pkg.main }, null, 2)}\n`,
);

// The terminal (D233): Microsoft's node-pty runs the shells, xterm.js draws them.
const parts = process.env.TERMINAL_PARTS ?? join(from, 'node_modules');
const partOf = (name) => {
  const at = join(parts, name);
  if (!existsSync(join(at, 'package.json')))
    throw new Error(`${name} is missing: run \`pnpm install\``);
  return at;
};
const pty = partOf('node-pty');
const ptyOut = join(app, 'node_modules', 'node-pty');
for (const f of ['package.json', 'LICENSE']) cpSync(join(pty, f), join(ptyOut, f));
cpSync(join(pty, 'lib'), join(ptyOut, 'lib'), {
  recursive: true,
  filter: (file) => !/\.(map|test\.js)$/.test(file),
});
// Windows 10 and later: no winpty, and no files that are only for finding its bugs.
cpSync(join(pty, 'prebuilds', 'win32-x64'), join(ptyOut, 'prebuilds', 'win32-x64'), {
  recursive: true,
  filter: (file) => !/(\.pdb|winpty[^\\/]*|[\\/]pty\.node)$/.test(file),
});
const drawn = join(app, 'src', 'terminal', 'vendor');
mkdirSync(drawn, { recursive: true });
const xterm = partOf('@xterm/xterm');
cpSync(join(xterm, 'lib', 'xterm.mjs'), join(drawn, 'xterm.mjs'));
cpSync(join(xterm, 'css', 'xterm.css'), join(drawn, 'xterm.css'));
cpSync(join(xterm, 'LICENSE'), join(drawn, 'LICENSE'));
cpSync(join(partOf('@xterm/addon-fit'), 'lib', 'addon-fit.mjs'), join(drawn, 'addon-fit.mjs'));

await build({
  entryPoints: [join(root, 'packages/cli/src/index.ts')],
  outfile: join(app, 'server', 'worklyn.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // An optional faster PostgreSQL driver, not used.
  external: ['pg-native'],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  legalComments: 'linked',
  logLevel: 'warning',
});
writeFileSync(join(app, 'server', 'package.json'), '{ "type": "module" }\n');
cpSync(web, join(app, 'server', 'web'), { recursive: true });
// Teammates install their worker from this server (D65).
const worker = join(root, 'release', 'worklyn', 'dist', 'worklyn-worker.tgz');
if (existsSync(worker)) cpSync(worker, join(app, 'server', 'worklyn-worker.tgz'));
for (const f of ['LICENSE', 'NOTICE']) cpSync(join(root, f), join(app, f));
console.log(`Ready: ${join(out, 'Worklyn.exe')}`);
