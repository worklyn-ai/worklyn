// Makes the Linux packages from release/desktop/linux/Worklyn (D239), on Linux:
//
//   node scripts/linux.mjs [folder with appimagetool and runtime]
//
// Always a .deb (needs dpkg-deb); an AppImage too when that folder is given.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const to = join(root, 'release', 'desktop', 'linux');
const from = join(to, 'Worklyn');
const made = join(from, 'resources', 'app', 'package.json');
if (!existsSync(made)) throw new Error('Run `node scripts/desktop.mjs <Electron folder>` first');
const { version } = JSON.parse(readFileSync(made, 'utf8'));
const own = join(root, 'apps', 'desktop', 'linux');
const icon = join(root, 'apps', 'desktop', 'assets', 'worklyn.png');

// Outside the repository: on a shared folder, file rights may not be kept.
const work = mkdtempSync(join(tmpdir(), 'worklyn-linux-'));
const copy = (file, target) => {
  mkdirSync(join(target, '..'), { recursive: true });
  cpSync(file, target, { recursive: true });
};
/** The same rights everywhere: everyone reads, only the owner writes. */
const plainRights = (folder) => execFileSync('chmod', ['-R', 'u=rwX,go=rX', folder]);

const packages = [];

/* ------------------------------ Debian, Ubuntu, Mint ------------------------------ */
const deb = join(work, 'deb');
copy(from, join(deb, 'opt', 'Worklyn'));
copy(join(own, 'worklyn.desktop'), join(deb, 'usr/share/applications/worklyn.desktop'));
copy(icon, join(deb, 'usr/share/icons/hicolor/512x512/apps/worklyn.png'));
copy(join(root, 'LICENSE'), join(deb, 'usr/share/doc/worklyn-desktop/copyright'));
mkdirSync(join(deb, 'usr', 'bin'), { recursive: true });
symlinkSync('/opt/Worklyn/worklyn-desktop', join(deb, 'usr/bin/worklyn-desktop'));
mkdirSync(join(deb, 'DEBIAN'));
const size = execFileSync('du', ['-sk', join(deb, 'opt')], { encoding: 'utf8' }).split(/\s/)[0];
// No scripts run at installation: the system itself updates its menus for these files.
writeFileSync(
  join(deb, 'DEBIAN', 'control'),
  `Package: worklyn-desktop
Version: ${version.replace('-', '~')}
Architecture: amd64
Maintainer: Worklyn contributors <noreply@worklyn.team>
Installed-Size: ${size}
Depends: libgtk-3-0t64 | libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0t64 | libatspi2.0-0, libuuid1, libsecret-1-0, libgbm1, libasound2t64 | libasound2
Recommends: git
Section: devel
Priority: optional
Homepage: https://www.worklyn.team
Description: Supervised AI software teams
 Agents plan, build and test on your own computers; you approve every step.
 .
 Runs your own Worklyn on this computer, or opens your team's.
`,
);
plainRights(deb);
// Chromium's own sandbox helper: where the system allows no other way, it needs this right.
chmodSync(join(deb, 'opt', 'Worklyn', 'chrome-sandbox'), 0o4755);
const debName = `Worklyn-${version}-linux-x64.deb`;
execFileSync('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', deb, join(to, debName)], {
  stdio: 'inherit',
});
packages.push(debName);

/* ------------------------------- other systems ------------------------------- */
const tools = process.argv[2];
if (tools) {
  const dir = join(work, 'Worklyn.AppDir');
  copy(from, dir);
  copy(join(own, 'AppRun'), join(dir, 'AppRun'));
  copy(join(own, 'worklyn.desktop'), join(dir, 'worklyn.desktop'));
  copy(icon, join(dir, 'worklyn.png'));
  copy(icon, join(dir, '.DirIcon'));
  plainRights(dir);
  chmodSync(join(dir, 'AppRun'), 0o755);
  const name = `Worklyn-${version}-linux-x64.AppImage`;
  execFileSync(
    join(tools, 'appimagetool'),
    ['--no-appstream', '--runtime-file', join(tools, 'runtime'), dir, join(to, name)],
    {
      stdio: 'inherit',
      env: { ...process.env, ARCH: 'x86_64', APPIMAGE_EXTRACT_AND_RUN: '1' },
    },
  );
  chmodSync(join(to, name), 0o755);
  packages.push(name);
}
rmSync(work, { recursive: true, force: true });

for (const name of packages) {
  const sum = createHash('sha256')
    .update(readFileSync(join(to, name)))
    .digest('hex');
  writeFileSync(join(to, `${name}.sha256`), `${sum}  ${name}\n`);
  console.log(`Ready: ${join(to, name)}`);
}
