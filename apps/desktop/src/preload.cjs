// The only things a page may ask of the window (D232). The app checks who asks, every time.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('start', {
    here: () => ipcRenderer.invoke('start:here'),
    team: (address) => ipcRenderer.invoke('start:team', String(address)),
    again: () => ipcRenderer.invoke('start:again'),
    choose: () => ipcRenderer.invoke('start:choose'),
    teams: () => ipcRenderer.invoke('start:teams'),
    go: (address) => ipcRenderer.invoke('start:go', String(address)),
    log: () => ipcRenderer.invoke('start:log'),
  });
} else {
  contextBridge.exposeInMainWorld('worklynWindow', {
    look: (dark, system) => ipcRenderer.send('page:look', dark === true, system === true),
    open: (path) => ipcRenderer.send('page:open', String(path)),
    menu: () => ipcRenderer.invoke('page:menu'),
    choose: (id) => ipcRenderer.send('page:choose', String(id)),
    onMenu: (show) => {
      const on = () => show();
      ipcRenderer.on('menu', on);
      return () => ipcRenderer.removeListener('menu', on);
    },
    onPress: (press) => {
      const on = (_event, key) => press(key);
      ipcRenderer.on('press', on);
      return () => ipcRenderer.removeListener('press', on);
    },
    builds: (yes) => ipcRenderer.send('page:builds', yes === true),
    terminal: (project) =>
      ipcRenderer.send(
        'page:terminal',
        project && {
          id: String(project.id),
          name: String(project.name),
          folder: project.folder && String(project.folder),
        },
      ),
    onBelow: (tell) => {
      const on = (_event, px) => tell(px);
      ipcRenderer.on('below', on);
      return () => ipcRenderer.removeListener('below', on);
    },
    // The list itself stays in the app: a page only asks to open it, at a place in the window.
    workspaces: (x, y) => ipcRenderer.send('page:workspaces', Number(x), Number(y)),
    lend: (token) => ipcRenderer.invoke('page:lend', String(token)),
    canReset: () => ipcRenderer.invoke('page:can-reset'),
    reset: (email) => ipcRenderer.invoke('page:reset', String(email)),
    hideQuick: () => ipcRenderer.send('page:hide-quick'),
    onOpen: (go) => {
      const on = (_event, path) => go(path);
      ipcRenderer.on('open', on);
      return () => ipcRenderer.removeListener('open', on);
    },
  });
}
