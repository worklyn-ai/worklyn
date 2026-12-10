import type { GitProvider } from '@worklyn/shared';
import type { PullRequestResult } from './pull-requests.js';

/* ---------- Git accounts on any host (D80) ---------- */

export type HostFetch = typeof fetch;
export type TokenProvider = Exclude<GitProvider, 'local'>;

export const GITHUB_WEB = 'https://github.com';

/** Where a repository lives on the web: its host and path ("group/sub/repo"). */
export interface Remote {
  origin: string;
  path: string;
}

/**
 * The web host and path of a git remote: https://host/a/b.git, ssh://git@host:22/a/b.git or
 * git@host:a/b.git. Null for local paths and file:// URLs.
 */
export function parseRemote(url: string): Remote | null {
  const clean = (p: string) =>
    p
      .replace(/^\/+/, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
  const https = /^(https?):\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/i.exec(url);
  if (https) return { origin: `${https[1]!.toLowerCase()}://${https[2]}`, path: clean(https[3]!) };
  const ssh = /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(url);
  if (ssh) return { origin: `https://${ssh[1]}`, path: clean(ssh[2]!) };
  const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+)$/.exec(url);
  if (scp && !/^[A-Za-z]$/.test(scp[1]!))
    return { origin: `https://${scp[1]}`, path: clean(scp[2]!) };
  return null;
}

export const sameHost = (a: string, b: string) =>
  a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();

const githubApi = (host: string) =>
  sameHost(host, GITHUB_WEB) ? 'https://api.github.com' : `${host}/api/v3`;

const githubHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'user-agent': 'worklyn',
});
const gitlabHeaders = (token: string) => ({ 'private-token': token, 'user-agent': 'worklyn' });
const giteaHeaders = (token: string) => ({
  authorization: `token ${token}`,
  'user-agent': 'worklyn',
});

/** Where to create a token on each host, with the right permissions. */
export function tokenPage(provider: TokenProvider, host: string): string {
  if (provider === 'github') return `${host}/settings/tokens/new?scopes=repo&description=Worklyn`;
  if (provider === 'gitlab')
    return `${host}/-/user_settings/personal_access_tokens?name=Worklyn&scopes=api,write_repository`;
  return `${host}/user/settings/applications`;
}

/** The account a token belongs to; throws with a readable reason when it doesn't work. */
export async function verifyToken(
  provider: TokenProvider,
  host: string,
  token: string,
  fetchFn: HostFetch = fetch,
): Promise<{ login: string; id: string }> {
  const [url, headers] =
    provider === 'github'
      ? [`${githubApi(host)}/user`, githubHeaders(token)]
      : provider === 'gitlab'
        ? [`${host}/api/v4/user`, gitlabHeaders(token)]
        : [`${host}/api/v1/user`, giteaHeaders(token)];
  let res: Response;
  try {
    res = await fetchFn(url, { headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error(`Could not reach ${host}`);
  }
  if (res.status === 401 || res.status === 403)
    throw new Error('The host did not accept this token');
  if (!res.ok) throw new Error(`${host} answered ${res.status}`);
  const user = (await res.json()) as { login?: string; username?: string; id?: number };
  const login = user.login ?? user.username;
  if (!login || user.id === undefined) throw new Error('Unexpected answer from the host');
  return { login, id: String(user.id) };
}

/**
 * Git config that authenticates one push to `host` with the token. Passed through the
 * environment for that command only, never in arguments or stored config.
 */
export function tokenPushConfig(
  provider: TokenProvider,
  host: string,
  login: string,
  token: string,
): [string, string][] {
  const user = provider === 'github' ? 'x-access-token' : provider === 'gitlab' ? 'oauth2' : login;
  const basic = Buffer.from(`${user}:${token}`).toString('base64');
  return [[`http.${host}/.extraheader`, `AUTHORIZATION: basic ${basic}`]];
}

/** A page to finish creating the pull/merge request by hand. */
export function newRequestLink(
  provider: GitProvider | null,
  remote: Remote,
  base: string,
  head: string,
): string {
  const enc = (b: string) => b.split('/').map(encodeURIComponent).join('/');
  const repo = `${remote.origin}/${remote.path}`;
  if (provider === 'gitlab' || /gitlab/i.test(remote.origin)) {
    return `${repo}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodeURIComponent(head)}&merge_request%5Btarget_branch%5D=${encodeURIComponent(base)}`;
  }
  if (/bitbucket\.org/i.test(remote.origin)) {
    return `${repo}/pull-requests/new?source=${encodeURIComponent(head)}&dest=${encodeURIComponent(base)}`;
  }
  // GitHub, Gitea and Forgejo use the same compare page.
  return `${repo}/compare/${enc(base)}...${enc(head)}${provider === 'gitea' ? '' : '?expand=1'}`;
}

interface RequestInput {
  remote: Remote;
  base: string;
  head: string;
  title: string;
  body: string;
}

/** Open a pull (or merge) request with the token; finds the open one if it already exists. */
export async function openRequestWithToken(
  provider: TokenProvider,
  token: string,
  req: RequestInput,
  fetchFn: HostFetch = fetch,
): Promise<PullRequestResult> {
  const { remote, base, head, title, body } = req;
  const json = { 'content-type': 'application/json' };
  try {
    if (provider === 'github') {
      const api = `${githubApi(remote.origin)}/repos/${remote.path}/pulls`;
      const res = await fetchFn(api, {
        method: 'POST',
        headers: { ...githubHeaders(token), ...json },
        body: JSON.stringify({ title, head, base, body }),
      });
      if (res.ok) {
        const pr = (await res.json()) as { html_url?: string };
        if (pr.html_url) return { url: pr.html_url, via: 'gh' };
      }
      if (res.status === 422) {
        const owner = remote.path.split('/')[0]!;
        const list = await fetchFn(
          `${api}?state=open&head=${encodeURIComponent(`${owner}:${head}`)}`,
          { headers: githubHeaders(token) },
        );
        const prs = list.ok ? ((await list.json()) as { html_url?: string }[]) : [];
        if (prs[0]?.html_url) return { url: prs[0].html_url, via: 'gh' };
      }
    } else if (provider === 'gitlab') {
      const api = `${remote.origin}/api/v4/projects/${encodeURIComponent(remote.path)}/merge_requests`;
      const res = await fetchFn(api, {
        method: 'POST',
        headers: { ...gitlabHeaders(token), ...json },
        body: JSON.stringify({
          source_branch: head,
          target_branch: base,
          title,
          description: body,
        }),
      });
      if (res.ok) {
        const mr = (await res.json()) as { web_url?: string };
        if (mr.web_url) return { url: mr.web_url, via: 'gh' };
      }
      if (res.status === 409) {
        const list = await fetchFn(
          `${api}?state=opened&source_branch=${encodeURIComponent(head)}`,
          { headers: gitlabHeaders(token) },
        );
        const mrs = list.ok ? ((await list.json()) as { web_url?: string }[]) : [];
        if (mrs[0]?.web_url) return { url: mrs[0].web_url, via: 'gh' };
      }
    } else {
      const api = `${remote.origin}/api/v1/repos/${remote.path}/pulls`;
      const res = await fetchFn(api, {
        method: 'POST',
        headers: { ...giteaHeaders(token), ...json },
        body: JSON.stringify({ title, head, base, body }),
      });
      if (res.ok) {
        const pr = (await res.json()) as { html_url?: string };
        if (pr.html_url) return { url: pr.html_url, via: 'gh' };
      }
      if (res.status === 409) {
        const list = await fetchFn(`${api}?state=open`, { headers: giteaHeaders(token) });
        const prs = list.ok
          ? ((await list.json()) as { html_url?: string; head?: { ref?: string } }[])
          : [];
        const open = prs.find((p) => p.head?.ref === head);
        if (open?.html_url) return { url: open.html_url, via: 'gh' };
      }
    }
  } catch {
    // Unreachable host: fall back to the link.
  }
  return { url: newRequestLink(provider, remote, base, head), via: 'link' };
}
