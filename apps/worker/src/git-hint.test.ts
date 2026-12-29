import { describe, expect, it } from 'vitest';
import { withSignInHint } from './git.js';

describe('git sign-in hints (D138)', () => {
  it('says how to sign in when a private HTTPS repository asks for a username', () => {
    const msg = withSignInHint(
      "git fetch failed: fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    );
    expect(msg).toContain("isn't signed in to github.com");
    expect(msg).toContain('gh auth login');
  });

  it('covers failed authentication and SSH keys', () => {
    expect(
      withSignInHint(
        "git fetch failed: fatal: Authentication failed for 'https://gitlab.example.com/g/a.git/'",
      ),
    ).toContain('gitlab.example.com');
    // The GitHub tool can't sign in to GitLab (D256).
    expect(
      withSignInHint(
        "git fetch failed: fatal: could not read Username for 'https://gitlab.com': terminal prompts disabled",
      ),
    ).not.toContain('gh auth');
    expect(
      withSignInHint('git fetch failed: git@github.com: Permission denied (publickey).'),
    ).toContain('SSH key');
  });

  it('leaves other errors as they are', () => {
    expect(withSignInHint('git merge failed: CONFLICT')).toBe('git merge failed: CONFLICT');
  });
});
