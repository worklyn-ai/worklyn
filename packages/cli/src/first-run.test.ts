import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { canAnimate, FIRST_STEPS, firstSteps, playFirstSteps } from './first-run.js';

const sink = (tty: boolean) => {
  let text = '';
  return {
    stream: {
      isTTY: tty,
      write: (s: string) => ((text += s), true),
    } as unknown as NodeJS.WriteStream,
    text: () => stripVTControlCharacters(text),
  };
};

describe('the first start, step by step (D190)', () => {
  it('prints every step at once when it cannot animate', async () => {
    const out = sink(false);
    await playFirstSteps(out.stream);
    expect(out.text()).toContain('Your first five minutes');
    for (const [i, s] of FIRST_STEPS.entries())
      expect(out.text()).toContain(`${i + 1}. ${s.title}`);
  });

  it('animates only in a real terminal, never in CI or with animation off', () => {
    const tty = sink(true).stream;
    expect(canAnimate(tty, {})).toBe(true);
    expect(canAnimate(sink(false).stream, {})).toBe(false);
    expect(canAnimate(tty, { CI: 'true' })).toBe(false);
    expect(canAnimate(tty, { NO_COLOR: '1' })).toBe(false);
    expect(canAnimate(tty, { WORKLYN_NO_ANIMATION: '1' })).toBe(false);
  });

  it('says how to add an AI in our Docker image, and a computer when it runs no agents (D238)', () => {
    expect(firstSteps(false, true)).toBe(FIRST_STEPS);
    const agents = firstSteps(true, true).map((s) => `${s.title}: ${s.detail}`);
    expect(agents).toHaveLength(FIRST_STEPS.length);
    expect(agents[1]).toContain('add-ai claude');
    expect(agents[2]).not.toContain('any folder');
    const server = firstSteps(true, false).map((s) => s.title);
    expect(server).toContain('Add a computer');
    expect(server).not.toContain('Sign in a coding AI');
  });
});
