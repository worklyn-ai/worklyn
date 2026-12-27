import { describe, expect, it } from 'vitest';
import { resetText } from './reset-password.js';

const at = { origin: 'http://localhost:5690', running: true, dataDir: '/data', cli: 'worklyn' };

describe('worklyn reset-password (D250)', () => {
  it('gives the link, with its secret after the #', () => {
    const made = {
      kind: 'made' as const,
      name: 'Dara',
      email: 'dara@example.com',
      reset: { token: 'rst_abc', expiresAt: '' },
    };
    const said = resetText(made, at);
    expect(said.ok).toBe(true);
    expect(said.lines.join('\n')).toContain('http://localhost:5690/#reset=rst_abc');
    expect(said.lines.join('\n')).not.toContain('not running');
    expect(resetText(made, { ...at, running: false }).lines.join('\n')).toContain('start it first');
  });

  it('asks whose when that is not clear, and says when there is nothing here', () => {
    const who = resetText({ kind: 'who', owners: ['a@example.com', 'b@example.com'] }, at);
    expect(who.ok).toBe(false);
    expect(who.lines.join('\n')).toContain('a@example.com, b@example.com');
    expect(resetText({ kind: 'no_data' }, at).lines[0]).toContain('/data');
    expect(resetText({ kind: 'old_data' }, at).ok).toBe(false);
  });
});
