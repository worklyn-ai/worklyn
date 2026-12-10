import { describe, expect, it } from 'vitest';
import { detectSignIns, parseCliStatus, signInsKey, type ToolRunner } from './sign-ins.js';

describe('sign-ins on this computer (D113)', () => {
  it('reads who gh and glab are signed in as, for each host', () => {
    const gh = [
      'github.com',
      '  ✓ Logged in to github.com account sokha (keyring)',
      '  - Active account: true',
      'ghe.example.com',
      '  ✓ Logged in to ghe.example.com account s.chan (GH_TOKEN)',
    ].join('\n');
    expect(parseCliStatus('github', gh)).toEqual([
      { tool: 'github', host: 'github.com', account: 'sokha', canPush: true },
      { tool: 'github', host: 'ghe.example.com', account: 's.chan', canPush: true },
    ]);
    // Older wording, and glab's.
    expect(parseCliStatus('github', '✓ Logged in to github.com as sokha (oauth_token)')).toEqual([
      { tool: 'github', host: 'github.com', account: 'sokha', canPush: true },
    ]);
    expect(
      parseCliStatus(
        'gitlab',
        'gitlab.com\n  ✓ Logged in to gitlab.com as sokha (/home/x/.config)',
      ),
    ).toEqual([{ tool: 'gitlab', host: 'gitlab.com', account: 'sokha', canPush: true }]);
    // Signed out: nothing.
    expect(parseCliStatus('github', 'You are not logged into any GitHub hosts.')).toEqual([]);
  });

  it('asks every tool, leaves out what is missing, and never reads secrets', async () => {
    const asked: string[] = [];
    const run: ToolRunner = async (command, args) => {
      asked.push(`${command} ${args.join(' ')}`);
      if (command === 'glab') return null; // not installed
      if (command === 'gh') return '✓ Logged in to github.com account sokha (keyring)';
      if (args.includes('user.name')) return 'Sokha Chan';
      if (args.includes('user.email')) return 'sokha@example.com';
      if (args.includes('credential.helper')) return 'manager';
      return null;
    };
    const found = await detectSignIns(undefined, run);
    expect(found).toEqual([
      { tool: 'git', host: null, account: 'Sokha Chan <sokha@example.com>', canPush: true },
      { tool: 'github', host: 'github.com', account: 'sokha', canPush: true },
    ]);
    // Only status and names are asked for: no token or credential is ever read.
    expect(asked.join('\n')).not.toMatch(/token|credential fill|get-credential/i);
    // The same sign-ins in another order are not a change.
    expect(signInsKey(found)).toBe(signInsKey([...found].reverse()));
  });

  it('keeps going when a tool hangs or fails', async () => {
    const run: ToolRunner = async (command) => {
      if (command === 'gh') throw new Error('boom');
      return null;
    };
    expect(await detectSignIns(undefined, run)).toEqual([]);
  });
});
