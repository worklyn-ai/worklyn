import { describe, expect, it } from 'vitest';
import {
  newRequestLink,
  openRequestWithToken,
  parseRemote,
  tokenPushConfig,
  verifyToken,
} from './services/git-hosts.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('git hosts (D80)', () => {
  it('finds the web host and path of any git remote', () => {
    expect(parseRemote('https://github.com/acme/shop.git')).toEqual({
      origin: 'https://github.com',
      path: 'acme/shop',
    });
    expect(parseRemote('https://user@gitlab.example.com/group/sub/app.git')).toEqual({
      origin: 'https://gitlab.example.com',
      path: 'group/sub/app',
    });
    expect(parseRemote('git@gitlab.com:group/app.git')).toEqual({
      origin: 'https://gitlab.com',
      path: 'group/app',
    });
    expect(parseRemote('ssh://git@git.example.com:2222/team/app.git')).toEqual({
      origin: 'https://git.example.com',
      path: 'team/app',
    });
    expect(parseRemote('file:///C:/work/app')).toBeNull();
    expect(parseRemote('C:\\work\\app')).toBeNull();
    expect(parseRemote('/home/me/app')).toBeNull();
  });

  it('checks tokens with each host', async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const h = new Headers(init?.headers);
      seen.push(url);
      if (url === 'https://ghe.example.com/api/v3/user' && h.get('authorization') === 'Bearer g')
        return json({ login: 'dara', id: 1 });
      if (url === 'https://gitea.example.com/api/v1/user' && h.get('authorization') === 'token t')
        return json({ login: 'dara', id: 3 });
      return json({}, 401);
    }) as typeof fetch;
    expect(await verifyToken('github', 'https://ghe.example.com', 'g', fetchFn)).toEqual({
      login: 'dara',
      id: '1',
    });
    expect(await verifyToken('gitea', 'https://gitea.example.com', 't', fetchFn)).toEqual({
      login: 'dara',
      id: '3',
    });
    await expect(verifyToken('gitlab', 'https://gitlab.com', 'x', fetchFn)).rejects.toThrow(
      'did not accept',
    );
  });

  it('opens a GitLab merge request, finds an existing one, or links to the form', async () => {
    const remote = { origin: 'https://gitlab.com', path: 'group/app' };
    const req = { remote, base: 'main', head: 'worklyn/task-1', title: 'T', body: 'B' };
    const api = 'https://gitlab.com/api/v4/projects/group%2Fapp/merge_requests';
    let exists = false;
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && url === api) {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        expect(body).toMatchObject({ source_branch: 'worklyn/task-1', target_branch: 'main' });
        return exists
          ? json({}, 409)
          : json({ web_url: `${remote.origin}/group/app/-/merge_requests/5` }, 201);
      }
      if (url.startsWith(`${api}?state=opened`))
        return json([{ web_url: 'https://gitlab.com/group/app/-/merge_requests/4' }]);
      return json({}, 500);
    }) as typeof fetch;
    expect((await openRequestWithToken('gitlab', 't', req, fetchFn)).url).toBe(
      'https://gitlab.com/group/app/-/merge_requests/5',
    );
    exists = true;
    expect((await openRequestWithToken('gitlab', 't', req, fetchFn)).url).toBe(
      'https://gitlab.com/group/app/-/merge_requests/4',
    );
    const failing = (async () => json({}, 500)) as unknown as typeof fetch;
    expect(await openRequestWithToken('gitlab', 't', req, failing)).toEqual({
      url: newRequestLink('gitlab', remote, 'main', 'worklyn/task-1'),
      via: 'link',
    });
  });

  it('opens Gitea / Forgejo pull requests', async () => {
    const remote = { origin: 'https://gitea.example.com', path: 'team/app' };
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST' && String(input).endsWith('/api/v1/repos/team/app/pulls'))
        return json({ html_url: 'https://gitea.example.com/team/app/pulls/2' }, 201);
      return json({}, 500);
    }) as typeof fetch;
    const pr = await openRequestWithToken(
      'gitea',
      't',
      { remote, base: 'main', head: 'x', title: 'T', body: 'B' },
      fetchFn,
    );
    expect(pr.url).toBe('https://gitea.example.com/team/app/pulls/2');
  });

  it('makes host-specific links and push credentials', () => {
    const gl = { origin: 'https://gitlab.com', path: 'g/app' };
    expect(newRequestLink(null, gl, 'main', 'feat/x')).toContain(
      '/g/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=feat%2Fx',
    );
    const bb = { origin: 'https://bitbucket.org', path: 'team/app' };
    expect(newRequestLink(null, bb, 'main', 'x')).toBe(
      'https://bitbucket.org/team/app/pull-requests/new?source=x&dest=main',
    );
    const gh = { origin: 'https://github.com', path: 'acme/app' };
    expect(newRequestLink('github', gh, 'main', 'worklyn/goal-1')).toBe(
      'https://github.com/acme/app/compare/main...worklyn/goal-1?expand=1',
    );
    const [[key, value]] = tokenPushConfig('gitlab', 'https://gitlab.com', 'dara', 'tok') as [
      [string, string],
    ];
    expect(key).toBe('http.https://gitlab.com/.extraheader');
    expect(value).toBe(`AUTHORIZATION: basic ${Buffer.from('oauth2:tok').toString('base64')}`);
  });
});
