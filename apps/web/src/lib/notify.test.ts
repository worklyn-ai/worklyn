import { describe, expect, it } from 'vitest';
import type { Approval } from '@worklyn/shared';
import { myWaiting } from './notify';

const a = (id: string, askedBy: string | null) =>
  ({ kind: 'review', id, title: id, projectName: 'P', askedBy }) as Approval;

describe('approval alerts (D153)', () => {
  it('members hear about their own work, owners about everything', () => {
    const list = [a('1', 'me'), a('2', 'other'), a('3', null)];
    expect(myWaiting(list, 'me', false).map((x) => x.id)).toEqual(['1']);
    expect(myWaiting(list, 'me', true).map((x) => x.id)).toEqual(['1', '2', '3']);
  });
});
