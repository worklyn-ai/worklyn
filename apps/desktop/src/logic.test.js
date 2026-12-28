import { describe, expect, it } from 'vitest';
import {
  aboutServer,
  afterPageCrash,
  afterCrash,
  boundsOn,
  goodNode,
  inStore,
  isOwn,
  isPlace,
  linkIn,
  outsideOf,
  parseAddress,
  quitQuestion,
  resetProblem,
} from './logic.js';

describe('the team address', () => {
  it('takes what people type', () => {
    expect(parseAddress(' 192.168.1.20:5690 ')?.origin).toBe('http://192.168.1.20:5690');
    expect(parseAddress('office-pc:5690')?.origin).toBe('http://office-pc:5690');
    expect(parseAddress('worklyn.example.com')?.origin).toBe('https://worklyn.example.com');
    expect(parseAddress('https://worklyn.example.com/tasks?x=1')).toEqual({
      origin: 'https://worklyn.example.com',
      path: null,
    });
  });

  it('keeps an invite link, and refuses the rest', () => {
    expect(parseAddress('http://office-pc:5690/invite/ab_C-1')?.path).toBe('/invite/ab_C-1');
    for (const bad of ['', 'two words', 'file:///C:/x', 'javascript://x', 'http://a:b@c.example'])
      expect(parseAddress(bad)).toBeNull();
  });
});

describe('links from outside', () => {
  const token = `wkr_${'a'.repeat(43)}`;
  it('takes a whole worker link, and nothing half', () => {
    expect(parseAddress(`http://office-pc:5690/worker#${token}`)).toEqual({
      origin: 'http://office-pc:5690',
      path: null,
      worker: token,
    });
    for (const bad of ['', '#', '#wkr_short', `#${token}!`, `?${token}`])
      expect(parseAddress(`http://office-pc:5690/worker${bad}`)).toBeNull();
  });

  it('reads what Windows starts the app with', () => {
    const link = (to) => `worklyn://open?link=${encodeURIComponent(to)}`;
    expect(linkIn(['Worklyn.exe', link('http://a:1/invite/ab-1')])).toEqual({
      origin: 'http://a:1',
      path: '/invite/ab-1',
    });
    expect(linkIn(['Worklyn.exe', link(`http://a:1/worker#${token}`)])?.worker).toBe(token);
    for (const bad of [[], ['--quit'], ['worklyn://open'], [link('file:///C:/x')]])
      expect(linkIn(bad)).toBeNull();
  });
});

describe('what may open where', () => {
  it('knows its own server exactly', () => {
    expect(isOwn('http://localhost:5690/tasks', 'http://localhost:5690')).toBe(true);
    expect(isOwn('http://localhost:5690.example.com/', 'http://localhost:5690')).toBe(false);
    expect(isOwn('http://localhost:5691/', 'http://localhost:5690')).toBe(false);
    expect(isOwn('about:blank', null)).toBe(false);
  });

  it('opens sites and editors, never files or commands', () => {
    expect(outsideOf('https://example.com')).toBe('web');
    expect(outsideOf('vscode://file/C:/a.ts')).toBe('program');
    for (const bad of ['file:///C:/Windows/x.exe', 'ms-settings:', 'search-ms:x', 'nothing'])
      expect(outsideOf(bad)).toBeNull();
  });

  it("opens Worklyn's Store page in the Store, only in the app from there (D240)", () => {
    const page = 'https://apps.microsoft.com/detail/9PNKF557VF72';
    expect(inStore(page, true)).toBe('ms-windows-store://pdp/?productid=9PNKF557VF72');
    expect(inStore(page, false)).toBe(page);
    expect(inStore('https://example.com', true)).toBe('https://example.com');
  });

  it('takes only places inside Worklyn from a page', () => {
    expect(isPlace('/chat/1')).toBe(true);
    for (const bad of ['//example.com', '/\\example.com', 'https://example.com', 5, undefined])
      expect(isPlace(bad)).toBe(false);
  });
});

describe('running the server', () => {
  it('needs a Node that has the database', () => {
    expect(['v24.1.0', '22.16.0', 'v23.11.1', 'v26.0.0'].every(goodNode)).toBe(true);
    expect(['v22.15.0', 'v23.10.0', 'v20.19.0', '', 'x'].some(goodNode)).toBe(false);
  });

  it('gives up after six crashes in ten minutes, not over a day', () => {
    let c = [];
    for (let i = 0; i < 5; i++) c = afterCrash(c, i * 1000);
    expect(c).toHaveLength(5);
    expect(afterCrash(c, 6000)).toBeNull();
    expect(afterCrash(c, 3_600_000)).toEqual([3_600_000]);
  });
});

it('puts the window back only on a screen that is there', () => {
  const screen = { x: 0, y: 0, width: 1920, height: 1040 };
  const saved = { x: 100, y: 50, width: 1200, height: 800 };
  expect(boundsOn(saved, [screen])).toEqual(saved);
  expect(boundsOn({ ...saved, x: 2500 }, [screen])).toBeNull();
  expect(boundsOn(null, [screen])).toBeNull();
});

it('asks before quitting only when that stops something (D241)', () => {
  expect(quitQuestion(0, 0)).toBe(null);
  expect(quitQuestion(1, 0)).toMatch(/^An agent is working/);
  expect(quitQuestion(3, 0)).toMatch(/^3 agents are working/);
  expect(quitQuestion(0, 1)).toMatch(/^A program is running/);
  expect(quitQuestion(1, 2).split('\n\n')).toHaveLength(2);
});

it('names the server in About only when that says something new (D245)', () => {
  const here = 'http://127.0.0.1:4317';
  expect(aboutServer('0.4.6', here, { version: '0.4.6' }, true)).toBe('');
  expect(aboutServer('0.4.6', here, { version: '0.4.5' }, true)).toBe('Server version 0.4.5');
  expect(aboutServer('0.4.6', 'https://team.example', { version: '0.4.6' }, false)).toBe(
    'Connected to team.example',
  );
  expect(aboutServer('0.4.6', 'https://team.example', { version: '0.4.5' }, false)).toBe(
    'Connected to team.example (0.4.5)',
  );
  expect(aboutServer('0.4.6', null, null, false)).toBe('');
});

describe('a forgotten password (D250)', () => {
  it('has a link only when it is whole, and else says what to do', () => {
    const made = (token) => resetProblem({ kind: 'made', reset: { token } });
    expect(made(`rst_${'a'.repeat(43)}`)).toBeNull();
    expect(made('rst_x&evil=1')).toContain('did not work');
    expect(resetProblem({ kind: 'who', owners: ['a@example.com'] })).toContain('a@example.com');
    expect(resetProblem({ kind: 'old_data' })).toContain('older');
    expect(resetProblem({ kind: 'not_you' })).toContain('Nothing was changed');
    expect(resetProblem({ kind: 'cannot_ask' })).toContain('reset-password');
    expect(resetProblem(null)).toContain('did not work');
  });
});

describe('a page that broke (D252)', () => {
  it('opens again, then without its tabs, then stops trying', () => {
    let crashes = [];
    const at = (now) => {
      const after = afterPageCrash(crashes, now);
      crashes = after.crashes;
      return after.next;
    };
    expect([at(1000), at(5000), at(9000), at(12000)]).toEqual(['again', 'fresh', 'stop', 'stop']);
    // Later it is a new problem.
    expect(at(100_000)).toBe('again');
  });
});
