'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_DIR = path.join(__dirname, '..');
const SHOT_DIR = process.env.LR3_SMOKE_DIR || path.join(process.env.TEMP || '.', 'lr3-smoke');

require(path.join(APP_DIR, 'main.js'));

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitFor(wc, expr, timeoutMs, label) {
  const deadline = Date.now() + (timeoutMs || 30000);
  while (Date.now() < deadline) {
    const ok = await wc.executeJavaScript('(() => { try { return Boolean(' + expr + '); } catch (e) { return false; } })()');
    if (ok) return;
    await sleep(150);
  }
  throw new Error('Ожидание не завершилось: ' + label);
}

async function shot(win, name) {
  const img = await win.capturePage();
  const file = path.join(SHOT_DIR, name + '.png');
  fs.writeFileSync(file, img.toPNG());
  console.log('SMOKE_SHOT ' + file);
}

async function snapshot(wc, label) {
  const info = await wc.executeJavaScript(`
    (() => {
      const rows = Array.from(document.querySelectorAll('#statsBody tr')).map(tr => Array.from(tr.children).map(td => td.textContent.trim()).join(' | '));
      const cvA = document.getElementById('cvAfter');
      const cvB = document.getElementById('cvBefore');
      return {
        status: document.getElementById('status').textContent,
        statusClass: document.getElementById('status').className,
        capBefore: document.getElementById('capBefore').textContent,
        capAfter: document.getElementById('capAfter').textContent,
        before: cvB.width + 'x' + cvB.height,
        after: cvA.width + 'x' + cvA.height,
        rows,
        info: document.getElementById('infoText').textContent,
        saveDisabled: document.getElementById('btnSave').disabled
      };
    })()
  `);
  console.log('SMOKE_STATE ' + label + ' ' + JSON.stringify(info));
  return info;
}

async function selectMethod(wc, method) {
  await wc.executeJavaScript(`
    (() => {
      const m = document.getElementById('method');
      m.value = ${JSON.stringify(method)};
      m.dispatchEvent(new Event('change'));
      return m.value;
    })()
  `);
}

async function selectFile(wc, prefix) {
  const name = await wc.executeJavaScript(`
    (() => {
      const fl = document.getElementById('fileList');
      const opt = Array.from(fl.options).find(o => o.textContent.startsWith(${JSON.stringify(prefix)}));
      if (!opt) return null;
      fl.value = opt.value;
      fl.dispatchEvent(new Event('change'));
      return opt.textContent;
    })()
  `);
  if (!name) throw new Error('Файл не найден в списке: ' + prefix);
  return name;
}

function check(cond, message) {
  if (!cond) throw new Error('Проверка не пройдена: ' + message);
}

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await sleep(800);
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('Окно не создано');
    const wc = win.webContents;
    if (wc.isLoading()) {
      await new Promise(resolve => wc.once('did-finish-load', resolve));
    }

    await waitFor(wc, "/готово/i.test(document.getElementById('status').textContent)", 40000, 'первичная загрузка samples');
    await sleep(500);
    const s0 = await snapshot(wc, 'initial_hist');
    const opts = await wc.executeJavaScript("document.getElementById('fileList').options.length");
    check(opts >= 11, 'в списке samples должно быть не менее 11 файлов, есть ' + opts);
    check(/hist|гистограмм/i.test(s0.capAfter), 'после загрузки выбрана гистограмма');
    check(s0.after === '640x480', 'размер результата 640x480, есть ' + s0.after);
    check(s0.saveDisabled === false, 'кнопка сохранения активна');
    await shot(win, '01_initial_hist');

    await selectFile(wc, '01_low_contrast_gray');
    await waitFor(wc, "/готово/i.test(document.getElementById('status').textContent) && /01_low_contrast_gray/.test(document.getElementById('capBefore').textContent)", 20000, '01_low_contrast_gray');
    await selectMethod(wc, 'linear');
    await waitFor(wc, "/результат: Линейное контрастирование/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, 'linear');
    await sleep(300);
    const s1 = await snapshot(wc, 'linear_default');
    await wc.executeJavaScript("document.getElementById('btnAutoLinear').click(); true");
    await waitFor(wc, "/\\[81; 142\\]/.test(document.getElementById('infoText').textContent)", 20000, 'linear auto [81; 142]');
    await sleep(350);
    const s1b = await snapshot(wc, 'linear_auto');
    check(/\[81; 142\]/.test(s1b.info), 'авто-точки [81; 142]');
    check(/Диапазон \| 81…142 \| 0…255/.test(s1b.rows[0]), 'диапазон после линейного контрастирования 0…255: ' + s1b.rows[0]);
    await shot(win, '02_linear_auto_gray');

    await selectFile(wc, '02_low_contrast_color');
    await waitFor(wc, "/готово/i.test(document.getElementById('status').textContent) && /02_low_contrast_color/.test(document.getElementById('capBefore').textContent)", 20000, '02_low_contrast_color');
    await selectMethod(wc, 'equalize-rgb');
    await waitFor(wc, "/результат: Эквализация R, G, B/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, 'equalize-rgb');
    await sleep(350);
    const s2 = await snapshot(wc, 'equalize_rgb');
    await shot(win, '03_equalize_rgb_color');

    await selectMethod(wc, 'equalize-hsv');
    await waitFor(wc, "/результат: Эквализация яркости V/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, 'equalize-hsv');
    await sleep(350);
    const s3 = await snapshot(wc, 'equalize_hsv');
    await shot(win, '04_equalize_hsv_color');
    check(JSON.stringify(s2.rows) !== JSON.stringify(s3.rows), 'статистика RGB- и HSV-эквализации должна различаться');

    await selectFile(wc, '04_color_scene.jpg');
    await waitFor(wc, "/04_color_scene\\.jpg/.test(document.getElementById('capBefore').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, '04_color_scene.jpg');
    await selectMethod(wc, 'equalize-hsv');
    await waitFor(wc, "/результат: Эквализация яркости V/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, 'equalize-hsv scene');
    await sleep(350);
    await shot(win, '05_equalize_hsv_scene');

    await selectMethod(wc, 'linear');
    await wc.executeJavaScript("document.getElementById('btnAutoLinear').click(); true");
    await waitFor(wc, "/результат: Линейное контрастирование/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, 'linear scene');
    await sleep(350);
    await shot(win, '06_linear_scene');

    for (const [file, method, expect, name] of [
      ['10_points_clean', 'point', 'Лапласиан 3×3', '07_points_clean'],
      ['11_points_noisy', 'point', 'Лапласиан 3×3', '08_points_noisy'],
      ['12_lines_clean', 'line', 'Маски линий', '09_lines_clean'],
      ['13_lines_noisy', 'line', 'Маски линий', '10_lines_noisy'],
      ['14_edges_shapes', 'edge', 'Оператор', '11_edges_shapes'],
      ['15_edges_noisy', 'edge', 'Оператор', '12_edges_noisy'],
      ['16_edges_blurred', 'edge', 'Оператор', '13_edges_blurred']
    ]) {
      await selectFile(wc, file);
      await waitFor(wc, "/готово/i.test(document.getElementById('status').textContent) && /" + file + "/.test(document.getElementById('capBefore').textContent)", 20000, file);
      await selectMethod(wc, method);
      await waitFor(wc, "/результат:/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, file + ' ' + method);
      await sleep(300);
      const sf = await snapshot(wc, name);
      check(sf.info.includes(expect), name + ': строка результата должна содержать "' + expect + '", есть: ' + sf.info);
      check(sf.info.includes('Время обработки'), name + ': время обработки отображается');
      await shot(win, name);
    }

    await selectMethod(wc, 'line');
    await wc.executeJavaScript(`
      (() => {
        const d = document.getElementById('lineDir');
        d.value = 'h';
        d.dispatchEvent(new Event('change'));
        return d.value;
      })()
    `);
    await sleep(900);
    const s4 = await snapshot(wc, 'lines_h_only');
    check(/горизонтальные 0°/.test(s4.info), 'направление h отображается в информации');
    await shot(win, '14_lines_h_only');

    await selectMethod(wc, 'edge');
    await wc.executeJavaScript(`
      (() => {
        const m = document.getElementById('edgeMode');
        m.value = 'gradient';
        m.dispatchEvent(new Event('change'));
        return m.value;
      })()
    `);
    await sleep(900);
    const s5 = await snapshot(wc, 'edges_gradient_mode');
    check(/вывод градиента/.test(s5.info), 'градиентный режим отображается в информации');
    await shot(win, '15_edges_gradient');

    await selectFile(wc, '11_points_noisy');
    await waitFor(wc, "/11_points_noisy/.test(document.getElementById('capBefore').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, '11_points_noisy 2');
    await selectMethod(wc, 'hist');
    await waitFor(wc, "/результат: Построение гистограммы/.test(document.getElementById('capAfter').textContent) && /Готово/.test(document.getElementById('status').textContent)", 20000, 'hist noisy');
    await sleep(300);
    const s6 = await snapshot(wc, 'hist_noisy');
    check(s6.after === '640x480', 'после hist размер сохранён');
    await shot(win, '16_hist_noisy');

    console.log('SMOKE_OK');
  } catch (e) {
    console.error('SMOKE_FAIL', e && e.stack || e);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
