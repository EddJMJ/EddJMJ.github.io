// Bridge between a note page and the main process. Only these calls are exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('noteAPI', {
  get: (id) => ipcRenderer.invoke('note:get', id),
  update: (id, patch) => ipcRenderer.send('note:update', id, patch),
  setMode: (id, mode, dockSide) => ipcRenderer.send('note:setMode', id, mode, dockSide),
  togglePin: (id) => ipcRenderer.send('note:togglePin', id),
  toggleToolbar: (id) => ipcRenderer.send('note:toggleToolbar', id),
  newNote: (mode) => ipcRenderer.send('note:new', mode),
  remove: (id) => ipcRenderer.invoke('note:delete', id),
  minimize: () => ipcRenderer.send('win:minimize'),
  close: () => ipcRenderer.send('win:close'),
  onState: (cb) => ipcRenderer.on('note:state', (_e, state) => cb(state)),
});
