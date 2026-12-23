import { describe, expect, it } from 'vitest';
import type { Approval, Notification } from '@worklyn/shared';
import { alertFor, alertItems, myWaiting, newItems } from './notify';

const a = (id: string, askedBy: string | null) =>
  ({ kind: 'review', id, title: id, projectName: 'P', askedBy }) as Approval;
const n = (
  id: string,
  tone: Notification['tone'],
  at = '2026-01-01',
  readAt: string | null = null,
) =>
  ({
    id,
    tone,
    title: `Failed: ${id}`,
    link: `/tasks/${id}`,
    createdAt: at,
    readAt,
  }) as Notification;

describe('approval alerts (D153)', () => {
  it('members hear about their own work, owners about everything', () => {
    const list = [a('1', 'me'), a('2', 'other'), a('3', null)];
    expect(myWaiting(list, 'me', false).map((x) => x.id)).toEqual(['1']);
    expect(myWaiting(list, 'me', true).map((x) => x.id)).toEqual(['1', '2', '3']);
  });
});

describe('alerts when away (D204)', () => {
  it('covers approvals and unread failures, not other Inbox items', () => {
    const items = alertItems(
      [a('1', 'me')],
      [
        n('x', 'danger'),
        n('seen', 'danger', '2026-01-01', '2026-01-02'),
        n('w', 'warning'),
        n('i', 'info'),
      ],
    );
    expect(items.map((i) => i.key)).toEqual(['review:1', 'failed:x']);
  });

  it('is not new when an old failure comes back into the loaded page', () => {
    const items = alertItems(
      [],
      [n('old', 'danger', '2026-01-01'), n('new', 'danger', '2026-01-05')],
    );
    expect(newItems(items, new Set(), '2026-01-03').map((i) => i.key)).toEqual(['failed:new']);
    expect(newItems(items, new Set(['failed:new']), '2026-01-03')).toEqual([]);
  });

  it('one names it and leads to it; many are counted in one alert', () => {
    expect(alertFor(alertItems([], [n('x', 'danger')]))).toEqual({
      title: 'Something failed',
      body: 'Failed: x',
      url: '/tasks/x',
    });
    const many = alertFor(
      alertItems(
        ['1', '2', '3', '4'].map((id) => a(id, 'me')),
        [n('x', 'danger')],
      ),
    );
    expect(many).toEqual({
      title: '5 things need you',
      body: '1\n2\n3\nand 2 more',
      url: '/approvals',
    });
  });
});
