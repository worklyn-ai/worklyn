/* global window, document, location */
// What the window shows while there is no Worklyn to show.
const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const state = query.get('state');
document.documentElement.style.colorScheme = query.get('look') === 'light' ? 'light' : 'dark';
const address = query.get('address') ?? '';

const SAY = {
  choose: ['Welcome to Worklyn', 'Where is your Worklyn?'],
  switch: ['Switch workspace', ''],
  lent: [
    'This computer helps your team now',
    'Their tasks run here while Worklyn is open. You can stop it any time under Workspaces.',
  ],
  team: ['Join my team', 'Ask the person who set it up for a link or the address.'],
  starting: ['', ''],
  offline: ["Can't reach your team's Worklyn", `${address} doesn't answer. I keep trying.`],
  stopped: ['Worklyn has stopped', 'Start it again to go on.'],
  broken: ['This page keeps closing', 'Your work is safe. Try again, or restart Worklyn.'],
  failed: ['Worklyn could not start', 'The log says why.'],
};

function show(name) {
  const [title, text] = SAY[name] ?? SAY.choose;
  $('title').textContent = title;
  $('text').textContent = text;
  document.body.dataset.state = name;
  $('choose').hidden = !['choose', 'switch'].includes(name);
  $('team').hidden = name !== 'team';
  $('actions').hidden = !['offline', 'stopped', 'broken', 'failed', 'lent'].includes(name);
  $('own-too').hidden = name !== 'lent';
  $('again').hidden = $('other').hidden = name === 'lent';
  $('log').hidden = name !== 'failed';
  if (name === 'team') $('address').focus();
}

/** The places this app knows, each a card. Names come from other servers: text only. */
async function choose() {
  const { own, teams } = await window.start.teams();
  if (own !== null) {
    $('here').querySelector('strong').textContent = own || 'My Worklyn';
    $('own').textContent = 'On this computer.';
  }
  for (const card of document.querySelectorAll('.team')) card.remove();
  for (const { address, name, host } of teams) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'team';
    const title = document.createElement('strong');
    title.textContent = name ?? host;
    const at = document.createElement('span');
    at.textContent = name ? host : 'Your team';
    card.append(title, at);
    card.onclick = () => window.start.go(address);
    $('join').before(card);
  }
  show(own !== null || teams.length ? 'switch' : 'choose');
}

$('here').onclick = () => window.start.here();
$('join').onclick = () => {
  show('team');
};
$('back').onclick = () => void choose();
$('own-too').onclick = () => window.start.here();
$('again').onclick = () => window.start.again();
$('other').onclick = () => window.start.choose();
$('log').onclick = () => window.start.log();
$('team').onsubmit = async (event) => {
  event.preventDefault();
  $('error').textContent = '';
  $('connect').disabled = true;
  $('error').textContent = (await window.start.team($('address').value)) ?? '';
  $('connect').disabled = false;
};

// Longer than usual, e.g. after an update: say so.
if (state === 'starting') setTimeout(() => ($('text').textContent = 'Starting…'), 4_000);

/** Called by the app just before Worklyn takes over. */
window.leave = () => {
  document.body.classList.add('leaving');
  return new Promise((done) => setTimeout(done, 180));
};

if (state === 'choose') void choose();
else show(state);
