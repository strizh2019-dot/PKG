'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { Worker } = require('worker_threads');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.webp']);
const MAX_PIXELS = 50000000;

let win = null;
let worker = null;
let pending = null;
let taskSeq = 0;

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#F0F0F0',
    title: 'ЛР3 — Основы обработки цифровых изображений (Вариант 4)',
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

async function listImages(folder) {
  let entries;
  try {
    entries = await fsp.readdir(folder, { withFileTypes: true });
  } catch (e) {
    return { ok: false, error: 'Не удалось прочитать папку: ' + folder };
  }
  const files = [];
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) continue;
    const full = path.join(folder, ent.name);
    let size = 0;
    try { size = (await fsp.stat(full)).size; } catch (_) {}
    files.push({ name: ent.name, path: full, size });
  }
  files.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true, sensitivity: 'base' }));
  return { ok: true, folder, files };
}

function stopWorker() {
  if (!worker) return;
  const w = worker;
  worker = null;
  w.removeAllListeners();
  w.on('error', () => {});
  try { w.terminate(); } catch (_) {}
}

function cancelPending() {
  if (!pending) return;
  const p = pending;
  pending = null;
  p.resolve({ ok: false, cancelled: true });
}

function runTask(task) {
  return new Promise(resolve => {
    cancelPending();
    stopWorker();
    let w;
    try {
      w = new Worker(path.join(__dirname, 'processor-worker.js'));
    } catch (e) {
      resolve({ ok: false, error: 'Не удалось запустить обработчик: ' + (e.message || String(e)) });
      return;
    }
    worker = w;
    const id = ++taskSeq;
    let settled = false;
    const done = result => {
      if (settled) return;
      settled = true;
      if (pending && pending.id === id) pending = null;
      if (worker === w) worker = null;
      w.removeAllListeners();
      w.on('error', () => {});
      try { w.terminate(); } catch (_) {}
      resolve(result);
    };
    pending = { id, resolve: done };
    w.on('message', msg => {
      if (!msg) return;
      if (!msg.ok) {
        done({ ok: false, error: msg.error || 'Ошибка обработки' });
        return;
      }
      done({
        ok: true,
        id,
        width: msg.width,
        height: msg.height,
        data: new Uint8Array(msg.buffer),
        info: msg.info,
        before: msg.before,
        after: msg.after,
        elapsedMs: msg.elapsedMs || 0
      });
    });
    w.on('error', err => done({ ok: false, error: 'Ошибка обработчика: ' + (err.message || String(err)) }));
    w.on('exit', code => {
      if (!settled) done({ ok: false, error: 'Обработчик завершился с кодом ' + code });
    });
    w.postMessage({
      width: task.width,
      height: task.height,
      data: task.data,
      method: task.method,
      params: task.params || {}
    });
  });
}

ipcMain.handle('app:init', async () => {
  const samplesDir = path.join(__dirname, 'samples');
  const list = await listImages(samplesDir);
  return { samplesDir, samples: list.ok ? list.files : [] };
});

ipcMain.handle('dialog:chooseFile', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Открыть изображение',
    properties: ['openFile'],
    filters: [
      { name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp'] },
      { name: 'Все файлы', extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('dialog:chooseFolder', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Выберите папку с изображениями',
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('fs:listImages', async (event, folder) => {
  const dir = String(folder || '').trim();
  if (!dir) return { ok: false, error: 'Не указана папка.' };
  try {
    const st = await fsp.stat(dir);
    if (!st.isDirectory()) return { ok: false, error: 'Указанный путь не является папкой.' };
  } catch (e) {
    return { ok: false, error: 'Папка не найдена: ' + dir };
  }
  return listImages(dir);
});

ipcMain.handle('fs:readImage', async (event, filePath) => {
  const file = String(filePath || '').trim();
  if (!file) return { ok: false, error: 'Не указан файл.' };
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) return { ok: false, error: 'Указанный путь не является файлом.' };
    const buf = await fsp.readFile(file);
    return {
      ok: true,
      name: path.basename(file),
      folder: path.dirname(file),
      size: st.size,
      data: new Uint8Array(buf)
    };
  } catch (e) {
    return { ok: false, error: 'Не удалось прочитать файл: ' + (e.message || String(e)) };
  }
});

ipcMain.handle('image:process', async (event, payload) => {
  if (!payload || !payload.data) return { ok: false, error: 'Нет данных изображения.' };
  const width = Number(payload.width);
  const height = Number(payload.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    return { ok: false, error: 'Некорректный размер изображения.' };
  }
  if (width * height > MAX_PIXELS) {
    return { ok: false, error: 'Изображение слишком большое (более 50 Мп).' };
  }
  let data = payload.data;
  if (!(data instanceof Uint8Array)) {
    if (ArrayBuffer.isView(data)) data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    else if (data && data.type === 'Buffer' && Array.isArray(data.data)) data = Uint8Array.from(data.data);
    else if (data && typeof data.length === 'number') data = Uint8Array.from(data);
    else return { ok: false, error: 'Некорректный формат пиксельных данных.' };
  }
  if (data.length !== width * height * 4) {
    return { ok: false, error: 'Размер буфера пикселей не совпадает с размером изображения.' };
  }
  try {
    return await runTask({
      width,
      height,
      data,
      method: payload.method,
      params: payload.params || {}
    });
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

ipcMain.handle('image:savePng', async (event, payload) => {
  const bytes = payload && payload.data;
  if (!bytes || !bytes.length) return { ok: false, error: 'Нет данных для сохранения.' };
  const res = await dialog.showSaveDialog(win, {
    title: 'Сохранить результат в PNG',
    defaultPath: (payload && payload.defaultName) || 'result.png',
    filters: [{ name: 'PNG-изображение', extensions: ['png'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    await fsp.writeFile(res.filePath, Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
    return { ok: true, path: res.filePath };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

ipcMain.handle('shell:reveal', async (event, filePath) => {
  if (filePath) shell.showItemInFolder(filePath);
  return { ok: true };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  cancelPending();
  stopWorker();
  if (process.platform !== 'darwin') app.quit();
});
