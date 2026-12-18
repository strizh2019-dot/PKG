'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { Worker } = require('worker_threads');

const IMAGE_EXTS = new Set([
  '.jpg', '.jpeg', '.jpe', '.jfif',
  '.gif',
  '.tif', '.tiff',
  '.bmp', '.dib',
  '.png',
  '.pcx'
]);

const BATCH_SIZE = 24;
const MAX_WORKERS = 8;
const FLUSH_INTERVAL_MS = 60;



async function collectFiles(folder, recursive) {
  const out = [];
  const stack = [{ dir: folder, depth: 0 }];
  const MAX_DEPTH = 32;

  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (recursive && depth < MAX_DEPTH) stack.push({ dir: full, depth: depth + 1 });
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (IMAGE_EXTS.has(ext)) {
          out.push({ path: full, name: ent.name, ext });
        }
      }
    }
  }

  out.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true, sensitivity: 'base' }));
  return out;
}



function scanFiles(files, handlers) {
  const workers = [];
  const total = files.length;
  const startedAt = Date.now();
  const stats = { ok: 0, damaged: 0, unsupported: 0, byFormat: {} };

  let next = 0;
  let inFlight = 0;
  let processed = 0;
  let pending = [];
  let lastFlush = Date.now();
  let finished = false;
  let cancelled = false;

  const cpu = (os.cpus() || []).length || 4;
  const workerCount = Math.max(1, Math.min(MAX_WORKERS, cpu, Math.ceil(total / BATCH_SIZE)));
  const workerFile = path.join(__dirname, '..', 'scanner-worker.js');

  function flush() {
    if (!pending.length) return;
    const batch = pending;
    pending = [];
    lastFlush = Date.now();
    try {
      handlers.onBatch(batch, { processed, total, stats });
    } catch (_) { /* ошибки интерфейса не должны ломать сканирование */ }
  }

  function finish(errorMessage, wasCancelled) {
    if (finished) return;
    finished = true;
    if (wasCancelled) cancelled = true;
    if (!errorMessage) flush();
    for (const w of workers) {
      try { w.terminate(); } catch (_) { /* ignore */ }
    }
    const summary = {
      total,
      processed,
      elapsedMs: Date.now() - startedAt,
      cancelled: !!cancelled,
      error: errorMessage || null,
      stats,
      workerCount
    };
    try { handlers.onDone(summary); } catch (_) { /* ignore */ }
  }

  function aggregate(results) {
    for (const r of results) {
      const fmt = r.format || 'UNKNOWN';
      stats.byFormat[fmt] = (stats.byFormat[fmt] || 0) + 1;
      stats[r.status] = (stats[r.status] || 0) + 1;
    }
    processed += results.length;
    for (const r of results) pending.push(r);
  }

  function feed(w) {
    if (finished || cancelled) return false;
    if (next >= total) return false;
    const start = next;
    const end = Math.min(total, start + BATCH_SIZE);
    next = end;
    const batch = [];
    for (let i = start; i < end; i++) {
      batch.push({ index: i, path: files[i].path, name: files[i].name, ext: files[i].ext });
    }
    inFlight++;
    w.postMessage({ type: 'scan', id: start, files: batch });
    return true;
  }

  function maybeFinish() {
    if (!finished && inFlight === 0 && next >= total) finish(null, false);
  }

  for (let i = 0; i < workerCount; i++) {
    let w;
    try {
      w = new Worker(workerFile);
    } catch (e) {
      finish('Не удалось запустить обработчик: ' + (e.message || String(e)), false);
      return { cancel() {}, workerCount: 0 };
    }
    workers.push(w);

    w.on('message', msg => {
      if (finished || !msg || msg.type !== 'batch') return;
      inFlight--;
      aggregate(msg.results);
      const now = Date.now();
      if (now - lastFlush >= FLUSH_INTERVAL_MS || processed >= total) flush();
      feed(w);
      maybeFinish();
    });

    w.on('error', err => {
      if (finished) return;
      finish('Ошибка обработчика: ' + (err.message || String(err)), false);
    });

    w.on('exit', code => {
      if (finished) return;
      if (code !== 0) finish('Обработчик завершился с кодом ' + code, false);
    });
  }

  if (!workers.length) {
    finish('Нет доступных обработчиков', false);
    return { cancel() {}, workerCount: 0 };
  }

  for (const w of workers) feed(w);
  maybeFinish();

  return {
    workerCount,
    cancel() {
      if (finished) return;
      cancelled = true;
      finish(null, true);
    }
  };
}

module.exports = { collectFiles, scanFiles, IMAGE_EXTS, BATCH_SIZE, MAX_WORKERS };
