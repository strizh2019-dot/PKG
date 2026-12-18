'use strict';

const fs = require('fs');

function readAt(fd, offset, length) {
  if (length <= 0 || offset < 0) return Buffer.alloc(0);
  const buf = Buffer.alloc(length);
  const n = fs.readSync(fd, buf, 0, length, offset);
  return n === length ? buf : buf.subarray(0, n);
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function fmtNumber(v) {
  if (!Number.isFinite(v)) return '—';
  return (Math.round(v * 100) / 100).toString().replace('.', ',');
}

function emptyResult() {
  return {
    format: null,
    width: null,
    height: null,
    dpiX: null,
    dpiY: null,
    bitDepth: null,
    depthText: '—',
    compression: '—',
    paletteColors: null,
    notes: [],
    status: 'ok',
    error: null
  };
}

function damaged(message) {
  const r = emptyResult();
  r.status = 'damaged';
  r.error = message || 'Файл повреждён';
  return r;
}

function unsupported(message) {
  const r = emptyResult();
  r.status = 'unsupported';
  r.error = message || 'Формат не поддерживается';
  return r;
}


function jpegSofInfo(marker) {
  const table = {
    0xC0: 'DCT, Хаффман, базовый',
    0xC1: 'DCT, Хаффман, расширенный',
    0xC2: 'DCT, Хаффман, прогрессивный',
    0xC3: 'Без потерь, Хаффман',
    0xC5: 'DCT, Хаффман, дифф. посл.',
    0xC6: 'DCT, Хаффман, прогресс. дифф.',
    0xC7: 'Без потерь, Хаффман, дифф.',
    0xC9: 'DCT, арифметическое, расшир.',
    0xCA: 'DCT, арифметическое, прогресс.',
    0xCB: 'Без потерь, арифметическое',
    0xCD: 'DCT, арифм., дифф. посл.',
    0xCE: 'DCT, арифм., прогресс. дифф.',
    0xCF: 'Без потерь, арифм., дифф.'
  };
  return table[marker] || `DCT (маркер SOF 0x${marker.toString(16).toUpperCase()})`;
}

function isSofMarker(m) {
  return (
    (m >= 0xC0 && m <= 0xC3) ||
    (m >= 0xC5 && m <= 0xC7) ||
    (m >= 0xC9 && m <= 0xCB) ||
    (m >= 0xCD && m <= 0xCF)
  );
}

function parseJpeg(fd, size) {
  const initial = readAt(fd, 0, Math.min(size, 131072));
  if (initial.length < 4 || initial[0] !== 0xFF || initial[1] !== 0xD8) {
    return damaged('Нет сигнатуры JPEG (FF D8)');
  }

  let bufStart = 0;
  let buf = initial;

  function bytesAt(off, len) {
    if (off >= bufStart && off + len <= bufStart + buf.length) {
      return buf.subarray(off - bufStart, off - bufStart + len);
    }
    bufStart = off;
    buf = readAt(fd, off, Math.max(len, 32768));
    return buf.subarray(0, Math.min(len, buf.length));
  }

  let pos = 2;
  let sof = null;
  let jfif = null;
  let exifDpi = null;
  let segmentCount = 0;

  while (pos + 2 <= size && segmentCount < 4096) {
    let b = bytesAt(pos, 1);
    if (b.length < 1) break;
    if (b[0] !== 0xFF) {
      pos++;
      continue;
    }
    while (pos < size) {
      b = bytesAt(pos, 1);
      if (b.length < 1 || b[0] !== 0xFF) break;
      pos++;
    }
    if (pos >= size) break;

    b = bytesAt(pos, 1);
    if (b.length < 1) break;
    const marker = b[0];
    pos++;
    segmentCount++;

    // EOI или начало сжатых данных (SOS)
    if (marker === 0xD9 || marker === 0xDA) break;
    // Маркеры без длины
    if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;

    const lenBuf = bytesAt(pos, 2);
    if (lenBuf.length < 2) return damaged('Обрыв заголовка JPEG');
    const segLen = lenBuf.readUInt16BE(0);
    if (segLen < 2) return damaged('Некорректная длина сегмента JPEG');
    const payloadStart = pos + 2;
    const payloadLen = segLen - 2;

    if (isSofMarker(marker) && !sof) {
      const p = bytesAt(payloadStart, Math.min(payloadLen, 16));
      if (p.length < 6) return damaged('Обрыв кадра SOF');
      const precision = p[0];
      const height = p.readUInt16BE(1);
      const width = p.readUInt16BE(3);
      const components = p[5];
      sof = { marker, precision, width, height, components };
    } else if (marker === 0xE0 && !jfif && payloadLen >= 12) {
      const p = bytesAt(payloadStart, Math.min(payloadLen, 32));
      if (p.length >= 12 && p.subarray(0, 5).toString('latin1') === 'JFIF\0') {
        const units = p[7];
        const xd = p.readUInt16BE(8);
        const yd = p.readUInt16BE(10);
        jfif = { units, xd, yd, major: p[5], minor: p[6] };
      }
    } else if (marker === 0xE1 && !exifDpi && payloadLen > 32) {
      const p = bytesAt(payloadStart, Math.min(payloadLen, 65536));
      if (p.length > 32 && p.subarray(0, 6).toString('latin1') === 'Exif\0\0') {
        exifDpi = parseExifResolution(p.subarray(6));
      }
    }

    pos = payloadStart + payloadLen;
  }

  if (!sof) return damaged('Не найден маркер кадра SOF');
  if (!sof.width || !sof.height) return damaged('Нулевые размеры изображения');

  const r = emptyResult();
  r.format = 'JPEG';
  r.width = sof.width;
  r.height = sof.height;

  if (jfif && jfif.units === 1 && jfif.xd > 0 && jfif.yd > 0) {
    r.dpiX = round2(jfif.xd);
    r.dpiY = round2(jfif.yd);
  } else if (jfif && jfif.units === 2 && jfif.xd > 0 && jfif.yd > 0) {
    r.dpiX = round2(jfif.xd * 2.54);
    r.dpiY = round2(jfif.yd * 2.54);
  } else if (exifDpi) {
    r.dpiX = exifDpi.x;
    r.dpiY = exifDpi.y;
  } else if (jfif && jfif.units === 0) {
    r.notes.push('Плотность в JFIF не задана (только соотношение сторон)');
  }

  r.components = sof.components;
  r.bitsPerSample = sof.precision;
  r.bitDepth = sof.precision * sof.components;

  if (sof.components === 1) {
    r.depthText = `${sof.precision} бит (оттенки серого)`;
  } else if (sof.components === 3) {
    r.depthText = `${r.bitDepth} бит (${sof.precision}×3, YCbCr/RGB)`;
  } else if (sof.components === 4) {
    r.depthText = `${r.bitDepth} бит (${sof.precision}×4, CMYK/YCCK)`;
  } else {
    r.depthText = `${r.bitDepth} бит (${sof.precision}×${sof.components})`;
  }

  r.compression = jpegSofInfo(sof.marker);
  if (sof.marker === 0xC2) r.notes.push('Прогрессивное кодирование');
  if (sof.marker === 0xC0) r.notes.push('Базовый (sequential) JPEG');
  if (jfif) r.notes.push(`JFIF ${jfif.major}.${jfif.minor}`);

  return r;
}

const TIFF_TYPE_SIZE = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4
};

const TIFF_TAGS_OF_INTEREST = new Set([256, 257, 258, 259, 262, 277, 282, 283, 296, 320]);

function tiffDecodeValues(bytes, type, count, le) {
  const out = [];
  if (type === 3) {
    for (let i = 0; i < count; i++) out.push(le ? bytes.readUInt16LE(i * 2) : bytes.readUInt16BE(i * 2));
  } else if (type === 4) {
    for (let i = 0; i < count; i++) out.push(le ? bytes.readUInt32LE(i * 4) : bytes.readUInt32BE(i * 4));
  } else if (type === 5) {
    for (let i = 0; i < count; i++) {
      const n = le ? bytes.readUInt32LE(i * 8) : bytes.readUInt32BE(i * 8);
      const d = le ? bytes.readUInt32LE(i * 8 + 4) : bytes.readUInt32BE(i * 8 + 4);
      out.push(d === 0 ? 0 : n / d);
    }
  } else if (type === 1 || type === 6 || type === 7) {
    for (let i = 0; i < count; i++) out.push(type === 6 ? bytes.readInt8(i) : bytes.readUInt8(i));
  } else if (type === 8) {
    for (let i = 0; i < count; i++) out.push(le ? bytes.readInt16LE(i * 2) : bytes.readInt16BE(i * 2));
  } else if (type === 9) {
    for (let i = 0; i < count; i++) out.push(le ? bytes.readInt32LE(i * 4) : bytes.readInt32BE(i * 4));
  } else if (type === 10) {
    for (let i = 0; i < count; i++) {
      const n = le ? bytes.readInt32LE(i * 8) : bytes.readInt32BE(i * 8);
      const d = le ? bytes.readInt32LE(i * 8 + 4) : bytes.readInt32BE(i * 8 + 4);
      out.push(d === 0 ? 0 : n / d);
    }
  } else if (type === 2) {
    out.push(bytes.toString('latin1').replace(/\0+$/, ''));
  } else {
    for (let i = 0; i < Math.min(count, bytes.length); i++) out.push(bytes[i]);
  }
  return out;
}
function readTiffTags(read, fileSize) {
  const h = read(0, 8);
  if (h.length < 8) return { ok: false, damaged: true, error: 'Обрыв заголовка TIFF' };

  let le;
  if (h[0] === 0x49 && h[1] === 0x49) le = true;
  else if (h[0] === 0x4D && h[1] === 0x4D) le = false;
  else return { ok: false, notTiff: true };

  const magic = le ? h.readUInt16LE(2) : h.readUInt16BE(2);
  if (magic !== 42) return { ok: false, notTiff: true };

  const ifdOffset = le ? h.readUInt32LE(4) : h.readUInt32BE(4);
  if (ifdOffset + 2 > fileSize) return { ok: false, damaged: true, error: 'Смещение IFD за пределами файла' };

  const cntBuf = read(ifdOffset, 2);
  if (cntBuf.length < 2) return { ok: false, damaged: true, error: 'Не читается IFD' };
  const nEntries = le ? cntBuf.readUInt16LE(0) : cntBuf.readUInt16BE(0);
  if (nEntries < 1 || ifdOffset + 2 + nEntries * 12 > fileSize) {
    return { ok: false, damaged: true, error: 'Некорректная таблица IFD' };
  }

  const entries = read(ifdOffset + 2, nEntries * 12);
  if (entries.length < nEntries * 12) return { ok: false, damaged: true, error: 'Обрыв таблицы IFD' };

  const tags = {};
  for (let i = 0; i < nEntries; i++) {
    const base = i * 12;
    const tag = le ? entries.readUInt16LE(base) : entries.readUInt16BE(base);
    if (!TIFF_TAGS_OF_INTEREST.has(tag)) continue;
    const type = le ? entries.readUInt16LE(base + 2) : entries.readUInt16BE(base + 2);
    const count = le ? entries.readUInt32LE(base + 4) : entries.readUInt32BE(base + 4);
    if (!TIFF_TYPE_SIZE[type] || count === 0 || count > 1000000) continue;
    const total = TIFF_TYPE_SIZE[type] * count;
    let valueBytes;
    if (total <= 4) {
      valueBytes = entries.subarray(base + 8, base + 8 + total);
    } else {
      const off = le ? entries.readUInt32LE(base + 8) : entries.readUInt32BE(base + 8);
      if (off + total > fileSize) continue;
      valueBytes = read(off, total);
      if (valueBytes.length < total) continue;
    }
    tags[tag] = { type, count, values: tiffDecodeValues(valueBytes, type, count, le) };
  }

  return { ok: true, le, tags };
}

function tiffFirst(tags, tag) {
  const t = tags[tag];
  if (!t || !t.values || !t.values.length) return null;
  return t.values[0];
}

function tiffCompressionName(code) {
  const map = {
    1: 'Без сжатия',
    2: 'CCITT 1D (RLE)',
    3: 'CCITT Group 3',
    4: 'CCITT Group 4',
    5: 'LZW',
    6: 'JPEG (устаревший)',
    7: 'JPEG (DCT)',
    8: 'Deflate (zlib)',
    9: 'PackBits (JBIG?)',
    32773: 'PackBits',
    32946: 'Deflate',
    34892: 'WebP',
    34925: 'LZMA',
    34926: 'Zstd'
  };
  return map[code] || `Тип ${code}`;
}

function tiffPhotometricName(code) {
  const map = {
    0: 'WhiteIsZero',
    1: 'BlackIsZero',
    2: 'RGB',
    3: 'Palette',
    4: 'Mask',
    5: 'CMYK',
    6: 'YCbCr',
    8: 'CIE L*a*b*',
    9: 'ICC Lab',
    10: 'ITU Lab'
  };
  return map[code] || null;
}

function resolutionFromTiffTags(tags) {
  const xr = tiffFirst(tags, 282);
  const yr = tiffFirst(tags, 283);
  const unit = tiffFirst(tags, 296);
  if (xr == null || yr == null || xr <= 0 || yr <= 0) return null;
  // 1 — нет единиц, 2 — дюймы, 3 — сантиметры
  if (unit === 1) return null;
  const k = unit === 3 ? 2.54 : 1;
  return { x: round2(xr * k), y: round2(yr * k) };
}

function parseExifResolution(buf) {
  const res = readTiffTags((off, len) => {
    if (off < 0 || off + len > buf.length) return Buffer.alloc(0);
    return buf.subarray(off, off + len);
  }, buf.length);
  if (!res.ok) return null;
  return resolutionFromTiffTags(res.tags);
}

function parseTiff(fd, size) {
  const res = readTiffTags((off, len) => {
    if (off < 0 || off + len > size) return Buffer.alloc(0);
    return readAt(fd, off, len);
  }, size);

  if (!res.ok) {
    if (res.notTiff) return damaged('Нет сигнатуры TIFF (II* или MM*)');
    return damaged(res.error || 'Повреждённый TIFF');
  }

  const tags = res.tags;
  const width = tiffFirst(tags, 256);
  const height = tiffFirst(tags, 257);
  if (!width || !height) return damaged('В TIFF не найдены размеры изображения');

  const r = emptyResult();
  r.format = 'TIFF';
  r.width = width;
  r.height = height;
  r.byteOrder = res.le ? 'little-endian (II)' : 'big-endian (MM)';

  const samples = tiffFirst(tags, 277) || 1;
  let bits = tags[258] ? tags[258].values.slice() : [1];
  if (bits.length === 1 && samples > 1) bits = new Array(samples).fill(bits[0]);
  if (!bits.length) bits = [1];
  const bitDepth = bits.reduce((a, b) => a + (Number(b) || 0), 0);

  const compressionCode = tiffFirst(tags, 259) || 1;
  const photo = tiffFirst(tags, 262);
  const model = tiffPhotometricName(photo) || (samples === 1 ? 'оттенки серого' : samples === 3 ? 'RGB' : `${samples} канала`);

  r.components = samples;
  r.bitsPerSample = bits;
  r.bitDepth = bitDepth;
  if (photo === 3) {
    const cm = tags[320];
    r.paletteColors = cm && cm.count ? Math.floor(cm.count / 3) : null;
    r.depthText = `${bitDepth} бит (палитра${r.paletteColors ? ' ' + r.paletteColors : ''})`;
  } else if (bits.length > 1) {
    r.depthText = `${bitDepth} бит (${bits.join('+')})`;
  } else {
    r.depthText = `${bitDepth} бит (${model})`;
  }
  r.compression = tiffCompressionName(compressionCode);
  r.notes.push(`Порядок байтов: ${res.le ? 'II (LE)' : 'MM (BE)'}`);
  if (model) r.notes.push(`Фотометрия: ${model}`);

  const dpi = resolutionFromTiffTags(tags);
  if (dpi) {
    r.dpiX = dpi.x;
    r.dpiY = dpi.y;
  }
  return r;
}

function parsePng(fd, size) {
  const head = readAt(fd, 0, Math.min(size, 131072));
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  if (head.length < 33 || !head.subarray(0, 8).equals(sig)) {
    return damaged('Нет сигнатуры PNG');
  }

  const r = emptyResult();
  r.format = 'PNG';

  const ihdrLen = head.readUInt32BE(8);
  const ihdrType = head.subarray(12, 16).toString('latin1');
  if (ihdrType !== 'IHDR' || ihdrLen !== 13) return damaged('Первый чанк не IHDR');

  r.width = head.readUInt32BE(16);
  r.height = head.readUInt32BE(20);
  if (!r.width || !r.height) return damaged('Нулевые размеры PNG');

  const bitDepth = head[24];
  const colorType = head[25];
  const compression = head[26];
  const filterMethod = head[27];
  const interlace = head[28];

  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const typeNames = {
    0: 'оттенки серого',
    2: 'RGB',
    3: 'индексированный',
    4: 'серый + альфа',
    6: 'RGBA'
  };
  if (!(colorType in channelsByType)) return damaged('Некорректный тип цвета PNG');
  const channels = channelsByType[colorType];
  const bpp = bitDepth * channels;

  r.components = channels;
  r.bitsPerSample = bitDepth;
  r.bitDepth = bpp;
  r.colorType = typeNames[colorType];
  r.interlaced = interlace === 1;
  r.compression = compression === 0 ? 'DEFLATE (zlib)' : `Метод ${compression}`;
  if (compression !== 0) r.notes.push('Нестандартный метод сжатия PNG');

  r.depthText = colorType === 3
    ? `${bitDepth} бит (индекс, палитра)`
    : (channels > 1 ? `${bpp} бит (${bitDepth}×${channels}, ${typeNames[colorType]})` : `${bpp} бит (${typeNames[colorType]})`);

  let off = 8;
  let sawIend = false;
  let chunkGuard = 0;
  let paletteEntries = null;
  while (off + 12 <= size && chunkGuard < 200000) {
    chunkGuard++;
    let hdr;
    if (off >= 0 && off + 8 <= head.length) {
      hdr = head.subarray(off, off + 8);
    } else {
      hdr = readAt(fd, off, 8);
      if (hdr.length < 8) break;
    }
    const len = hdr.readUInt32BE(0);
    const type = hdr.subarray(4, 8).toString('latin1');
    const dataStart = off + 8;

    if (type === 'pHYs') {
      let data;
      if (dataStart + 9 <= head.length) data = head.subarray(dataStart, dataStart + 9);
      else data = readAt(fd, dataStart, 9);
      if (data.length >= 9) {
        const ppuX = data.readUInt32BE(0);
        const ppuY = data.readUInt32BE(4);
        const unit = data[8];
        if (unit === 1 && ppuX > 0 && ppuY > 0) {
          r.dpiX = round2(ppuX * 0.0254);
          r.dpiY = round2(ppuY * 0.0254);
        } else {
          r.notes.push('pHYs: указано только соотношение сторон');
        }
      }
    } else if (type === 'PLTE') {
      paletteEntries = Math.floor(len / 3);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }

    if (len > 0x7FFFFFFF) return damaged('Некорректная длина чанка PNG');
    const next = dataStart + len + 4; 
    if (next > size) return damaged('Файл PNG обрезан');
    if (next <= off) break;
    off = next;
  }

  if (!sawIend) return damaged('Не найден завершающий чанк IEND');
  if (paletteEntries != null) {
    r.paletteColors = paletteEntries;
    if (colorType === 3) r.depthText = `${bitDepth} бит (индекс, палитра ${paletteEntries})`;
  }
  if (colorType === 3 && paletteEntries == null) {
    r.notes.push('Нет чанка PLTE');
  }
  if (r.interlaced) r.notes.push('Чересстрочный (Adam7)');
  r.notes.push(`Фильтрация: метод ${filterMethod}`);

  return r;
}

function parseGif(fd, size) {
  const head = readAt(fd, 0, Math.min(size, 4096));
  if (head.length < 13) return damaged('Файл GIF слишком короткий');
  const sig = head.subarray(0, 6).toString('latin1');
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return damaged('Нет сигнатуры GIF');

  const r = emptyResult();
  r.format = 'GIF';
  r.version = sig;
  r.width = head.readUInt16LE(6);
  r.height = head.readUInt16LE(8);
  if (!r.width || !r.height) return damaged('Нулевые размеры GIF');

  const packed = head[10];
  const gctFlag = (packed & 0x80) !== 0;
  const colorRes = ((packed >> 4) & 0x07) + 1;
  const gctBits = (packed & 0x07) + 1;
  const gctColors = 1 << gctBits;

  let bits = gctBits;
  let paletteColors = gctFlag ? gctColors : null;
  let paletteSource = gctFlag ? 'глобальная' : 'локальная';

  if (!gctFlag) {
    let off = 13;
    let guard = 0;
    while (off + 10 < head.length && guard++ < 1000) {
      const b = head[off];
      if (b === 0x21) { 
        off += 2;
        while (off < head.length) {
          const blockLen = head[off];
          off += 1 + blockLen;
          if (blockLen === 0) break;
        }
      } else if (b === 0x2C) { 
        if (off + 10 <= head.length) {
          const p = head[off + 9];
          if (p & 0x80) {
            const lctBits = (p & 0x07) + 1;
            bits = lctBits;
            paletteColors = 1 << lctBits;
            paletteSource = 'локальная';
          }
        }
        break;
      } else if (b === 0x3B) {
        break;
      } else {
        off++;
      }
    }
  }

  r.bitDepth = bits;
  r.components = 1;
  r.bitsPerSample = bits;
  r.paletteColors = paletteColors;
  r.depthText = paletteColors
    ? `${bits} бит (палитра ${paletteColors}, ${paletteSource})`
    : `${bits} бит (индекс)`;
  r.compression = 'LZW';
  r.colorResolution = colorRes;
  r.notes.push(`Версия: ${sig}`);
  r.notes.push('Разрешение (dpi) в формате GIF не задаётся');
  if (head.length >= 14) {
    const aspect = head[12];
    if (aspect) r.notes.push(`Соотношение пикселей: ${round2((aspect + 15) / 64)}`);
  }

  return r;
}


function parseBmp(fd, size) {
  const head = readAt(fd, 0, Math.min(size, 4096));
  if (head.length < 26 || head[0] !== 0x42 || head[1] !== 0x4D) {
    return damaged('Нет сигнатуры BMP (BM)');
  }

  const r = emptyResult();
  r.format = 'BMP';

  const declaredSize = head.readUInt32LE(2);
  const pixelOffset = head.readUInt32LE(10);
  const dibSize = head.readUInt32LE(14);

  let width, height, planes, bpp, compression, xppm = 0, yppm = 0, clrUsed = 0, topDown = false;

  if (dibSize === 12) { 
    if (head.length < 26) return damaged('Обрыв заголовка BMP');
    width = head.readUInt16LE(18);
    height = head.readUInt16LE(20);
    planes = head.readUInt16LE(22);
    bpp = head.readUInt16LE(24);
    compression = 0;
  } else if (dibSize >= 40) {
    if (head.length < 54) return damaged('Обрыв заголовка BMP');
    width = head.readInt32LE(18);
    const rawHeight = head.readInt32LE(22);
    if (rawHeight < 0) { topDown = true; height = -rawHeight; } else height = rawHeight;
    planes = head.readUInt16LE(26);
    bpp = head.readUInt16LE(28);
    compression = head.readUInt32LE(30);
    xppm = head.readInt32LE(38);
    yppm = head.readInt32LE(42);
    clrUsed = head.readUInt32LE(46);
  } else {
    return damaged(`Неизвестный размер DIB-заголовка (${dibSize})`);
  }

  if (dibSize >= 16 && head.length >= 18) {
    // Возможен OS/2 BITMAPINFOHEADER2 (64 байта) — поля 12..15 уже разобраны как > 40.
  }

  if (!width || !height) return damaged('Нулевые размеры BMP');
  if (declaredSize && declaredSize > size) return damaged('Размер файла BMP меньше заявленного');
  if (pixelOffset && pixelOffset > size) return damaged('Смещение пиксельных данных за пределами файла');

  r.width = width;
  r.height = height;
  r.bitDepth = bpp;
  r.components = bpp >= 24 ? 3 : (bpp >= 16 ? 3 : 1);
  r.bitsPerSample = bpp;
  r.compressionCode = compression;
  r.dibHeaderSize = dibSize;
  r.topDown = topDown;

  const compNames = {
    0: 'Без сжатия (BI_RGB)',
    1: 'RLE8 (BI_RLE8)',
    2: 'RLE4 (BI_RLE4)',
    3: 'BI_BITFIELDS (без RLE)',
    4: 'BI_JPEG',
    5: 'BI_PNG',
    6: 'BI_ALPHABITFIELDS (без RLE)',
    11: 'CM_CMYK'
  };
  r.compression = compNames[compression] || `Код ${compression}`;

  const paletteColors = (bpp <= 8) ? (clrUsed || (1 << bpp)) : null;
  r.paletteColors = paletteColors;

  if (bpp <= 8) {
    r.depthText = `${bpp} бит (палитра ${paletteColors})`;
  } else if (bpp === 16) {
    r.depthText = '16 бит (RGB555/RGB565)';
  } else {
    r.depthText = `${bpp} бит`;
  }

  if (xppm > 0 || yppm > 0) {
    r.dpiX = xppm > 0 ? round2(xppm * 0.0254) : null;
    r.dpiY = yppm > 0 ? round2(yppm * 0.0254) : null;
  }

  const headerNames = { 12: 'BITMAPCOREHEADER', 40: 'BITMAPINFOHEADER', 52: 'BITMAPV2INFOHEADER', 56: 'BITMAPV3INFOHEADER', 108: 'BITMAPV4HEADER', 124: 'BITMAPV5HEADER' };
  r.notes.push(`DIB-заголовок: ${headerNames[dibSize] || dibSize + ' байт'}`);
  if (topDown) r.notes.push('Верхняя строка хранится первой (height < 0)');
  if (paletteColors && bpp <= 8) r.notes.push(`Используется палитра из ${paletteColors} цветов`);

  return r;
}
function parsePcx(fd, size) {
  const head = readAt(fd, 0, Math.min(size, 128));
  if (head.length < 128 || head[0] !== 0x0A) return damaged('Нет сигнатуры PCX (0x0A)');

  const r = emptyResult();
  r.format = 'PCX';
  const version = head[1];
  const encoding = head[2];
  const bitsPerPixel = head[3];
  const xMin = head.readUInt16LE(4);
  const yMin = head.readUInt16LE(6);
  const xMax = head.readUInt16LE(8);
  const yMax = head.readUInt16LE(10);
  const hres = head.readUInt16LE(12);
  const vres = head.readUInt16LE(14);
  const nPlanes = head[65];
  const bytesPerLine = head.readUInt16LE(66);
  const paletteInfo = head.readUInt16LE(68);

  const width = xMax - xMin + 1;
  const height = yMax - yMin + 1;
  if (width <= 0 || height <= 0) return damaged('Некорректные размеры PCX');

  const bpp = bitsPerPixel * nPlanes;
  r.width = width;
  r.height = height;
  r.bitDepth = bpp;
  r.components = nPlanes;
  r.bitsPerSample = bitsPerPixel;
  r.compression = encoding === 1 ? 'RLE' : 'Без сжатия';
  r.version = version;
  r.planes = nPlanes;
  r.bitsPerPlane = bitsPerPixel;
  r.encoding = encoding;

  let paletteColors = null;
  if (version === 5 && bitsPerPixel === 8 && nPlanes === 1) {
    paletteColors = 256; 
  } else if (bitsPerPixel <= 4 && nPlanes === 1) {
    paletteColors = 1 << bitsPerPixel;
  } else if (nPlanes === 4 && bitsPerPixel === 1) {
    paletteColors = 16;
  }
  r.paletteColors = paletteColors;

  if (nPlanes > 1) {
    r.depthText = `${bpp} бит (${bitsPerPixel}×${nPlanes} плоскости)`;
  } else if (paletteColors) {
    r.depthText = `${bpp} бит (палитра ${paletteColors})`;
  } else {
    r.depthText = `${bpp} бит`;
  }

  if (hres > 0) r.dpiX = round2(hres);
  if (vres > 0) r.dpiY = round2(vres);

  const versionNames = {
    0: 'Paintbrush 2.5',
    2: '2.8 с палитрой',
    3: '2.8 без палитры',
    4: 'PC Paintbrush for Windows',
    5: '3.0+ (TrueColor)'
  };
  r.notes.push(`Версия: ${version} (${versionNames[version] || 'неизвестная'})`);
  r.notes.push(`Строка: ${bytesPerLine} байт, planes=${nPlanes}, bpp=${bitsPerPixel}, paletteInfo=${paletteInfo}`);
  if (encoding !== 0 && encoding !== 1) r.notes.push(`Нестандартный encoding=${encoding}`);

  return r;
}


function detectFormat(head) {
  if (!head || head.length < 2) return null;
  if (head[0] === 0xFF && head[1] === 0xD8) return 'JPEG';
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47) return 'PNG';
  if (head.length >= 6) {
    const sig6 = head.subarray(0, 6).toString('latin1');
    if (sig6 === 'GIF87a' || sig6 === 'GIF89a') return 'GIF';
  }
  if (head[0] === 0x42 && head[1] === 0x4D) return 'BMP';
  if (head.length >= 4 && ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2A && head[3] === 0x00) ||
                           (head[0] === 0x4D && head[1] === 0x4D && head[2] === 0x00 && head[3] === 0x2A))) return 'TIFF';
  if (head[0] === 0x0A) return 'PCX';
  return null;
}

function parseImageFile(filePath, size) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    if (size == null) {
      const st = fs.fstatSync(fd);
      size = st.size;
    }
    if (!size || size < 4) return damaged('Файл пуст или слишком мал');

    const head = readAt(fd, 0, Math.min(size, 32));
    const format = detectFormat(head);
    if (!format) {
      const r = unsupported('Формат не распознан по сигнатуре');
      r.format = null;
      return r;
    }

    let res;
    switch (format) {
      case 'JPEG': res = parseJpeg(fd, size); break;
      case 'PNG': res = parsePng(fd, size); break;
      case 'GIF': res = parseGif(fd, size); break;
      case 'BMP': res = parseBmp(fd, size); break;
      case 'TIFF': res = parseTiff(fd, size); break;
      case 'PCX': res = parsePcx(fd, size); break;
      default: res = unsupported('Формат не поддерживается');
    }
    if (res && !res.format) res.format = format;
    return res;
  } catch (e) {
    return damaged(`Ошибка чтения: ${e.code || e.message}`);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) { /* ignore */ }
    }
  }
}

module.exports = { parseImageFile, detectFormat, readAt, round2, fmtNumber };
