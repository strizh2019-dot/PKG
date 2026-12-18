'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { collectFiles, scanFiles } = require('./lib/scanner');

let win = null;
let currentScan = null;
let scanSeq = 0;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#F0F0F0',
    title: 'ЛР2 — Чтение информации из графических файлов',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (currentScan) {
    try { currentScan.cancel(); } catch (_) { /* ignore */ }
    currentScan = null;
  }
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('dialog:chooseFolder', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Выберите папку с изображениями',
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('scan:start', async (event, opts) => {
  const folder = String((opts && opts.folder) || '').trim();
  const recursive = !!(opts && opts.recursive);
  if (!folder) return { ok: false, error: 'Не указана папка с изображениями.' };

  let st;
  try {
    st = await fsp.stat(folder);
  } catch (e) {
    return { ok: false, error: 'Папка не найдена: ' + folder };
  }
  if (!st.isDirectory()) return { ok: false, error: 'Указанный путь не является папкой.' };

  if (currentScan) {
    try { currentScan.cancel(); } catch (_) { /* ignore */ }
    currentScan = null;
  }

  const files = await collectFiles(folder, recursive);
  if (!files.length) {
    return { ok: false, error: 'В папке не найдено файлов поддерживаемых форматов (JPG, GIF, TIF, BMP, PNG, PCX).' };
  }

  const id = ++scanSeq;
  let scan = null;
  scan = scanFiles(files, {
    onBatch(results, info) {
      if (!win || win.isDestroyed()) return;
      win.webContents.send('scan:batch', {
        id,
        results,
        processed: info.processed,
        total: info.total,
        stats: info.stats
      });
    },
    onDone(summary) {
      if (currentScan === scan) currentScan = null;
      if (!win || win.isDestroyed()) return;
      win.webContents.send('scan:done', Object.assign({ id }, summary));
    }
  });
  currentScan = scan;

  return { ok: true, id, total: files.length, workerCount: scan.workerCount || 1 };
});

ipcMain.handle('scan:cancel', async () => {
  if (!currentScan) return { ok: false };
  try { currentScan.cancel(); } catch (_) { /* ignore */ }
  return { ok: true };
});

ipcMain.handle('export:csv', async (event, payload) => {
  const content = String((payload && payload.content) || '');
  const res = await dialog.showSaveDialog(win, {
    title: 'Сохранить результаты в CSV',
    defaultPath: (payload && payload.defaultName) || 'image-info.csv',
    filters: [{ name: 'CSV (разделитель ;)', extensions: ['csv'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    const text = content.charCodeAt(0) === 0xFEFF ? content : '\uFEFF' + content;
    await fsp.writeFile(res.filePath, text, 'utf8');
    return { ok: true, path: res.filePath };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

ipcMain.handle('shell:reveal', async (event, filePath) => {
  if (filePath) shell.showItemInFolder(filePath);
  return { ok: true };
});
