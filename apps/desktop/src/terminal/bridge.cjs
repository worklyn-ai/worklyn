// Only for the app's own terminal page (D233). Worklyn's pages have no way to reach this.
const { contextBridge, ipcRenderer } = require('electron');

const hear = (name) => (act) => ipcRenderer.on(`term:${name}`, (_event, ...it) => act(...it));
contextBridge.exposeInMainWorld('term', {
  ready: () => ipcRenderer.invoke('term:ready'),
  open: (shell) => ipcRenderer.send('term:open', shell && String(shell)),
  input: (id, text) => ipcRenderer.send('term:input', id, String(text)),
  size: (id, cols, rows) => ipcRenderer.send('term:size', id, cols, rows),
  read: (id, count) => ipcRenderer.send('term:read', id, count),
  close: (id) => ipcRenderer.send('term:close', id),
  height: (px) => ipcRenderer.send('term:height', px),
  hide: () => ipcRenderer.send('term:hide'),
  copy: (text) => ipcRenderer.send('term:copy', String(text)),
  paste: (oneByOne) => ipcRenderer.invoke('term:paste', oneByOne === true),
  link: (url) => ipcRenderer.send('term:link', String(url)),
  openIn: (where, id) => ipcRenderer.send('term:open-in', String(where), id),
  onOpened: hear('opened'),
  onData: hear('data'),
  onExit: hear('exit'),
  onFocus: hear('focus'),
  onNext: hear('next'),
});
