import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { PublishRequest } from '@worklyn/shared';
import { git, prepareRepo, withRepoLock } from './git.js';

/* ---------- "My computer's git" (D80) ---------- */

const short = (id: string) => id.replace(/-/g, '').slice(0, 12);
const REQUEST_URL = /https?:\/\/\S+\/(?:pull|pulls|merge_requests|pull-requests)\/\d+/;

/** Runs a CLI without a shell; resolves with its output, or null when it fails or is missing. */
function run(cmd: string, args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout: 60_000,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GLAB_NO_PROMPT: '1', NO_COLOR: '1' },
      },
      (err, stdout, stderr) =>
        resolve(
          err
            ? REQUEST_URL.test(`${stdout}${stderr}`)
              ? `${stdout}${stderr}`
              : null
            : `${stdout}\n${stderr}`,
        ),
    );
  });
}

/**
 * Pushes a branch from the server's mirror to the project's real remote with this machine's
 * own git login (credential manager, SSH keys…), then opens the pull/merge request with the
 * GitHub CLI or GitLab CLI when they are installed and signed in. Arguments are passed
 * without a shell.
 */
export async function runPublish(
  req: PublishRequest,
  deps: { dataDir: string; repoUrlFor: (projectId: string) => string },
): Promise<{ ok: boolean; error: string | null; headSha: string | null; url: string | null }> {
  const repo = join(deps.dataDir, 'repos', short(req.projectId));
  try {
    const headSha = await withRepoLock(repo, async () => {
      await prepareRepo(repo, deps.repoUrlFor(req.projectId));
      const sha = (
        await git(repo, ['rev-parse', '--verify', `refs/remotes/origin/${req.branch}`])
      ).trim();
      // "--" keeps the remote URL from ever being read as a flag.
      await git(
        repo,
        ['push', '--quiet', '--', req.upstreamUrl, `${sha}:refs/heads/${req.branch}`],
        3 * 60_000,
      );
      return sha;
    });

    let url: string | null = null;
    const host = new URL(req.remote.origin).host;
    if (/gitlab/i.test(host)) {
      const out = await run(
        'glab',
        [
          'mr',
          'create',
          '--repo',
          `${req.remote.origin}/${req.remote.path}`,
          '--source-branch',
          req.branch,
          '--target-branch',
          req.base,
          '--title',
          req.title,
          '--description',
          req.body,
          '--yes',
        ],
        repo,
      );
      url = out ? (REQUEST_URL.exec(out)?.[0] ?? null) : null;
    } else {
      const out = await run(
        'gh',
        [
          'pr',
          'create',
          '--repo',
          `${host}/${req.remote.path}`,
          '--base',
          req.base,
          '--head',
          req.branch,
          '--title',
          req.title,
          '--body',
          req.body,
        ],
        repo,
      );
      url = out ? (REQUEST_URL.exec(out)?.[0] ?? null) : null;
    }
    return { ok: true, error: null, headSha, url };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: /could not read|authentication|permission denied|403|401/i.test(message)
        ? `git on this computer is not signed in to ${req.remote.origin} (${message.split('\n')[0]})`
        : message.split('\n')[0]!,
      headSha: null,
      url: null,
    };
  }
}
