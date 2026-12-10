import { compareUrl, type PullRequestResult } from './pull-requests.js';

/** Personal GitHub access (D66): a token each person creates for their own account. */
export type GithubFetch = typeof fetch;

const API = 'https://api.github.com';
const headers = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'user-agent': 'worklyn',
});

/**
 * Git config that authenticates one push to github.com as the token's owner. Passed through
 * the environment for that command only, never in arguments or stored config.
 */
export function githubPushConfig(token: string): [string, string][] {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return [['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`]];
}

/** Open a pull request as the token's owner; finds the existing one if it is already open. */
export async function openPullRequestAs(
  token: string,
  req: { slug: string; base: string; head: string; title: string; body: string },
  fetchFn: GithubFetch = fetch,
): Promise<PullRequestResult> {
  const res = await fetchFn(`${API}/repos/${req.slug}/pulls`, {
    method: 'POST',
    headers: { ...headers(token), 'content-type': 'application/json' },
    body: JSON.stringify({ title: req.title, head: req.head, base: req.base, body: req.body }),
  });
  if (res.ok) {
    const pr = (await res.json()) as { html_url?: string };
    if (pr.html_url) return { url: pr.html_url, via: 'gh' };
  }
  if (res.status === 422) {
    // Already open for this branch: link to it.
    const owner = req.slug.split('/')[0]!;
    const list = await fetchFn(
      `${API}/repos/${req.slug}/pulls?state=open&head=${encodeURIComponent(`${owner}:${req.head}`)}`,
      { headers: headers(token) },
    );
    if (list.ok) {
      const prs = (await list.json()) as { html_url?: string }[];
      if (prs[0]?.html_url) return { url: prs[0].html_url, via: 'gh' };
    }
  }
  return { url: compareUrl(req.slug, req.base, req.head), via: 'link' };
}

/** GitHub's no-reply address for an account, so commits show up on the person's profile. */
export const githubNoReply = (login: string, id: string | number) =>
  `${id}+${login}@users.noreply.github.com`;
