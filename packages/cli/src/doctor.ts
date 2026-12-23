import { exec } from 'node:child_process';
import { access, constants, mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { engineNames } from '@worklyn/shared';
import { paint } from '@worklyn/shared/log';
import { findGitBash } from '@worklyn/worker/find-bash';

const execAsync = promisify(exec);

/** Built-in node:sqlite with StatementSync.columns() landed in 22.16 and 23.11. */
const MIN_MINOR_BY_MAJOR: Record<number, number> = { 22: 16, 23: 11 };
const MIN_NODE_LABEL = '22.16';

export interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  /** Required checks block Worklyn; optional ones only limit features. */
  required: boolean;
}

/** Extract the first x.y.z version from command output. */
export function parseVersion(output: string): string | null {
  return output.match(/(\d+)\.(\d+)\.(\d+)/)?.[0] ?? null;
}

export function checkNodeVersion(version = process.version): CheckResult {
  const [major = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number);
  const minMinor = MIN_MINOR_BY_MAJOR[major];
  const ok = major >= 24 || (minMinor !== undefined && minor >= minMinor);
  return {
    name: 'Node.js',
    ok,
    detail: ok ? version : `${version} (need >= ${MIN_NODE_LABEL})`,
    required: true,
  };
}

/** Commands probed by doctor. Fixed constants only: they are run through a shell. */
type ProbedCommand = 'git' | 'claude' | 'codex' | 'gemini' | 'opencode' | 'agy' | 'copilot';

async function commandVersion(command: ProbedCommand): Promise<string | null> {
  try {
    // A shell lets Windows resolve .cmd shims (e.g. claude.cmd). The command line is a
    // fixed constant, never user input, so there is nothing to escape.
    const { stdout } = await execAsync(`${command} --version`, { timeout: 15_000 });
    return parseVersion(stdout);
  } catch {
    return null;
  }
}

/** Git Bash runs check commands on Windows (D171); other systems already have a POSIX shell. */
export function checkGitBash(
  platform: NodeJS.Platform = process.platform,
  bash: string | null = findGitBash(),
): CheckResult | null {
  if (platform !== 'win32') return null;
  return {
    name: 'Git Bash',
    ok: bash !== null,
    detail: bash
      ? `found at ${bash}`
      : 'not found — install Git for Windows so checks can run bash commands',
    required: true,
  };
}

/** OpenCode works from version 2 (D195); version 1 is another package. */
export function checkOpencode(version: string): CheckResult {
  const ok = Number.parseInt(version, 10) >= 2;
  return {
    name: 'OpenCode',
    ok,
    detail: ok ? version : `${version} is too old: npm install -g @opencode/cli`,
    required: false,
  };
}

export async function runChecks(dataDir: string): Promise<CheckResult[]> {
  const [git, claude, codex, gemini, opencode, antigravity, copilot] = await Promise.all([
    commandVersion('git'),
    commandVersion('claude'),
    commandVersion('codex'),
    commandVersion('gemini'),
    commandVersion('opencode'),
    commandVersion('agy'),
    commandVersion('copilot'),
  ]);
  // Agents need one coding AI (D96): list the ones installed, warn only when there are none.
  const ais: CheckResult[] = (
    [
      ['Claude Code', claude],
      ['Codex', codex],
      ['Gemini CLI', gemini],
      ['Antigravity CLI', antigravity],
      ['GitHub Copilot CLI', copilot],
    ] as const
  ).flatMap(([name, version]) =>
    version ? [{ name, ok: true, detail: version, required: false }] : [],
  );
  if (opencode) ais.push(checkOpencode(opencode));

  let dataDirOk = true;
  try {
    await mkdir(dataDir, { recursive: true });
    await access(dataDir, constants.W_OK);
  } catch {
    dataDirOk = false;
  }

  return [
    checkNodeVersion(),
    { name: 'git', ok: git !== null, detail: git ?? 'not found on PATH', required: true },
    ...[checkGitBash()].filter((r): r is CheckResult => r !== null),
    ...(ais.length
      ? ais
      : [
          {
            name: 'Coding AI',
            ok: false,
            detail: `none found: install ${engineNames()} — agents cannot run on this machine`,
            required: false,
          },
        ]),
    {
      name: 'Data directory',
      ok: dataDirOk,
      detail: dataDirOk ? dataDir : `${dataDir} is not writable`,
      required: true,
    },
  ];
}

export function formatChecks(results: CheckResult[]): string {
  return results
    .map((r) => {
      const mark = r.ok
        ? paint('green', '✔')
        : r.required
          ? paint('red', '✖')
          : paint('yellow', '!');
      const detail = r.ok ? paint('gray', r.detail) : r.detail;
      return `  ${mark} ${r.name.padEnd(15)} ${detail}`;
    })
    .join('\n');
}
