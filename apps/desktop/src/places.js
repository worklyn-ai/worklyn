// The Worklyns this app knows (D236): the one on this computer, the teams', and the teams this
// computer works for. Kept apart from Electron so it can be tested.

/** A name a server gave itself: one short plain line, or null. */
export function cleanName(name) {
  if (typeof name !== 'string') return null;
  const line = name
    // Nothing invisible, and nothing that turns the text around.
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return line ? [...line].slice(0, 60).join('') : null;
}

export const hostOf = (address) => new URL(address).host;

const isAddress = (a) => {
  try {
    return /^https?:$/.test(new URL(a).protocol) && new URL(a).origin === a;
  } catch {
    return false;
  }
};

/** The settings as they are used now, also from an app that knew only one place. */
export function placesFrom(saved) {
  const once = (list) =>
    (Array.isArray(list) ? list : []).filter(
      (x, i, all) => isAddress(x?.address) && all.findIndex((y) => y?.address === x.address) === i,
    );
  const teams = once(saved.teams).map((t) => ({ address: t.address, name: cleanName(t.name) }));
  if (isAddress(saved.address) && !teams.some((t) => t.address === saved.address))
    teams.push({ address: saved.address, name: null });
  return {
    teams,
    lends: once(saved.lends)
      .filter((l) => typeof l.token === 'string')
      .map((l) => ({ address: l.address, token: l.token, on: l.on !== false })),
    own: saved.own === true || saved.mode === 'here',
  };
}

/** The list with this one in it; a name it had stays until there is a newer one. */
export function withTeam(teams, address, name = null) {
  const clean = cleanName(name);
  if (!teams.some((t) => t.address === address)) return [...teams, { address, name: clean }];
  return teams.map((t) => (t.address === address ? { address, name: clean ?? t.name } : t));
}

export function withLend(lends, lend) {
  return [...lends.filter((l) => l.address !== lend.address), lend];
}

export const nameIn = (teams, address) =>
  teams.find((t) => t.address === address)?.name ?? hostOf(address);

/** In a Windows menu a single & underlines the next letter. */
const plain = (text) => text.replaceAll('&', '&&');

/**
 * The switcher, as a Windows menu. Drawn by the app: a team's page must never learn which other
 * Worklyns someone has.
 */
export function placesMenu(settings, on) {
  const { mode, address, teams, lends, own, ownName } = settings;
  const line = { type: 'separator' };
  const team = mode === 'team' && teams.some((t) => t.address === address) ? address : null;
  return [
    {
      label: own ? plain(`${ownName ?? 'My Worklyn'} (this computer)`) : 'Start Worklyn here',
      type: 'radio',
      checked: mode === 'here',
      click: () => on.go(null),
    },
    ...teams.map((t) => ({
      label: plain(t.name ? `${t.name} (${hostOf(t.address)})` : hostOf(t.address)),
      type: 'radio',
      checked: team === t.address,
      click: () => on.go(t.address),
    })),
    line,
    { label: 'Join another workspace…', click: on.join },
    ...(team
      ? [{ label: plain(`Remove ${nameIn(teams, team)}…`), click: () => on.remove(team) }]
      : []),
    ...(lends.length ? [line, { label: 'This computer works for', enabled: false }] : []),
    ...lends.map((l) => ({
      label: plain(nameIn(teams, l.address)),
      type: 'checkbox',
      checked: l.on,
      click: () => on.lend(l.address),
    })),
  ];
}
