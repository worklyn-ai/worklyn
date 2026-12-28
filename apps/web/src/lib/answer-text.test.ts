import { describe, expect, it } from 'vitest';
import { blockBeingWritten, hasLostDraft, readable } from './answer-text';

const END = '\n```';
const DRAFT = '```worklyn-draft {"title":"Orders","device":"web"}\n<main>';

describe('an answer that is still being written', () => {
  it('leaves out a draft from its first letters to its end', () => {
    expect(readable('Here it is.\n\n```')).toBe('Here it is.');
    expect(readable('Here it is.\n\n```work')).toBe('Here it is.');
    expect(readable(`Here it is.\n\n${DRAFT}half`)).toBe('Here it is.');
    expect(readable(`Here it is.\n${DRAFT}half${END}\nAnything else?`)).toBe(
      'Here it is.\n\nAnything else?',
    );
  });

  it('keeps ordinary code, and what was learned about a project', () => {
    const code = 'Run\n```sh title="x"\nnpm test\n```\nthen stop.';
    expect(readable(code)).toBe(code);
    expect(readable('Found it.\n```worklyn-study\n## What it is\nA shop')).toBe(
      'Found it.\n## What it is\nA shop',
    );
  });

  it('knows a draft that was cut off from talk about one', () => {
    expect(hasLostDraft(`Hi\n${DRAFT}`)).toBe(true);
    expect(hasLostDraft('It starts with ```worklyn-draft')).toBe(false);
  });

  it('says what is being written', () => {
    expect(blockBeingWritten('Hello')).toBeNull();
    expect(blockBeingWritten(`Hi\n${DRAFT}`)).toBe('draft');
    expect(blockBeingWritten(`Hi\n${DRAFT}${END}\nDone`)).toBeNull();
  });
});
