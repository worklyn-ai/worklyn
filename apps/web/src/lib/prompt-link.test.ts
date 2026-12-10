import { describe, expect, it } from 'vitest';
import { promptLink, readPromptLink } from './prompt-link';

describe('prompt links (D149)', () => {
  it('round-trips a draft', () => {
    const url = promptLink('http://h:5690', {
      projectId: 'p-1',
      role: 'frontend',
      title: 'Fix the footer',
      description: 'Make it sticky & dark\nline 2',
    });
    expect(url.startsWith('http://h:5690/tasks?new=p-1&role=frontend')).toBe(true);
    expect(readPromptLink(new URL(url).searchParams)).toEqual({
      projectId: 'p-1',
      role: 'frontend',
      title: 'Fix the footer',
      description: 'Make it sticky & dark\nline 2',
    });
  });

  it('ignores what does not belong', () => {
    expect(readPromptLink(new URLSearchParams('status=review'))).toBeNull();
    const d = readPromptLink(new URLSearchParams('new=1&role=manager&agent=<x>&title=Hi'));
    expect(d).toEqual({ title: 'Hi', description: '' });
  });
});
