import { describe, expect, it } from 'vitest';
import { firstName, whyThem } from './request-handler';

const person = { id: 'a', name: 'Ann Lee', avatarUrl: null };

describe('who handles a request (D253)', () => {
  it('says why someone is suggested', () => {
    expect(whyThem({ person, open: 0, before: null, last: null })).toBe('no open requests');
    expect(whyThem({ person, open: 1, before: null, last: 3 })).toBe(
      '1 open request, finished R-3 in this project',
    );
    expect(whyThem({ person, open: 2, before: 5, last: 5 })).toBe(
      'built R-5, which this follows, 2 open requests',
    );
  });

  it('has a word for someone who left', () => {
    expect(firstName('Ann Lee')).toBe('Ann');
    expect(firstName(undefined)).toBe('them');
  });
});
