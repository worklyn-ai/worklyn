import { describe, expect, it } from 'vitest';
import { linkLook, linksIn, linksSchema, readLink } from './links.js';

describe('links with a request (D267)', () => {
  it('reads an address as people type it, and nothing that could do harm', () => {
    expect(readLink(' example.com/page ')).toBe('https://example.com/page');
    expect(readLink('http://example.com')).toBe('http://example.com/');
    for (const bad of [
      '',
      'hello',
      'two words.com',
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///c:/x',
      'https://me:secret@example.com/',
    ]) {
      expect(readLink(bad), bad).toBeNull();
    }
    expect(linksSchema.safeParse(['javascript:alert(1)']).success).toBe(false);
  });

  it('finds them in what someone wrote, once each', () => {
    expect(
      linksIn('See https://example.com/a. Also (https://example.com/b), https://example.com/a!'),
    ).toEqual(['https://example.com/a', 'https://example.com/b']);
    expect(linksIn('No links here, only example.com')).toEqual([]);
  });

  it('names them from the address alone', () => {
    const cases: [string, string | null, string][] = [
      ['https://shop.atlassian.net/browse/SHOP-12', 'atlassian', 'Jira SHOP-12'],
      ['https://shop.atlassian.net/jira/boards/1?selectedIssue=SHOP-7', 'atlassian', 'Jira SHOP-7'],
      [
        'https://shop.atlassian.net/wiki/spaces/A/pages/12/How+returns+work',
        'atlassian',
        'How returns work',
      ],
      ['https://linear.app/shop/issue/WEB-9/faster-search', 'linear', 'WEB-9 faster search'],
      [
        'https://www.notion.so/shop/Return-rules-0123456789abcdef0123456789abcdef',
        'notion',
        'Return rules',
      ],
      ['https://www.figma.com/design/AbC123/Order-page?node-id=1-2', 'figma', 'Order page'],
      ['https://github.com/example/shop/issues/4', 'github', 'shop #4'],
      ['https://gitlab.com/example/team/shop/-/merge_requests/8', 'gitlab', 'shop merge request 8'],
      ['https://example.com/help/return-an-order.html', null, 'return an order'],
      ['https://example.com/x/12345', null, 'example.com'],
      // Not the real one: no logo, and its own address.
      ['https://notion.so.example.com/Return-rules', null, 'Return rules'],
    ];
    for (const [link, service, name] of cases) {
      expect(linkLook(link), link).toMatchObject({ service, name });
    }
    expect(linkLook('https://notion.so.example.com/x').host).toBe('notion.so.example.com');
  });
});
