/* global window, document, location */
// What the window shows while there is no Worklyn to show.
const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const state = query.get('state');
document.documentElement.style.colorScheme = query.get('look') === 'light' ? 'light' : 'dark';
const address = query.get('address') ?? '';

const SAY = {
  choose: ['Welcome to Worklyn', 'Where is your Worklyn?'],
  team: ['Join my team', 'Ask the person who set it up for the address.'],
  starting: ['', ''],
  offline: ["Can't reach your team's Worklyn", `${address} doesn't answer. I keep trying.`],
  stopped: ['Worklyn has stopped', 'Start it again to go on.'],
  failed: ['Worklyn could not start', 'The log says why.'],
};

function show(name) {
  const [title, text] = SAY[name] ?? SAY.choose;
  $('title').textContent = title;
  $('text').textContent = text;
  document.body.dataset.state = name;
  $('choose').hidden = name !== 'choose';
  $('team').hidden = name !== 'team';
  $('actions').hidden = !['offline', 'stopped', 'failed'].includes(name);
  $('log').hidden = name !== 'failed';
  if (name === 'team') $('address').focus();
}

$('here').onclick = () => window.start.here();
$('join').onclick = () => {
  $('address').value = address;
  show('team');
};
$('back').onclick = () => show('choose');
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

show(state);
