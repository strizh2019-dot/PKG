'use strict';

const assert = require('assert');
const {
  applyMethod,
  analyze,
  linearContrast,
  equalizeLut,
  equalizeRGB,
  equalizeHSV,
  detectPoints,
  detectLines,
  detectEdges,
  toV,
  toGray,
  histogram,
  statsFromHistogram
} = require('../lib/imaging');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  OK   ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name);
    console.log('       ' + (e.message || e));
  }
}

function approx(actual, expected, eps, label) {
  assert.ok(typeof actual === 'number' && Number.isFinite(actual), (label || 'значение') + ': не число');
  assert.ok(Math.abs(actual - expected) <= eps, (label || 'значение') + ': ожидалось ' + expected + ', получено ' + actual);
}

function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      const p = (y * w + x) * 4;
      if (Array.isArray(v)) {
        data[p] = v[0];
        data[p + 1] = v[1];
        data[p + 2] = v[2];
      } else {
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
      }
      data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function px(image, x, y) {
  const p = (y * image.width + x) * 4;
  return [image.data[p], image.data[p + 1], image.data[p + 2]];
}

function grayAt(image, x, y) {
  return image.data[(y * image.width + x) * 4];
}

console.log('Анализ гистограммы и статистика:');

test('analyze: градиент 0..255', () => {
  const a = analyze(makeImage(256, 1, x => x));
  assert.strictEqual(a.color, false);
  approx(a.stats.min, 0, 0, 'min');
  approx(a.stats.max, 255, 0, 'max');
  approx(a.stats.mean, 127.5, 1e-9, 'mean');
  approx(a.stats.std, Math.sqrt((256 * 256 - 1) / 12), 1e-6, 'std');
  assert.strictEqual(a.stats.median, 127);
  assert.strictEqual(a.stats.levels, 256);
  approx(a.stats.entropy, 8, 1e-9, 'entropy');
  assert.strictEqual(a.hist.v.length, 256);
  assert.strictEqual(a.hist.v[0], 1);
  assert.strictEqual(a.hist.v[255], 1);
});

test('analyze: цветное изображение (RGB + яркость V)', () => {
  const a = analyze(makeImage(2, 1, x => (x === 0 ? [255, 0, 0] : [0, 0, 128])));
  assert.strictEqual(a.color, true);
  assert.deepStrictEqual(Object.keys(a.hist).sort(), ['b', 'g', 'r', 'v']);
  assert.strictEqual(a.hist.r[255], 1);
  assert.strictEqual(a.hist.b[128], 1);
  assert.strictEqual(a.hist.v[255], 1);
  assert.strictEqual(a.hist.v[128], 1);
  approx(a.stats.min, 128, 0, 'min');
  approx(a.stats.max, 255, 0, 'max');
  approx(a.stats.mean, 191.5, 1e-9, 'mean');
});

test('toV и toGray', () => {
  const im = makeImage(4, 1, x => [[255, 10, 20], [10, 255, 20], [10, 20, 255], [120, 180, 240]][x]);
  assert.deepStrictEqual(Array.from(toV(im.data, 4)), [255, 255, 255, 240]);
  assert.deepStrictEqual(Array.from(toGray(im.data, 4)), [84, 155, 44, 169]);
  const white = makeImage(1, 1, () => [255, 255, 255]);
  assert.strictEqual(toGray(white.data, 1)[0], 255);
});

test('statsFromHistogram: равномерные 4 уровня', () => {
  const h = new Uint32Array(256);
  h[0] = 1;
  h[85] = 1;
  h[170] = 1;
  h[255] = 1;
  const s = statsFromHistogram(h);
  approx(s.entropy, 2, 1e-9, 'entropy');
  assert.strictEqual(s.levels, 4);
  assert.strictEqual(s.min, 0);
  assert.strictEqual(s.max, 255);
  approx(s.mean, 127.5, 1e-9, 'mean');
  approx(s.std, 95.033, 1e-3, 'std');
});

test('histogram: подсчёт бинов', () => {
  const h = histogram(new Uint8Array([0, 7, 7, 255, 7]));
  assert.strictEqual(h[7], 3);
  assert.strictEqual(h[0], 1);
  assert.strictEqual(h[255], 1);
  assert.strictEqual(h.reduce((a, b) => a + b, 0), 5);
});

console.log('Линейное контрастирование:');

test('линейное растяжение [50;150] -> [0;255]', () => {
  const im = makeImage(5, 1, x => [50, 75, 100, 125, 150][x]);
  const res = linearContrast(im, { black: 50, white: 150 });
  assert.deepStrictEqual([0, 1, 2, 3, 4].map(x => grayAt(res.image, x, 0)), [0, 64, 127, 191, 255]);
  assert.strictEqual(res.info.black, 50);
  assert.strictEqual(res.info.white, 150);
  approx(res.info.scale, 2.55, 1e-9, 'scale');
});

test('отсечение значений вне диапазона', () => {
  const im = makeImage(4, 1, x => [0, 40, 160, 255][x]);
  const res = linearContrast(im, { black: 50, white: 150 });
  assert.deepStrictEqual([0, 1, 2, 3].map(x => grayAt(res.image, x, 0)), [0, 0, 255, 255]);
});

test('цвет: пропорции RGB сохраняются (тон не меняется)', () => {
  const im = makeImage(1, 1, () => [200, 100, 50]);
  const res = linearContrast(im, { black: 100, white: 200 });
  assert.deepStrictEqual(px(res.image, 0, 0), [255, 127, 64]);
});

test('корректировка black/white при white <= black', () => {
  const im = makeImage(3, 1, x => [200, 201, 250][x]);
  const res = linearContrast(im, { black: 200, white: 100 });
  assert.strictEqual(res.info.black, 200);
  assert.strictEqual(res.info.white, 201);
  assert.deepStrictEqual([0, 1, 2].map(x => grayAt(res.image, x, 0)), [0, 255, 255]);
});

console.log('Эквализация гистограммы:');

test('equalizeLut: классическая формула (L-1)*CDF/N', () => {
  const h = new Uint32Array(256);
  h[50] = 1;
  h[100] = 1;
  h[150] = 1;
  h[200] = 1;
  const lut = equalizeLut(h, 4);
  assert.strictEqual(lut[0], 0);
  assert.strictEqual(lut[50], 64);
  assert.strictEqual(lut[100], 128);
  assert.strictEqual(lut[150], 191);
  assert.strictEqual(lut[200], 255);
  assert.strictEqual(lut[255], 255);
});

test('equalizeRGB и equalizeHSV для полутонового изображения совпадают', () => {
  const im = makeImage(4, 1, x => [50, 100, 150, 200][x]);
  const a = equalizeRGB(im);
  const b = equalizeHSV(im);
  assert.deepStrictEqual([0, 1, 2, 3].map(x => grayAt(a.image, x, 0)), [64, 128, 191, 255]);
  assert.deepStrictEqual(Array.from(a.image.data), Array.from(b.image.data));
  const a2 = analyze(a.image);
  assert.strictEqual(a2.stats.levels, 4);
  approx(a2.stats.entropy, 2, 1e-9, 'entropy');
});

test('equalizeHSV сохраняет цветовой тон и насыщенность', () => {
  const im = makeImage(2, 1, x => (x === 0 ? [100, 50, 50] : [200, 100, 100]));
  const res = equalizeHSV(im);
  assert.deepStrictEqual(px(res.image, 0, 0), [128, 64, 64]);
  assert.deepStrictEqual(px(res.image, 1, 0), [255, 127, 127]);
});

test('equalizeRGB (поканально) искажает цвета', () => {
  const im = makeImage(2, 1, x => (x === 0 ? [100, 50, 50] : [200, 100, 100]));
  const res = equalizeRGB(im);
  assert.deepStrictEqual(px(res.image, 0, 0), [128, 128, 128]);
  assert.deepStrictEqual(px(res.image, 1, 0), [255, 255, 255]);
});

test('эквализация равномерного градиента даёт почти равномерную гистограмму', () => {
  const im = makeImage(256, 256, (x, y) => (x + y) % 256);
  const res = equalizeHSV(im);
  const s = analyze(res.image).stats;
  assert.ok(s.std > 73, 'std=' + s.std);
  assert.ok(s.entropy > 7.9, 'entropy=' + s.entropy);
  assert.ok(s.levels >= 254, 'levels=' + s.levels);
});

console.log('Обнаружение точек:');

test('изолированная светлая точка: порог 255 выделяет только центр', () => {
  const im = makeImage(7, 7, (x, y) => (x === 3 && y === 3 ? 250 : 40));
  const res = detectPoints(im, { threshold: 255 });
  assert.strictEqual(res.info.count, 1);
  approx(res.info.percent, 100 / 49, 1e-9, 'percent');
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      assert.strictEqual(grayAt(res.image, x, y), x === 3 && y === 3 ? 255 : 0, x + ',' + y);
    }
  }
});

test('изолированная тёмная точка на светлом фоне', () => {
  const im = makeImage(7, 7, (x, y) => (x === 3 && y === 3 ? 30 : 220));
  const res = detectPoints(im, { threshold: 255 });
  assert.strictEqual(res.info.count, 1);
  assert.strictEqual(grayAt(res.image, 3, 3), 255);
});

test('низкий порог даёт ореол 3x3 вокруг сильной точки', () => {
  const im = makeImage(7, 7, (x, y) => (x === 3 && y === 3 ? 250 : 40));
  const res = detectPoints(im, { threshold: 100 });
  assert.strictEqual(res.info.count, 9);
  assert.strictEqual(grayAt(res.image, 3, 3), 255);
  assert.strictEqual(grayAt(res.image, 2, 3), 255);
  assert.strictEqual(grayAt(res.image, 1, 3), 0);
});

test('однородное поле: точки не обнаруживаются', () => {
  const res = detectPoints(makeImage(8, 8, () => 128), { threshold: 10 });
  assert.strictEqual(res.info.count, 0);
  assert.ok(Array.from(res.image.data).filter((v, i) => i % 4 === 0).every(v => v === 0));
});

test('порог ограничивается диапазоном 0..1500', () => {
  const im = makeImage(7, 7, (x, y) => (x === 3 && y === 3 ? 150 : 40));
  assert.strictEqual(detectPoints(im, { threshold: 5000 }).info.threshold, 1500);
  assert.strictEqual(detectPoints(im, { threshold: 5000 }).info.count, 0);
  assert.strictEqual(detectPoints(im, { threshold: -5 }).info.threshold, 0);
  assert.ok(detectPoints(im, { threshold: -5 }).info.count >= 1);
});

console.log('Обнаружение линий:');

test('горизонтальная линия: маска h находит, маска v — нет', () => {
  const im = makeImage(11, 11, (x, y) => (y === 5 && x >= 1 && x <= 9 ? 220 : 60));
  const rh = detectLines(im, { threshold: 500, direction: 'h' });
  assert.strictEqual(rh.info.count, 9);
  assert.strictEqual(rh.info.byDir.h, 9);
  for (let x = 1; x <= 9; x++) {
    assert.strictEqual(grayAt(rh.image, x, 5), 255);
  }
  assert.strictEqual(grayAt(rh.image, 5, 4), 0);
  assert.strictEqual(grayAt(rh.image, 5, 6), 0);
  const rv = detectLines(im, { threshold: 500, direction: 'v' });
  assert.strictEqual(rv.info.count, 0);
});

test('вертикальная линия: маска v находит, маска h — нет', () => {
  const im = makeImage(11, 11, (x, y) => (x === 5 && y >= 1 && y <= 9 ? 220 : 60));
  const rv = detectLines(im, { threshold: 500, direction: 'v' });
  assert.strictEqual(rv.info.count, 9);
  assert.strictEqual(rv.info.byDir.v, 9);
  assert.strictEqual(detectLines(im, { threshold: 500, direction: 'h' }).info.count, 0);
});

test('диагональ +45 (/) определяется маской d45', () => {
  const im = makeImage(13, 13, (x, y) => (x + y === 12 && x >= 1 && x <= 11 ? 220 : 60));
  const r = detectLines(im, { threshold: 400, direction: 'd45' });
  assert.strictEqual(r.info.count, 11);
  assert.strictEqual(r.info.byDir.d45, 11);
  assert.strictEqual(grayAt(r.image, 1, 11), 255);
  assert.strictEqual(grayAt(r.image, 6, 6), 255);
  assert.strictEqual(grayAt(r.image, 11, 1), 255);
  assert.strictEqual(detectLines(im, { threshold: 400, direction: 'd135' }).info.count, 0);
});

test('диагональ -45 (\\) определяется маской d135', () => {
  const im = makeImage(13, 13, (x, y) => (x === y && x >= 1 && x <= 11 ? 220 : 60));
  const r = detectLines(im, { threshold: 400, direction: 'd135' });
  assert.strictEqual(r.info.count, 11);
  assert.strictEqual(r.info.byDir.d135, 11);
  assert.strictEqual(detectLines(im, { threshold: 400, direction: 'd45' }).info.count, 0);
});

test('режим "все направления": выбор максимума по модулю', () => {
  const im = makeImage(13, 13, (x, y) => ((x + y === 12 || x === y) && x >= 1 && x <= 11 ? 220 : 60));
  const r = detectLines(im, { threshold: 400, direction: 'all' });
  const sum = r.info.byDir.h + r.info.byDir.v + r.info.byDir.d45 + r.info.byDir.d135;
  assert.strictEqual(r.info.count, sum);
  assert.ok(r.info.byDir.d45 >= 9);
  assert.ok(r.info.byDir.d135 >= 9);
  assert.strictEqual(grayAt(r.image, 6, 6), 255);
});

console.log('Обнаружение перепадов яркости:');

function stepImage() {
  return makeImage(12, 8, x => (x < 6 ? 30 : 200));
}

test('Собель: ступенька даёт две колонки, максимум 680', () => {
  const res = detectEdges(stepImage(), { operator: 'sobel', threshold: 255, mode: 'binary' });
  assert.strictEqual(res.info.count, 16);
  assert.strictEqual(res.info.operator, 'sobel');
  approx(res.info.percent, 16 / 96 * 100, 1e-9, 'percent');
  approx(res.info.maxMag, 680, 1e-6, 'maxMag');
  for (let y = 0; y < 8; y++) {
    assert.strictEqual(grayAt(res.image, 4, y), 0);
    assert.strictEqual(grayAt(res.image, 5, y), 255);
    assert.strictEqual(grayAt(res.image, 6, y), 255);
    assert.strictEqual(grayAt(res.image, 7, y), 0);
  }
});

test('Превитт: две колонки, максимум 510', () => {
  const res = detectEdges(stepImage(), { operator: 'prewitt', threshold: 300, mode: 'binary' });
  assert.strictEqual(res.info.count, 16);
  approx(res.info.maxMag, 510, 1e-6, 'maxMag');
  assert.strictEqual(detectEdges(stepImage(), { operator: 'prewitt', threshold: 520, mode: 'binary' }).info.count, 0);
});

test('Робертс: одна колонка, максимум 240.4', () => {
  const res = detectEdges(stepImage(), { operator: 'roberts', threshold: 200, mode: 'binary' });
  assert.strictEqual(res.info.count, 8);
  approx(res.info.maxMag, 170 * Math.SQRT2, 1e-6, 'maxMag');
  for (let y = 0; y < 8; y++) {
    assert.strictEqual(grayAt(res.image, 5, y), 255);
    assert.strictEqual(grayAt(res.image, 6, y), 0);
  }
});

test('градиентный режим: нормировка по максимуму, порог не применяется', () => {
  const res = detectEdges(stepImage(), { operator: 'sobel', threshold: 100, mode: 'gradient' });
  assert.strictEqual(res.info.mode, 'gradient');
  assert.strictEqual(res.info.count, 0);
  assert.strictEqual(grayAt(res.image, 5, 0), 255);
  assert.strictEqual(grayAt(res.image, 6, 7), 255);
  assert.strictEqual(grayAt(res.image, 0, 0), 0);
  assert.strictEqual(grayAt(res.image, 11, 7), 0);
  for (let i = 0; i < res.image.data.length; i += 4) {
    assert.strictEqual(res.image.data[i], res.image.data[i + 1]);
    assert.strictEqual(res.image.data[i], res.image.data[i + 2]);
  }
});

test('однородное поле: перепадов нет', () => {
  const im = makeImage(10, 10, () => 97);
  for (const operator of ['roberts', 'prewitt', 'sobel']) {
    const b = detectEdges(im, { operator, threshold: 0, mode: 'binary' });
    assert.strictEqual(b.info.count, 0, operator);
    approx(b.info.maxMag, 0, 1e-9, operator);
    const g = detectEdges(im, { operator, threshold: 0, mode: 'gradient' });
    assert.ok(Array.from(g.image.data).every((v, i) => i % 4 === 3 || v === 0), operator);
  }
});

console.log('Диспетчер методов:');

test('applyMethod: все методы возвращают изображение того же размера и анализ', () => {
  const im = makeImage(24, 16, (x, y) => (x + y * 2) % 256);
  const expectedKind = {
    hist: 'hist',
    linear: 'linear',
    'equalize-rgb': 'equalize-rgb',
    'equalize-hsv': 'equalize-hsv',
    point: 'point',
    line: 'line',
    edge: 'edge'
  };
  for (const method of Object.keys(expectedKind)) {
    const res = applyMethod(im, method, {});
    assert.strictEqual(res.method, method);
    assert.strictEqual(res.info.kind, expectedKind[method], method);
    assert.strictEqual(res.image.width, 24);
    assert.strictEqual(res.image.height, 16);
    assert.strictEqual(res.image.data.length, 24 * 16 * 4);
    assert.ok(res.before && res.after && res.before.stats && res.after.stats, method);
    assert.strictEqual(res.before.stats.levels, 54);
  }
});

test('applyMethod: hist не изменяет пиксели', () => {
  const im = makeImage(16, 16, (x, y) => (x * 16 + y) % 256);
  const res = applyMethod(im, 'hist', {});
  assert.deepStrictEqual(Array.from(res.image.data), Array.from(im.data));
  assert.deepStrictEqual(res.after.stats, res.before.stats);
});

test('applyMethod: ошибки для неизвестного метода и неверного буфера', () => {
  const im = makeImage(4, 4, () => 10);
  assert.throws(() => applyMethod(im, 'blur', {}), /Неизвестный метод/);
  assert.throws(() => applyMethod({ width: 4, height: 4, data: new Uint8ClampedArray(8) }, 'hist', {}), /буфера/);
  assert.throws(() => applyMethod({ width: 0, height: 4, data: new Uint8ClampedArray(0) }, 'hist', {}), /размер/);
});

test('applyMethod: сквозной сценарий linear -> equalize-hsv -> edge', () => {
  const im = makeImage(32, 32, (x, y) => (x < 16 ? 60 : 200));
  const a = applyMethod(im, 'linear', { black: 60, white: 200 });
  assert.strictEqual(a.after.stats.min, 0);
  assert.strictEqual(a.after.stats.max, 255);
  const b = applyMethod(im, 'equalize-hsv', {});
  assert.deepStrictEqual([b.after.stats.min, b.after.stats.max], [128, 255]);
  const c = applyMethod(im, 'edge', { operator: 'sobel', threshold: 500, mode: 'binary' });
  assert.strictEqual(c.info.count, 64);
});

console.log('');
console.log('Итого: ' + passed + ' успешно, ' + failed + ' с ошибками.');
process.exit(failed ? 1 : 0);
