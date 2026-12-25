// Makes the Windows installer from release/desktop/Worklyn (D234):
//
//   node scripts/installer.mjs
//
// Needs Inno Setup 6.7 or later 6.x: winget install JRSoftware.InnoSetup
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const from = join(root, 'release', 'desktop', 'Worklyn');
const made = join(from, 'resources', 'app', 'package.json');
if (!existsSync(made)) throw new Error('Run `node scripts/desktop.mjs <Electron folder>` first');
const { version } = JSON.parse(readFileSync(made, 'utf8'));

const compiler = [
  process.env.ISCC,
  ...[
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
    process.env['ProgramFiles(x86)'],
    process.env.ProgramFiles,
  ].map((folder) => folder && join(folder, 'Inno Setup 6', 'ISCC.exe')),
].find((file) => file && existsSync(file));
if (!compiler)
  throw new Error('Inno Setup 6 is missing: run `winget install JRSoftware.InnoSetup`');

const to = join(root, 'release', 'desktop');
const { status, error } = spawnSync(
  compiler,
  [
    '/Qp',
    `/DVersion=${version}`,
    `/DNumericVersion=${version.split('-')[0]}.0`,
    `/DFrom=${from}`,
    `/DTo=${to}`,
    join(root, 'apps', 'desktop', 'installer', 'worklyn.iss'),
  ],
  { stdio: 'inherit' },
);
if (error) throw error;
if (status !== 0) process.exit(status ?? 1);

const name = `Worklyn-Setup-${version}.exe`;
const sum = createHash('sha256')
  .update(readFileSync(join(to, name)))
  .digest('hex');
writeFileSync(join(to, `${name}.sha256`), `${sum}  ${name}\n`);
console.log(`Ready: ${join(to, name)}`);
