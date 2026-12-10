import { describe, expect, it } from 'vitest';
import { compareUrl, githubSlug, pullRequestBody } from './services/pull-requests.js';

describe('pull requests', () => {
  it('finds owner/repo for GitHub remotes only', () => {
    expect(githubSlug('https://github.com/acme/shop_app.git')).toBe('acme/shop_app');
    expect(githubSlug('https://token@github.com/acme/shop')).toBe('acme/shop');
    expect(githubSlug('git@github.com:acme/shop.git')).toBe('acme/shop');
    expect(githubSlug('ssh://git@github.com/acme/shop.git')).toBe('acme/shop');
    expect(githubSlug('https://gitlab.com/acme/shop.git')).toBeNull();
    expect(githubSlug('file:///D:/repos/shop')).toBeNull();
  });

  it("links to GitHub's create-PR page as a fallback", () => {
    expect(compareUrl('acme/shop', 'develop', 'worklyn/goal-1234abcd')).toBe(
      'https://github.com/acme/shop/compare/develop...worklyn/goal-1234abcd?expand=1',
    );
  });

  it('describes the goal and the merged tasks', () => {
    const body = pullRequestBody({
      title: 'Add greeting',
      prompt: 'Say hello.',
      branch: 'worklyn/goal-1',
      tasks: [
        { title: 'API', role: 'backend', status: 'merged' },
        { title: 'Dropped', role: 'qa', status: 'cancelled' },
      ],
    });
    expect(body).toContain('Say hello.');
    expect(body).toContain('- **backend**: API');
    expect(body).not.toContain('Dropped');
    expect(body).toContain('worklyn/goal-1');
  });
});
