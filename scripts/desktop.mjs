// Puts the desktop app together, for Windows in release/desktop/Worklyn (D232), for Linux in
// release/desktop/linux/Worklyn (D239):
//
//   pnpm build && node scripts/desktop.mjs <folder with the unpacked Electron>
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
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(import.meta.dirname, '..');
const electron = process.argv[2] ?? process.env.ELECTRON_DIST;
const linux = Boolean(electron) && existsSync(join(electron, 'chrome-sandbox'));
if (!electron || !existsSync(join(electron, linux ? 'electron' : 'electron.exe')))
  throw new Error('Give the folder with the unpacked Electron, for Windows or Linux');
const web = join(root, 'apps/web/dist');
if (!existsSync(join(web, 'desktop.html'))) throw new Error('Run `pnpm build` first');

const out = join(root, 'release', 'desktop', ...(linux ? ['linux'] : []), 'Worklyn');
/** Not `worklyn` on Linux: that is the command from npm. */
const program = linux ? 'worklyn-desktop' : 'Worklyn.exe';
const app = join(out, 'resources', 'app');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(root, 'release', 'desktop'), { recursive: true });
cpSync(electron, out, { recursive: true });
renameSync(join(out, linux ? 'electron' : 'electron.exe'), join(out, program));
rmSync(join(out, 'resources', 'default_app.asar'), { force: true });

const from = join(root, 'apps', 'desktop');
const pkg = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));

if (!linux) {
  // Windows shows these in the taskbar, Task Manager and the file's details, and signing needs them.
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import(
    pathToFileURL(createRequire(join(from, 'package.json')).resolve('resedit')).href
  );
  const exe = NtExecutable.from(readFileSync(join(out, 'Worklyn.exe')), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);
  const icon = Data.IconFile.from(readFileSync(join(from, 'assets', 'worklyn.ico')));
  for (const group of Resource.IconGroupEntry.fromEntries(res.entries))
    Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      group.id,
      group.lang,
      icon.icons.map((i) => i.data),
    );
  const [info] = Resource.VersionInfo.fromEntries(res.entries);
  const [major, minor, patch] = pkg.version.split(/[.-]/).map(Number);
  info.setFileVersion(major, minor, patch, 0);
  info.setProductVersion(major, minor, patch, 0);
  for (const lang of info.getAllLanguagesForStringValues())
    info.setStringValues(lang, {
      CompanyName: 'Worklyn',
      FileDescription: 'Worklyn',
      FileVersion: pkg.version,
      InternalName: 'Worklyn',
      LegalCopyright: 'Worklyn contributors. Apache License 2.0',
      OriginalFilename: 'Worklyn.exe',
      ProductName: 'Worklyn',
      ProductVersion: pkg.version,
    });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(join(out, 'Worklyn.exe'), Buffer.from(exe.generate()));
}

mkdirSync(app, { recursive: true });
cpSync(join(from, 'assets'), join(app, 'assets'), { recursive: true });
cpSync(join(from, 'src'), join(app, 'src'), {
  recursive: true,
  filter: (file) => !file.endsWith('.test.js'),
});
writeFileSync(
  join(app, 'package.json'),
  `${JSON.stringify({ name: 'worklyn', productName: 'Worklyn', version: pkg.version, type: 'module', main: pkg.main, ...(linux && { desktopName: 'worklyn.desktop' }) }, null, 2)}\n`,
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
if (linux) {
  // It has none ready-made for Linux: `node-gyp rebuild` in its folder makes this one.
  const built = process.env.PTY_NODE ?? join(pty, 'build', 'Release', 'pty.node');
  if (!existsSync(built)) throw new Error('Build node-pty first (see apps/desktop/README.md)');
  cpSync(built, join(ptyOut, 'prebuilds', 'linux-x64', 'pty.node'));
} else {
  // Windows 10 and later: no winpty, and no files that are only for finding its bugs.
  cpSync(join(pty, 'prebuilds', 'win32-x64'), join(ptyOut, 'prebuilds', 'win32-x64'), {
    recursive: true,
    filter: (file) => !/(\.pdb|winpty[^\\/]*|[\\/]pty\.node)$/.test(file),
  });
}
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
console.log(`Ready: ${join(out, program)}`);
