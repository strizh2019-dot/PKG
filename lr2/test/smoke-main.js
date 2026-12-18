'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_DIR = path.join(__dirname, '..');
const SHOT = process.env.LR2_SMOKE_SHOT || path.join(process.env.TEMP || '.', 'lr2-smoke.png');
const FOLDER = process.env.LR2_SMOKE_FOLDER || path.join(__dirname, 'fixtures');


require(path.join(APP_DIR, 'main.js'));

app.whenReady().then(async () => {
  try {
    await new Promise(r => setTimeout(r, 1500));
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('Окно не создано');
    await new Promise(resolve => {
      if (!win.webContents.isLoading()) return resolve();
      win.webContents.once('did-finish-load', resolve);
    });

    const wc = win.webContents;
    await wc.executeJavaScript(`
      (() => {
        document.getElementById('folder').value = ${JSON.stringify(FOLDER)};
        document.getElementById('scan').click();
        return true;
      })()
    `);
    let done = false;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 200));
      done = await wc.executeJavaScript(`
        (() => {
          const st = document.getElementById('status').textContent;
          const btn = document.getElementById('scan');
          return !btn.disabled && /Готово|отменено|Ошибка/.test(st);
        })()
      `);
      if (done) break;
    }
    if (!done) throw new Error('Сканирование не завершилось за 30 с');

    await new Promise(r => setTimeout(r, 400));
    await wc.executeJavaScript(`
      (() => {
        const row = document.querySelector('.vrow');
        if (row) row.click();
        return row ? row.textContent : null;
      })()
    `);
    await new Promise(r => setTimeout(r, 300));

    const info = await wc.executeJavaScript(`
      ({
        status: document.getElementById('status').textContent,
        badge: document.getElementById('countBadge').textContent,
        rows: document.querySelectorAll('.vrow').length,
        firstRow: document.querySelector('.vrow') ? document.querySelector('.vrow').innerText.replace(/\\n/g, ' | ') : null,
        details: document.querySelector('.det-title') ? document.querySelector('.det-title').textContent : null,
        summary: document.getElementById('statOk').textContent + '/' + document.getElementById('statDamaged').textContent + '/' + document.getElementById('statUnsupported').textContent
      })
    `);
    console.log('SMOKE_INFO ' + JSON.stringify(info));

    const img = await win.capturePage();
    fs.writeFileSync(SHOT, img.toPNG());
    console.log('SMOKE_SHOT ' + SHOT);
  } catch (e) {
    console.error('SMOKE_FAIL', e && e.stack || e);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
