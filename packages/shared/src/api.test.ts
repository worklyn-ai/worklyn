import { describe, expect, it } from 'vitest';
import {
  agentUpdateSchema,
  projectInputSchema,
  resolvePlugins,
  setupInputSchema,
} from './index.js';

describe('projectInputSchema', () => {
  const base = { name: 'Web', repoUrl: 'https://github.com/acme/web.git' };

  it('takes only a numeric Flow project ID (D86)', () => {
    expect(projectInputSchema.parse({ ...base, flowProjectId: ' 2967688 ' }).flowProjectId).toBe(
      '2967688',
    );
    expect(projectInputSchema.parse({ ...base, flowProjectId: '' }).flowProjectId).toBeNull();
    const link = projectInputSchema.safeParse({
      ...base,
      flowProjectId: 'https://flow.example/l/AbC123',
    });
    expect(link.success).toBe(false);
    expect(link.error?.issues[0]?.message).toContain('numeric Flow project ID');
  });

  it('applies defaults', () => {
    expect(projectInputSchema.parse(base)).toMatchObject({
      defaultBranch: 'main',
      pushPolicy: 'ask',
      description: '',
      flowProjectId: null,
    });
  });

  it.each([
    'https://github.com/a/b.git',
    'ssh://git@host/a/b.git',
    'git@github.com:a/b.git',
    'file:///repos/b',
    'C:\\repo',
    'D:/work/projects/shop_app',
    '/home/me/repo',
  ])('accepts repo URL %s', (repoUrl) => {
    expect(projectInputSchema.safeParse({ ...base, repoUrl }).success).toBe(true);
  });

  it.each(['github.com/a/b', 'https://bad url', 'repo'])('rejects repo URL %s', (repoUrl) => {
    expect(projectInputSchema.safeParse({ ...base, repoUrl }).success).toBe(false);
  });

  it.each(['main', 'release/1.2', 'feature-x'])('accepts branch %s', (defaultBranch) => {
    expect(projectInputSchema.safeParse({ ...base, defaultBranch }).success).toBe(true);
  });

  it.each([
    'a..b',
    '/main',
    'main/',
    'has space',
    '--upload-pack=x',
    'x/-y',
    '.hidden',
    'main.lock',
  ])('rejects branch %s', (defaultBranch) => {
    expect(projectInputSchema.safeParse({ ...base, defaultBranch }).success).toBe(false);
  });
});

describe('setupInputSchema', () => {
  it('lowercases email and requires a 10+ char password', () => {
    const ok = setupInputSchema.parse({
      organizationName: 'Acme',
      name: 'Owner',
      email: 'Owner@Example.COM',
      password: 'correct-horse',
    });
    expect(ok.email).toBe('owner@example.com');
    expect(
      setupInputSchema.safeParse({
        organizationName: 'A',
        name: 'B',
        email: 'a@b.co',
        password: 'short',
      }).success,
    ).toBe(false);
  });
});

describe('agentUpdateSchema', () => {
  it('dedupes tools and accepts permission patterns', () => {
    const parsed = agentUpdateSchema.parse({ allowedTools: ['Read', 'Read', 'Bash(npm test:*)'] });
    expect(parsed.allowedTools).toEqual(['Read', 'Bash(npm test:*)']);
  });

  it('rejects invalid tool names', () => {
    expect(agentUpdateSchema.safeParse({ allowedTools: ['rm -rf'] }).success).toBe(false);
  });
});

describe('resolvePlugins', () => {
  const installed = ['coach@coach-marketplace', 'docs@acme'];
  it('matches exact keys and bare names from any marketplace', () => {
    expect(resolvePlugins(['coach', 'docs@acme'], installed)).toEqual({
      resolved: ['coach@coach-marketplace', 'docs@acme'],
      missing: [],
    });
  });
  it('reports what is missing, including a name from another marketplace', () => {
    expect(resolvePlugins(['coach@other', 'lint'], installed)).toEqual({
      resolved: [],
      missing: ['coach@other', 'lint'],
    });
  });
});
