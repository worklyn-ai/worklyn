import { describe, expect, it } from 'vitest';
import { checkPerson, type PcCheckOptions } from './pc-check.js';

/** A computer where each program answers as given; the ones it ran are kept. */
function pc(
  platform: NodeJS.Platform,
  answers: Record<string, { code: number | null; out?: string }>,
  more: Partial<PcCheckOptions> = {},
) {
  const ran: string[] = [];
  const options: PcCheckOptions = {
    platform,
    terminal: true,
    user: { name: 'sam', uid: 1000 },
    exists: () => false,
    onAsk: () => undefined,
    run: (cmd, args, { ask }) => {
      ran.push([cmd, ...(cmd === 'powershell.exe' ? [] : args), ask ? '(asks)' : ''].join(' '));
      const a = answers[cmd] ?? { code: null };
      return Promise.resolve({ code: a.code, out: a.out ?? '' });
    },
    ...more,
  };
  return { ran, said: checkPerson(options) };
}

describe('the computer asks who is there (D251)', () => {
  it('believes Windows only when it answers clearly', async () => {
    const says = (out: string, code: number | null = 0) =>
      pc('win32', { 'powershell.exe': { code, out } }).said;
    expect(await says('worklyn-check:yes\r\n')).toBe('yes');
    expect(await says('worklyn-check:no\r\n')).toBe('no');
    expect(await says('worklyn-check:none\r\n')).toBe('none');
    // Blocked, broken or missing is never a yes.
    expect(await says('')).toBe('unable');
    expect(await says('worklyn-check:unable')).toBe('unable');
    expect(await says('', null)).toBe('unable');
  });

  it('asks for the person’s own password in a terminal, on Linux and Mac', async () => {
    const linux = pc('linux', {
      passwd: { code: 0, out: 'sam P 2026-01-01 0 99999 7 -1' },
      su: { code: 0 },
    });
    expect(await linux.said).toBe('yes');
    expect(linux.ran.at(-1)).toBe('su sam -c true (asks)');
    expect(await pc('linux', { su: { code: 1 } }).said).toBe('no');
    expect(await pc('linux', {}).said).toBe('unable');
    const mac = pc('darwin', { su: { code: 0 } });
    expect(await mac.said).toBe('yes');
    expect(mac.ran).toEqual(['su sam -c true (asks)']);
  });

  it('has nothing to ask for without a password, as root, or in a container', async () => {
    expect(await pc('linux', { passwd: { code: 0, out: 'sam L 2026-01-01' } }).said).toBe('none');
    expect(await pc('linux', { passwd: { code: 0, out: 'sam NP 2026-01-01' } }).said).toBe('none');
    expect(await pc('linux', {}, { user: { name: 'root', uid: 0 } }).said).toBe('none');
    expect(await pc('linux', {}, { exists: (f) => f === '/.dockerenv' }).said).toBe('none');
    // Only Linux has containers of its own: such a file says nothing on a Mac.
    expect(await pc('darwin', { su: { code: 1 } }, { exists: () => true }).said).toBe('no');
  });

  it('uses the system’s window from the Linux app', async () => {
    const app = (code: number | null) =>
      pc('linux', { pkexec: { code } }, { terminal: false }).said;
    expect(await app(0)).toBe('yes');
    expect(await app(126)).toBe('no');
    expect(await app(127)).toBe('unable');
    expect(await app(null)).toBe('unable');
  });
});
