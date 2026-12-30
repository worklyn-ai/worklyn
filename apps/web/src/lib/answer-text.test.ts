import { describe, expect, it } from 'vitest';
import { blockBeingWritten, draftBeingDrawn, hasLostDraft, readable } from './answer-text';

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

  it('names what is being drawn, and how far it is', () => {
    expect(draftBeingDrawn('Hello')).toBeNull();
    expect(draftBeingDrawn('Hi\n```worklyn-draft {"title":"Or')).toMatchObject({
      title: '',
      length: 0,
    });
    expect(draftBeingDrawn(`Hi\n${DRAFT}`)).toEqual({
      kit: false,
      title: 'Orders',
      device: 'web',
      length: 6,
    });
    expect(draftBeingDrawn(`Hi\n${DRAFT}${END}\nDone`)).toBeNull();
    expect(draftBeingDrawn('```worklyn-kit {"title":"Shop"}\n')).toMatchObject({ kit: true });
  });

  it('says what is being written', () => {
    expect(blockBeingWritten('Hello')).toBeNull();
    expect(blockBeingWritten(`Hi\n${DRAFT}`)).toBe('draft');
    expect(blockBeingWritten(`Hi\n${DRAFT}${END}\nDone`)).toBeNull();
  });
});
