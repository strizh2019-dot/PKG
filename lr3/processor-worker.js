'use strict';

const { parentPort } = require('worker_threads');
const { applyMethod } = require('./lib/imaging');

parentPort.on('message', msg => {
  const startedAt = Date.now();
  try {
    const data = msg.data instanceof Uint8Array ? msg.data : new Uint8Array(msg.data);
    const image = { width: msg.width, height: msg.height, data };
    const res = applyMethod(image, msg.method, msg.params || {});
    const out = res.image.data;
    parentPort.postMessage({
      ok: true,
      width: res.image.width,
      height: res.image.height,
      buffer: out.buffer,
      info: res.info,
      before: res.before,
      after: res.after,
      elapsedMs: Date.now() - startedAt
    }, [out.buffer]);
  } catch (e) {
    parentPort.postMessage({
      ok: false,
      error: e && e.message ? e.message : String(e),
      elapsedMs: Date.now() - startedAt
    });
  }
});
