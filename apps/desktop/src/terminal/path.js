// The newest PATH for a new terminal (D241): the app's own is from when it was started, so what
// was installed since would not be found. Windows only: elsewhere the shell makes its own.
import { execFileSync } from 'node:child_process';
import { win32 } from 'node:path';

const KEYS = [
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
  'HKCU\\Environment',
];

const query = (key) => {
  try {
    return execFileSync(
      win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
      ['query', key, '/v', 'Path'],
      { timeout: 2_000, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    return '';
  }
};

/** The app's PATH, with the folders Windows has in its settings now added at the end. */
export function newestPath(env = process.env, platform = process.platform, read = query) {
  const name = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const now = env[name] ?? '';
  if (platform !== 'win32') return { [name]: now };
  const values = new Map(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]));
  const same = (dir) => dir.replace(/[\\/]+$/, '').toLowerCase();
  const has = new Set(now.split(';').map(same));
  const added = KEYS.flatMap((key) =>
    (/^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(read(key))?.[1] ?? '').trim().split(';'),
  )
    .map((dir) => dir.trim().replace(/%([^%]+)%/g, (all, k) => values.get(k.toLowerCase()) ?? all))
    .filter((dir) => win32.isAbsolute(dir) && !has.has(same(dir)) && has.add(same(dir)));
  return { [name]: [now, ...added].filter(Boolean).join(';') };
}
