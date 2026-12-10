import { execFile } from 'node:child_process';

export interface PullRequestRequest {
  repoUrl: string;
  base: string;
  head: string;
  title: string;
  body: string;
}

/**
 * Where to find the pull request: an opened PR (`/pull/<n>`), a GitHub "compare" page to
 * finish creating it, or null when the host is not GitHub (the branch is pushed either way).
 */
export interface PullRequestResult {
  url: string | null;
  via: 'gh' | 'link' | 'none';
}

export type PullRequestOpener = (req: PullRequestRequest) => Promise<PullRequestResult>;

/** owner/repo for github.com remotes (https, ssh or scp-style); null for other hosts. */
export function githubSlug(repoUrl: string): string | null {
  const m =
    /^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(repoUrl) ??
    /^ssh:\/\/git@github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(repoUrl) ??
    /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(repoUrl);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function compareUrl(slug: string, base: string, head: string): string {
  const enc = (b: string) => b.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${slug}/compare/${enc(base)}...${enc(head)}?expand=1`;
}

const PR_URL = /https:\/\/github\.com\/[^\s]+\/pull\/\d+/;

function runGh(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(
      'gh',
      args,
      {
        timeout: 60_000,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
      },
      (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}\n${stderr}` }),
    );
  });
}

/**
 * Open a pull request with the GitHub CLI signed in on the server machine. Arguments are
 * passed without a shell. Falls back to GitHub's compare page when gh is missing, not signed
 * in, or the host is not GitHub.
 */
export const openPullRequestWithGh: PullRequestOpener = async (req) => {
  const slug = githubSlug(req.repoUrl);
  if (!slug) return { url: null, via: 'none' };
  const created = await runGh([
    'pr',
    'create',
    '--repo',
    slug,
    '--base',
    req.base,
    '--head',
    req.head,
    '--title',
    req.title,
    '--body',
    req.body,
  ]);
  // gh prints the URL on success, and also when a PR for this branch already exists.
  const url = PR_URL.exec(created.out)?.[0];
  if (url) return { url, via: 'gh' };
  return { url: compareUrl(slug, req.base, req.head), via: 'link' };
};

/** Pull request text: the goal, what each agent did, and where it came from. */
export function pullRequestBody(goal: {
  title: string;
  prompt: string;
  branch: string;
  tasks: { title: string; role: string; status: string }[];
}): string {
  const tasks = goal.tasks
    .filter((t) => t.status === 'merged')
    .map((t) => `- **${t.role}**: ${t.title}`)
    .join('\n');
  return [
    goal.prompt.trim(),
    tasks && `### Tasks\n${tasks}`,
    `---\nBuilt by Worklyn agents from goal branch \`${goal.branch}\`; every task was reviewed and merged in Worklyn.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
