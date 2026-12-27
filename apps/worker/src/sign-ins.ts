import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SignIn } from '@worklyn/shared';

/**
 * Who this computer is already signed in as (D113), so work its owner starts can use their own
 * logins without pasting a token into Worklyn. Each tool is one small detector: add one to
 * support another tool. Only names leave this file, never a password, token or key; a tool
 * that is missing, slow or signed out is simply left out. Set WORKLYN_SIGN_INS=off to turn
 * it off.
 */

/** Run a tool and return what it printed (stdout and stderr), or null if it failed to start. */
export type ToolRunner = (command: string, args: string[]) => Promise<string | null>;

export interface SignInDetector {
  tool: string;
  detect: (run: ToolRunner) => Promise<SignIn[]>;
}

const TIMEOUT_MS = 4000;

const runTool: ToolRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      // From the home folder, so a project's own git config never answers for the person.
      { cwd: homedir(), timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 256 * 1024 },
      (err, stdout, stderr) => {
        const out = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
        // CLIs print their status even when they exit with an error (signed out).
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return resolve(null);
        if (err && err.killed) return resolve(null);
        resolve(out);
      },
    );
  });

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** "Logged in to github.com account sokha (keyring)" or "… as sokha", from gh and glab. */
export function parseCliStatus(tool: string, text: string): SignIn[] {
  const found = new Map<string, SignIn>();
  for (const m of text.matchAll(/Logged in to (\S+?)\s+(?:account|as)\s+([^\s(]+)/gi)) {
    const host = m[1]!.toLowerCase();
    const account = m[2]!.replace(/[.,;:]+$/, '');
    if (!found.has(host)) found.set(host, { tool, host, account, canPush: true });
  }
  return [...found.values()];
}

const git: SignInDetector = {
  tool: 'git',
  async detect(run) {
    const [name, email, helper] = await Promise.all([
      run('git', ['config', '--global', '--get', 'user.name']),
      run('git', ['config', '--global', '--get', 'user.email']),
      // Any level (system too): Git Credential Manager is often set up for the whole machine.
      run('git', ['config', '--get', 'credential.helper']),
    ]);
    if (name === null && email === null && helper === null) return [];
    const ssh = home('.ssh');
    const keys = await Promise.all(
      ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((k) => exists(join(ssh, k))),
    );
    const who = [name?.split('\n')[0], email ? `<${email.split('\n')[0]}>` : null]
      .filter(Boolean)
      .join(' ');
    return [
      {
        tool: 'git',
        host: null,
        // With no name set, say how it pushes.
        account: (
          who ||
          (helper?.trim() ? 'Credential manager' : keys.some(Boolean) ? 'SSH key' : 'No name set')
        ).slice(0, 200),
        canPush: !!helper?.trim() || keys.some(Boolean),
      },
    ];
  },
};

const home = (...parts: string[]) => join(homedir(), ...parts);

const github: SignInDetector = {
  tool: 'github',
  detect: async (run) => parseCliStatus('github', (await run('gh', ['auth', 'status'])) ?? ''),
};

const gitlab: SignInDetector = {
  tool: 'gitlab',
  detect: async (run) => parseCliStatus('gitlab', (await run('glab', ['auth', 'status'])) ?? ''),
};

export const DETECTORS: SignInDetector[] = [git, github, gitlab];

/** Everyone the computer is signed in as, from every detector, in parallel. */
export async function detectSignIns(
  detectors: SignInDetector[] = DETECTORS,
  run: ToolRunner = runTool,
): Promise<SignIn[]> {
  const results = await Promise.allSettled(detectors.map((d) => d.detect(run)));
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).slice(0, 30);
}

/**
 * The files that change when someone signs in or out with these tools (D241), so the tools
 * themselves are only asked again when there is something new.
 */
export function signInFiles(env: NodeJS.ProcessEnv = process.env): string[] {
  const config = env.XDG_CONFIG_HOME ?? home('.config');
  return [
    home('.gitconfig'),
    join(config, 'git', 'config'),
    home('.ssh'),
    join(
      env.GH_CONFIG_DIR ??
        (env.XDG_CONFIG_HOME || !env.APPDATA
          ? join(config, 'gh')
          : join(env.APPDATA, 'GitHub CLI')),
      'hosts.yml',
    ),
    ...[
      env.GLAB_CONFIG_DIR,
      join(config, 'glab-cli'),
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'glab-cli'),
    ].flatMap((dir) => (dir ? [join(dir, 'config.yml')] : [])),
  ];
}

/** A stable key, to send sign-ins only when they change. */
export const signInsKey = (list: SignIn[]) =>
  JSON.stringify(
    [...list].sort((a, b) =>
      `${a.tool}${a.host}${a.account}`.localeCompare(`${b.tool}${b.host}${b.account}`),
    ),
  );
