import { expect, it, vi } from 'vitest';
import { cleanName, placesFrom, placesMenu, withLend, withTeam } from './places.js';

const team = 'http://192.168.1.20:5690';
const other = 'https://worklyn.example.com';

it('knows the one place an older app had', () => {
  expect(placesFrom({ mode: 'team', address: team })).toEqual({
    teams: [{ address: team, name: null }],
    lends: [],
    own: false,
  });
  expect(placesFrom({ mode: 'here' }).own).toBe(true);
  expect(placesFrom({ mode: null, address: null }).teams).toEqual([]);
});

it('leaves out what is broken in the file', () => {
  const saved = {
    teams: [null, { address: 'file:///C:/x' }, { address: `${team}/tasks` }, { address: team }],
    lends: [{ address: team }, { address: other, token: 'x' }],
  };
  expect(placesFrom(saved)).toMatchObject({
    teams: [{ address: team, name: null }],
    lends: [{ address: other, token: 'x', on: true }],
  });
  expect(placesFrom({ teams: 'no', lends: 5 })).toEqual({ teams: [], lends: [], own: false });
});

it('keeps each place once, with its newest name', () => {
  let teams = withTeam([], team, 'Acme Studio');
  teams = withTeam(teams, team);
  expect(teams).toEqual([{ address: team, name: 'Acme Studio' }]);
  expect(withTeam(teams, team, 'Acme')[0].name).toBe('Acme');
  expect(withLend([{ address: team, token: 'a' }], { address: team, token: 'b' })).toHaveLength(1);
});

it('takes only a short plain name from a server', () => {
  expect(cleanName('  Acme\n Studio\u202E ')).toBe('Acme Studio');
  expect(cleanName('x'.repeat(500))).toHaveLength(60);
  for (const bad of ['', ' \u200B ', 5, null]) expect(cleanName(bad)).toBeNull();
});

it('shows every place, which one is open, and who this computer works for', () => {
  const on = { go: vi.fn(), join: vi.fn(), remove: vi.fn(), lend: vi.fn() };
  const settings = {
    mode: 'team',
    address: team,
    own: true,
    ownName: 'Home',
    teams: [
      { address: team, name: 'Tom & Co' },
      { address: other, name: null },
    ],
    lends: [{ address: team, token: 'secret', on: true }],
  };
  const menu = placesMenu(settings, on);
  const labels = menu.map((i) => i.label);
  expect(labels).toContain('Home (this computer)');
  expect(labels).toContain('Tom && Co (192.168.1.20:5690)');
  expect(labels).toContain('worklyn.example.com');
  expect(menu.filter((i) => i.type === 'radio' && i.checked).map((i) => i.label)).toEqual([
    'Tom && Co (192.168.1.20:5690)',
  ]);
  menu.find((i) => i.label?.startsWith('Remove')).click();
  expect(on.remove).toHaveBeenCalledWith(team);
  menu.find((i) => i.type === 'checkbox').click();
  expect(on.lend).toHaveBeenCalledWith(team);
  menu[0].click();
  expect(on.go).toHaveBeenCalledWith(null);
  const first = placesMenu({ ...settings, mode: null, own: false, teams: [], lends: [] }, on);
  expect(first.filter((i) => i.label).map((i) => i.label)).toEqual([
    'Start Worklyn here',
    'Join another workspace…',
  ]);
});
