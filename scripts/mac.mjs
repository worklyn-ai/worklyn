// Signs release/desktop/mac/Worklyn.app and makes its .dmg (D255), on a Mac:
//
//   node scripts/mac.mjs
//
// MAC_IDENTITY is the "Developer ID Application: …" certificate in the keychain. Without it the
// app is only signed for the computer it is made on: fine to try it, not to give to people.
// With APPLE_KEY (the path of an App Store Connect .p8), APPLE_KEY_ID and APPLE_ISSUER, Apple
// checks it too, so macOS opens it without a warning.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const to = join(root, 'release', 'desktop', 'mac');
const app = join(to, 'Worklyn.app');
const made = join(app, 'Contents', 'Resources', 'app', 'package.json');
if (!existsSync(made)) throw new Error('Run `node scripts/desktop.mjs <Electron folder>` first');
const { version } = JSON.parse(readFileSync(made, 'utf8'));
const arch = process.env.MAC_ARCH ?? process.arch;
const {
  MAC_IDENTITY: identity,
  APPLE_KEY: key,
  APPLE_KEY_ID: keyId,
  APPLE_ISSUER: issuer,
} = process.env;
const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' });

/* ---------------------------------- signing ---------------------------------- */

const rights = join(root, 'apps', 'desktop', 'mac', 'entitlements.plist');
const sign = (path, withRights = false) =>
  run(
    'codesign',
    '--force',
    '--sign',
    identity || '-',
    // Apple only checks apps with its hardened runtime; that one refuses parts without a team.
    ...(identity ? ['--timestamp', '--options', 'runtime'] : []),
    ...(withRights ? ['--entitlements', rights] : []),
    path,
  );

/** Programs and libraries for a Mac start with one of these. */
const isProgram = (file) => {
  const four = Buffer.alloc(4);
  const at = openSync(file, 'r');
  readSync(at, four, 0, 4, 0);
  closeSync(at);
  return ['cffaedfe', 'cafebabe'].includes(four.toString('hex'));
};
const programs = [];
const bundles = [];
/** What is inside comes first: a signature covers everything below it. */
function walk(folder) {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const about = lstatSync(path);
    if (about.isDirectory()) {
      walk(path);
      if (/\.(app|framework)$/.test(name)) bundles.push(path);
    } else if (about.isFile() && isProgram(path)) programs.push(path);
  }
}
walk(join(app, 'Contents'));
/** The one a bundle is for is signed with that bundle, after everything else in it. */
const ofBundle = /\.app\/Contents\/MacOS\/[^/]+$|\/([^/]+)\.framework\/Versions\/[^/]+\/\1$/;
for (const file of programs) if (!ofBundle.test(file)) sign(file);
for (const bundle of bundles) sign(bundle, bundle.endsWith('.app'));
sign(app, true);
run('codesign', '--verify', '--deep', '--strict', app);

/* ------------------------------ Apple's check ------------------------------ */

const checked = Boolean(identity && key && keyId && issuer);
function check(file) {
  const said = JSON.parse(
    execFileSync(
      'xcrun',
      [
        ...['notarytool', 'submit', file, '--wait', '--timeout', '40m', '--output-format', 'json'],
        ...['--key', key, '--key-id', keyId, '--issuer', issuer],
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  );
  console.log(`Apple: ${said.status} (${said.id})`);
  if (said.status === 'Accepted') return;
  run('xcrun', 'notarytool', 'log', said.id, '--key', key, '--key-id', keyId, '--issuer', issuer);
  throw new Error('Apple did not accept it');
}

const work = mkdtempSync(join(tmpdir(), 'worklyn-mac-'));
if (checked) {
  const zip = join(work, 'Worklyn.zip');
  run('ditto', '-c', '-k', '--keepParent', app, zip);
  check(zip);
  // Apple's yes goes with the app, so it also opens without internet.
  run('xcrun', 'stapler', 'staple', app);
}

/* ---------------------------------- the .dmg ---------------------------------- */

const folder = join(work, 'dmg');
cpSync(app, join(folder, 'Worklyn.app'), { recursive: true, verbatimSymlinks: true });
symlinkSync('/Applications', join(folder, 'Applications'));
const name = `Worklyn-${version}-mac-${arch}.dmg`;
const dmg = join(to, name);
rmSync(dmg, { force: true });
const make = ['create', '-ov', '-volname', 'Worklyn', '-srcfolder', folder, '-fs', 'HFS+'];
for (let left = 4; ; left--) {
  try {
    run('hdiutil', ...make, '-format', 'UDZO', dmg);
    break;
  } catch (err) {
    // macOS still looks through the new files now and then, and says "Resource busy".
    if (!left) throw err;
    execFileSync('sleep', ['10']);
  }
}
if (identity) run('codesign', '--sign', identity, '--timestamp', dmg);
if (checked) {
  check(dmg);
  run('xcrun', 'stapler', 'staple', dmg);
  run('spctl', '--assess', '--type', 'execute', '--verbose=2', app);
}
rmSync(work, { recursive: true, force: true });

const sum = createHash('sha256').update(readFileSync(dmg)).digest('hex');
writeFileSync(`${dmg}.sha256`, `${sum}  ${name}\n`);
console.log(`Ready: ${dmg}${checked ? '' : ' (only for this computer: not checked by Apple)'}`);
