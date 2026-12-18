'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { parseImageFile, detectFormat } = require('../lib/image-meta');

const FIXTURES = path.join(__dirname, 'fixtures');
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

function read(name) {
  const p = path.join(FIXTURES, name);
  const size = fs.existsSync(p) ? fs.statSync(p).size : 0;
  return parseImageFile(p, size);
}

function approx(actual, expected, eps, label) {
  assert.ok(actual != null, `${label}: значение null`);
  assert.ok(Math.abs(actual - expected) <= eps, `${label}: ожидалось ${expected}, получено ${actual}`);
}

console.log('JPEG:');
test('RGB JPEG 320x200, 300 dpi, 24 бит, базовый DCT', () => {
  const r = read('sample_rgb_300dpi.jpg');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'JPEG');
  assert.strictEqual(r.width, 320);
  assert.strictEqual(r.height, 200);
  approx(r.dpiX, 300, 0.01, 'dpiX');
  approx(r.dpiY, 300, 0.01, 'dpiY');
  assert.strictEqual(r.bitDepth, 24);
  assert.ok(/базовый/.test(r.compression), r.compression);
});

test('серый JPEG 160x120, 150 dpi, 8 бит', () => {
  const r = read('sample_gray_150dpi.jpg');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'JPEG');
  assert.strictEqual(r.width, 160);
  assert.strictEqual(r.height, 120);
  approx(r.dpiX, 150, 0.01, 'dpiX');
  assert.strictEqual(r.bitDepth, 8);
  assert.ok(/оттенки серого/.test(r.depthText), r.depthText);
});

test('прогрессивный JPEG 200x150, 72 dpi', () => {
  const r = read('sample_progressive_72dpi.jpg');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 200);
  assert.strictEqual(r.height, 150);
  approx(r.dpiX, 72, 0.01, 'dpiX');
  assert.ok(/прогрессивный/.test(r.compression), r.compression);
});

console.log('PNG:');
test('RGB PNG 123x77, 96 dpi, 24 бит, DEFLATE', () => {
  const r = read('sample_rgb_96dpi.png');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'PNG');
  assert.strictEqual(r.width, 123);
  assert.strictEqual(r.height, 77);
  approx(r.dpiX, 96, 0.05, 'dpiX');
  approx(r.dpiY, 96, 0.05, 'dpiY');
  assert.strictEqual(r.bitDepth, 24);
  assert.ok(/DEFLATE/.test(r.compression), r.compression);
});

test('палитровый PNG 64x40, 16 цветов, 4 бита (индекс), 150 dpi', () => {
  const r = read('sample_palette16.png');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 64);
  assert.strictEqual(r.height, 40);
  assert.strictEqual(r.bitDepth, 4);
  assert.strictEqual(r.paletteColors, 16);
  assert.ok(/индекс/.test(r.depthText), r.depthText);
  approx(r.dpiX, 150, 0.05, 'dpiX');
});

test('RGBA PNG 80x60, 32 бит, 72 dpi', () => {
  const r = read('sample_rgba_72dpi.png');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 80);
  assert.strictEqual(r.height, 60);
  assert.strictEqual(r.bitDepth, 32);
  approx(r.dpiX, 72, 0.05, 'dpiX');
});

console.log('GIF:');
test('GIF 64x48, палитра 256 цветов, 8 бит, LZW', () => {
  const r = read('sample_anim.gif');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'GIF');
  assert.strictEqual(r.width, 64);
  assert.strictEqual(r.height, 48);
  assert.strictEqual(r.bitDepth, 8);
  assert.strictEqual(r.paletteColors, 256);
  assert.strictEqual(r.compression, 'LZW');
  assert.strictEqual(r.dpiX, null);
});

test('GIF 32x24, палитра 16 цветов, 4 бита', () => {
  const r = read('sample_16.gif');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 32);
  assert.strictEqual(r.height, 24);
  assert.strictEqual(r.bitDepth, 4);
  assert.strictEqual(r.paletteColors, 16);
});

console.log('BMP:');
test('BMP 200x100, 24 бит, 120 dpi, BI_RGB', () => {
  const r = read('sample_rgb_120dpi.bmp');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'BMP');
  assert.strictEqual(r.width, 200);
  assert.strictEqual(r.height, 100);
  approx(r.dpiX, 120, 0.1, 'dpiX');
  approx(r.dpiY, 120, 0.1, 'dpiY');
  assert.strictEqual(r.bitDepth, 24);
  assert.ok(/Без сжатия/.test(r.compression), r.compression);
});

test('BMP 50x40, 8 бит, палитра 256 цветов', () => {
  const r = read('sample_palette256.bmp');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 50);
  assert.strictEqual(r.height, 40);
  assert.strictEqual(r.bitDepth, 8);
  assert.strictEqual(r.paletteColors, 256);
});

console.log('TIFF:');
test('TIFF 150x90, 300 dpi, 24 бит, LZW', () => {
  const r = read('sample_lzw_300dpi.tiff');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'TIFF');
  assert.strictEqual(r.width, 150);
  assert.strictEqual(r.height, 90);
  approx(r.dpiX, 300, 0.01, 'dpiX');
  approx(r.dpiY, 300, 0.01, 'dpiY');
  assert.strictEqual(r.bitDepth, 24);
  assert.strictEqual(r.compression, 'LZW');
});

test('TIFF 60x40, 200 dpi, 24 бит, без сжатия', () => {
  const r = read('sample_uncompressed_200dpi.tif');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 60);
  assert.strictEqual(r.height, 40);
  approx(r.dpiX, 200, 0.01, 'dpiX');
  assert.strictEqual(r.compression, 'Без сжатия');
});

console.log('PCX:');
test('PCX RGB 120x80, 24 бит, 100 dpi, RLE', () => {
  const r = read('sample_rgb.pcx');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.format, 'PCX');
  assert.strictEqual(r.width, 120);
  assert.strictEqual(r.height, 80);
  assert.strictEqual(r.bitDepth, 24);
  assert.strictEqual(r.compression, 'RLE');
  approx(r.dpiX, 100, 0.01, 'dpiX');
});

test('PCX палитровый 64x48, 8 бит, палитра 256, 100 dpi', () => {
  const r = read('sample_palette16.pcx');
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.width, 64);
  assert.strictEqual(r.height, 48);
  assert.strictEqual(r.bitDepth, 8);
  assert.strictEqual(r.paletteColors, 256);
  approx(r.dpiX, 100, 0.01, 'dpiX');
});

console.log('Повреждённые и подменённые файлы:');
test('PNG без IEND -> повреждён', () => {
  const r = read('broken_no_iend.png');
  assert.strictEqual(r.status, 'damaged');
  assert.ok(/IEND/.test(r.error || ''), r.error);
});

test('текст с расширением .jpg -> не распознан', () => {
  const r = read('fake_text.jpg');
  assert.strictEqual(r.status, 'unsupported');
});

test('BMP с завышенным размером файла -> повреждён', () => {
  const r = read('broken_size.bmp');
  assert.strictEqual(r.status, 'damaged');
});

test('пустой файл -> повреждён', () => {
  const r = read('empty.png');
  assert.strictEqual(r.status, 'damaged');
});

console.log('Определение формата по сигнатуре:');
test('detectFormat для всех форматов', () => {
  const cases = {
    'sample_rgb_300dpi.jpg': 'JPEG',
    'sample_rgb_96dpi.png': 'PNG',
    'sample_anim.gif': 'GIF',
    'sample_rgb_120dpi.bmp': 'BMP',
    'sample_lzw_300dpi.tiff': 'TIFF',
    'sample_rgb.pcx': 'PCX'
  };
  for (const [file, fmt] of Object.entries(cases)) {
    const buf = fs.readFileSync(path.join(FIXTURES, file)).subarray(0, 32);
    assert.strictEqual(detectFormat(buf), fmt, file);
  }
});

console.log('');
console.log(`Итого: ${passed} успешно, ${failed} с ошибками.`);
process.exit(failed ? 1 : 0);
