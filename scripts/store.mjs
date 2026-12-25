// Makes the package for the Microsoft Store from release/desktop/Worklyn (D237):
//
//   node scripts/store.mjs
//
// Needs makeappx.exe and makepri.exe from the Windows SDK: found by itself, or give their folder in
// WINDOWS_SDK_BIN. The package is not signed: Microsoft signs it when it is in the Store.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const from = join(root, 'release', 'desktop', 'Worklyn');
const made = join(from, 'resources', 'app', 'package.json');
if (!existsSync(made)) throw new Error('Run `node scripts/desktop.mjs <Electron folder>` first');
const { version } = JSON.parse(readFileSync(made, 'utf8'));

/** The Store wants a.b.c.0 with a above 0, so 0.4.4 is 1.4.4.0 there, and 1.0.0 will be 2.0.0.0. */
const [major, minor, patch] = version.split(/[.-]/).map(Number);
const storeVersion = `${major + 1}.${minor}.${patch}.0`;

function sdk() {
  const kits = join(process.env['ProgramFiles(x86)'] ?? '', 'Windows Kits', '10', 'bin');
  const versions = existsSync(kits) ? readdirSync(kits).filter((v) => /^10\./.test(v)) : [];
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const folder = [process.env.WINDOWS_SDK_BIN, ...versions.map((v) => join(kits, v, 'x64'))].find(
    (f) => f && existsSync(join(f, 'makeappx.exe')) && existsSync(join(f, 'makepri.exe')),
  );
  if (!folder) throw new Error('The Windows SDK is missing: set WINDOWS_SDK_BIN');
  return folder;
}
const tools = sdk();
const run = (tool, args) =>
  execFileSync(join(tools, tool), args, { stdio: ['ignore', 'ignore', 'inherit'] });

const recipe = join(root, 'apps', 'desktop', 'store');
const layout = join(root, 'release', 'desktop', 'store');
rmSync(layout, { recursive: true, force: true });
cpSync(from, layout, { recursive: true });
cpSync(join(recipe, 'assets'), join(layout, 'store'), { recursive: true });
const manifest = readFileSync(join(recipe, 'AppxManifest.xml'), 'utf8');
writeFileSync(join(layout, 'AppxManifest.xml'), manifest.replace('{version}', storeVersion));

// Which picture is for which size: Windows reads that from resources.pri.
const config = join(root, 'release', 'desktop', 'priconfig.xml');
run('makepri.exe', ['createconfig', '/cf', config, '/dq', 'en-US', '/o']);
run('makepri.exe', [
  'new',
  ...['/pr', layout, '/cf', config, '/mn', join(layout, 'AppxManifest.xml')],
  ...['/of', join(layout, 'resources.pri'), '/o'],
]);
rmSync(config);

const file = join(root, 'release', 'desktop', `Worklyn-Store-${version}.msix`);
run('makeappx.exe', ['pack', '/d', layout, '/p', file, '/o']);
console.log(`Ready: ${file} (${storeVersion} in the Store)`);
