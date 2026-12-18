'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function on(channel, cb) {
  const handler = (_event, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('api', {
  chooseFolder: () => ipcRenderer.invoke('dialog:chooseFolder'),
  startScan: opts => ipcRenderer.invoke('scan:start', opts),
  cancelScan: () => ipcRenderer.invoke('scan:cancel'),
  exportCsv: payload => ipcRenderer.invoke('export:csv', payload),
  reveal: filePath => ipcRenderer.invoke('shell:reveal', filePath),
  onBatch: cb => on('scan:batch', cb),
  onDone: cb => on('scan:done', cb)
});
