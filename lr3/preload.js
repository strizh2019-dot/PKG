'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('app:init'),
  chooseFile: () => ipcRenderer.invoke('dialog:chooseFile'),
  chooseFolder: () => ipcRenderer.invoke('dialog:chooseFolder'),
  listImages: folder => ipcRenderer.invoke('fs:listImages', folder),
  readImage: filePath => ipcRenderer.invoke('fs:readImage', filePath),
  processImage: payload => ipcRenderer.invoke('image:process', payload),
  savePng: payload => ipcRenderer.invoke('image:savePng', payload),
  reveal: filePath => ipcRenderer.invoke('shell:reveal', filePath)
});
