'use strict';

const { parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { parseImageFile } = require('./lib/image-meta');

parentPort.on('message', msg => {
  if (!msg || msg.type !== 'scan') return;
  const results = [];
  for (const item of msg.files) {
    let res;
    let size = 0;
    try { size = fs.statSync(item.path).size; } catch (_) { size = 0; }
    try {
      res = parseImageFile(item.path, size);
    } catch (e) {
      res = {
        format: null, width: null, height: null, dpiX: null, dpiY: null,
        bitDepth: null, depthText: '—', compression: '—', paletteColors: null,
        notes: [], status: 'damaged', error: e.message || String(e)
      };
    }
    results.push({
      index: item.index,
      name: item.name,
      path: item.path,
      sizeBytes: size,
      ext: item.ext || path.extname(item.name).toLowerCase(),
      ...res
    });
  }
  parentPort.postMessage({ type: 'batch', id: msg.id, results });
});
