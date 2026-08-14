const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  setAspectRatio: (aspectRatio) => ipcRenderer.send('set-aspect-ratio', aspectRatio),
});
