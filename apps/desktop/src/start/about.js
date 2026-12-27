/* global window, document, location */
const query = new URLSearchParams(location.search);
document.documentElement.style.colorScheme = query.get('look') === 'light' ? 'light' : 'dark';
document.getElementById('version').textContent = `Version ${query.get('version')}`;
// Only when it says something new: a team's Worklyn, or a server of another version.
const server = document.getElementById('server');
server.textContent = query.get('server') ?? '';
server.hidden = !server.textContent;
window.addEventListener('keydown', (e) => e.key === 'Escape' && window.close());
