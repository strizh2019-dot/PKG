'use strict';

const METHODS = ['hist', 'linear', 'equalize-rgb', 'equalize-hsv', 'point', 'line', 'edge'];

function num(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return n < min ? min : n > max ? max : n;
}

function max3(r, g, b) {
  return r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
}

function toV(data, n) {
  const out = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) out[i] = max3(data[p], data[p + 1], data[p + 2]);
  return out;
}

function toGray(data, n) {
  const out = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
  }
  return out;
}

function histogram(values) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i]]++;
  return hist;
}

function statsFromHistogram(hist) {
  let total = 0;
  let sum = 0;
  let sum2 = 0;
  let min = 255;
  let max = 0;
  let levels = 0;
  let mode = 0;
  let modeCount = 0;
  for (let v = 0; v < 256; v++) {
    const c = hist[v];
    if (!c) continue;
    levels++;
    if (v < min) min = v;
    if (v > max) max = v;
    total += c;
    sum += c * v;
    sum2 += c * v * v;
    if (c > modeCount) {
      modeCount = c;
      mode = v;
    }
  }
  if (!total) return { min: 0, max: 0, mean: 0, std: 0, median: 0, levels: 0, entropy: 0, mode: 0 };
  const mean = sum / total;
  const variance = Math.max(0, sum2 / total - mean * mean);
  let acc = 0;
  let median = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc * 2 >= total) {
      median = v;
      break;
    }
  }
  let entropy = 0;
  for (let v = 0; v < 256; v++) {
    if (!hist[v]) continue;
    const p = hist[v] / total;
    entropy -= p * Math.log2(p);
  }
  return { min, max, mean, std: Math.sqrt(variance), median, levels, entropy, mode };
}

function analyze(image) {
  const n = image.width * image.height;
  const d = image.data;
  let color = false;
  for (let p = 0; p < d.length; p += 4) {
    if (d[p] !== d[p + 1] || d[p + 1] !== d[p + 2]) {
      color = true;
      break;
    }
  }
  const hv = new Uint32Array(256);
  if (!color) {
    for (let p = 0; p < d.length; p += 4) hv[d[p]]++;
    return { color: false, hist: { v: Array.from(hv) }, stats: statsFromHistogram(hv) };
  }
  const hr = new Uint32Array(256);
  const hg = new Uint32Array(256);
  const hb = new Uint32Array(256);
  for (let p = 0; p < d.length; p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    hr[r]++;
    hg[g]++;
    hb[b]++;
    hv[max3(r, g, b)]++;
  }
  return {
    color: true,
    hist: { r: Array.from(hr), g: Array.from(hg), b: Array.from(hb), v: Array.from(hv) },
    stats: statsFromHistogram(hv)
  };
}

function linearContrast(image, opts) {
  const w = image.width;
  const h = image.height;
  const n = w * h;
  const d = image.data;
  let black = Math.round(num(opts && opts.black, 0, 254, 0));
  let white = Math.round(num(opts && opts.white, 1, 255, 255));
  if (white <= black) white = Math.min(255, black + 1);
  const scale = 255 / (white - black);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = v <= black ? 0 : v >= white ? 255 : Math.round((v - black) * scale);
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const v = max3(r, g, b);
    const nv = lut[v];
    let nr;
    let ng;
    let nb;
    if (nv === v) {
      nr = r;
      ng = g;
      nb = b;
    } else if (v === 0 || nv === 0) {
      nr = 0;
      ng = 0;
      nb = 0;
    } else {
      const k = nv / v;
      nr = Math.min(255, Math.round(r * k));
      ng = Math.min(255, Math.round(g * k));
      nb = Math.min(255, Math.round(b * k));
    }
    out[p] = nr;
    out[p + 1] = ng;
    out[p + 2] = nb;
    out[p + 3] = 255;
  }
  return {
    image: { width: w, height: h, data: out },
    info: { kind: 'linear', black, white, scale }
  };
}

function equalizeLut(hist, total) {
  const lut = new Uint8ClampedArray(256);
  let cdf = 0;
  for (let v = 0; v < 256; v++) {
    cdf += hist[v];
    lut[v] = total > 0 ? Math.round(255 * cdf / total) : 0;
  }
  return lut;
}

function equalizeRGB(image) {
  const w = image.width;
  const h = image.height;
  const n = w * h;
  const d = image.data;
  const hr = new Uint32Array(256);
  const hg = new Uint32Array(256);
  const hb = new Uint32Array(256);
  for (let p = 0; p < d.length; p += 4) {
    hr[d[p]]++;
    hg[d[p + 1]]++;
    hb[d[p + 2]]++;
  }
  const lr = equalizeLut(hr, n);
  const lg = equalizeLut(hg, n);
  const lb = equalizeLut(hb, n);
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < d.length; p += 4) {
    out[p] = lr[d[p]];
    out[p + 1] = lg[d[p + 1]];
    out[p + 2] = lb[d[p + 2]];
    out[p + 3] = 255;
  }
  return {
    image: { width: w, height: h, data: out },
    info: { kind: 'equalize-rgb' }
  };
}

function equalizeHSV(image) {
  const w = image.width;
  const h = image.height;
  const n = w * h;
  const d = image.data;
  const hv = new Uint32Array(256);
  for (let p = 0; p < d.length; p += 4) hv[max3(d[p], d[p + 1], d[p + 2])]++;
  const lut = equalizeLut(hv, n);
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < d.length; p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const v = max3(r, g, b);
    const nv = lut[v];
    let nr;
    let ng;
    let nb;
    if (nv === v) {
      nr = r;
      ng = g;
      nb = b;
    } else if (v === 0 || nv === 0) {
      nr = 0;
      ng = 0;
      nb = 0;
    } else {
      const k = nv / v;
      nr = Math.min(255, Math.round(r * k));
      ng = Math.min(255, Math.round(g * k));
      nb = Math.min(255, Math.round(b * k));
    }
    out[p] = nr;
    out[p + 1] = ng;
    out[p + 2] = nb;
    out[p + 3] = 255;
  }
  return {
    image: { width: w, height: h, data: out },
    info: { kind: 'equalize-hsv' }
  };
}

function detectPoints(image, opts) {
  const w = image.width;
  const h = image.height;
  const n = w * h;
  const T = Math.round(num(opts && opts.threshold, 0, 1500, 250));
  const gray = toGray(image.data, n);
  const out = new Uint8ClampedArray(n * 4);
  let count = 0;
  for (let y = 0; y < h; y++) {
    const y0 = (y > 0 ? y - 1 : 0) * w;
    const y1 = (y + 1 < h ? y + 1 : h - 1) * w;
    const yc = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < w ? x + 1 : w - 1;
      const z1 = gray[y0 + x0];
      const z2 = gray[y0 + x];
      const z3 = gray[y0 + x1];
      const z4 = gray[yc + x0];
      const z5 = gray[yc + x];
      const z6 = gray[yc + x1];
      const z7 = gray[y1 + x0];
      const z8 = gray[y1 + x];
      const z9 = gray[y1 + x1];
      const r = 8 * z5 - z1 - z2 - z3 - z4 - z6 - z7 - z8 - z9;
      const hit = Math.abs(r) > T;
      const val = hit ? 255 : 0;
      const p = (yc + x) * 4;
      out[p] = val;
      out[p + 1] = val;
      out[p + 2] = val;
      out[p + 3] = 255;
      if (hit) count++;
    }
  }
  return {
    image: { width: w, height: h, data: out },
    info: { kind: 'point', threshold: T, count, percent: n ? 100 * count / n : 0 }
  };
}

function detectLines(image, opts) {
  const w = image.width;
  const h = image.height;
  const n = w * h;
  const T = Math.round(num(opts && opts.threshold, 0, 1500, 500));
  const requested = opts && opts.direction;
  const dir = ['all', 'h', 'v', 'd45', 'd135'].includes(requested) ? requested : 'all';
  const gray = toGray(image.data, n);
  const out = new Uint8ClampedArray(n * 4);
  const byDir = { h: 0, v: 0, d45: 0, d135: 0 };
  let count = 0;
  for (let y = 0; y < h; y++) {
    const y0 = (y > 0 ? y - 1 : 0) * w;
    const y1 = (y + 1 < h ? y + 1 : h - 1) * w;
    const yc = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < w ? x + 1 : w - 1;
      const z1 = gray[y0 + x0];
      const z2 = gray[y0 + x];
      const z3 = gray[y0 + x1];
      const z4 = gray[yc + x0];
      const z5 = gray[yc + x];
      const z6 = gray[yc + x1];
      const z7 = gray[y1 + x0];
      const z8 = gray[y1 + x];
      const z9 = gray[y1 + x1];
      const rh = 2 * (z4 + z5 + z6) - (z1 + z2 + z3) - (z7 + z8 + z9);
      const rv = 2 * (z2 + z5 + z8) - (z1 + z4 + z7) - (z3 + z6 + z9);
      const r45 = 2 * (z3 + z5 + z7) - (z1 + z2 + z4) - (z6 + z8 + z9);
      const r135 = 2 * (z1 + z5 + z9) - (z2 + z3 + z6) - (z4 + z7 + z8);
      let hit = false;
      let win = '';
      if (dir === 'all') {
        let best = Math.abs(rh);
        let key = 'h';
        if (Math.abs(rv) > best) {
          best = Math.abs(rv);
          key = 'v';
        }
        if (Math.abs(r45) > best) {
          best = Math.abs(r45);
          key = 'd45';
        }
        if (Math.abs(r135) > best) {
          best = Math.abs(r135);
          key = 'd135';
        }
        if (best > T) {
          hit = true;
          win = key;
        }
      } else {
        const value = dir === 'h' ? rh : dir === 'v' ? rv : dir === 'd45' ? r45 : r135;
        if (Math.abs(value) > T) {
          hit = true;
          win = dir;
        }
      }
      const val = hit ? 255 : 0;
      const p = (yc + x) * 4;
      out[p] = val;
      out[p + 1] = val;
      out[p + 2] = val;
      out[p + 3] = 255;
      if (hit) {
        count++;
        byDir[win]++;
      }
    }
  }
  return {
    image: { width: w, height: h, data: out },
    info: { kind: 'line', threshold: T, direction: dir, count, percent: n ? 100 * count / n : 0, byDir }
  };
}

function detectEdges(image, opts) {
  const w = image.width;
  const h = image.height;
  const n = w * h;
  const requestedOp = opts && opts.operator;
  const operator = ['roberts', 'prewitt', 'sobel'].includes(requestedOp) ? requestedOp : 'sobel';
  const mode = opts && opts.mode === 'gradient' ? 'gradient' : 'binary';
  const T = Math.round(num(opts && opts.threshold, 0, 1500, 160));
  const gray = toGray(image.data, n);
  const mag = new Float32Array(n);
  let maxMag = 0;
  for (let y = 0; y < h; y++) {
    const y0 = (y > 0 ? y - 1 : 0) * w;
    const y1 = (y + 1 < h ? y + 1 : h - 1) * w;
    const yc = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < w ? x + 1 : w - 1;
      let gx;
      let gy;
      if (operator === 'roberts') {
        const a = gray[yc + x];
        const b = gray[yc + x1];
        const c = gray[y1 + x];
        const d = gray[y1 + x1];
        gx = a - d;
        gy = b - c;
      } else {
        const z1 = gray[y0 + x0];
        const z2 = gray[y0 + x];
        const z3 = gray[y0 + x1];
        const z4 = gray[yc + x0];
        const z6 = gray[yc + x1];
        const z7 = gray[y1 + x0];
        const z8 = gray[y1 + x];
        const z9 = gray[y1 + x1];
        if (operator === 'sobel') {
          gx = z3 + 2 * z6 + z9 - z1 - 2 * z4 - z7;
          gy = z7 + 2 * z8 + z9 - z1 - 2 * z2 - z3;
        } else {
          gx = z3 + z6 + z9 - z1 - z4 - z7;
          gy = z7 + z8 + z9 - z1 - z2 - z3;
        }
      }
      const m = Math.sqrt(gx * gx + gy * gy);
      mag[yc + x] = m;
      if (m > maxMag) maxMag = m;
    }
  }
  const out = new Uint8ClampedArray(n * 4);
  let count = 0;
  for (let idx = 0; idx < n; idx++) {
    const m = mag[idx];
    let val;
    if (mode === 'binary') {
      const hit = m > T;
      val = hit ? 255 : 0;
      if (hit) count++;
    } else {
      val = maxMag > 0 ? Math.round(255 * m / maxMag) : 0;
    }
    const p = idx * 4;
    out[p] = val;
    out[p + 1] = val;
    out[p + 2] = val;
    out[p + 3] = 255;
  }
  return {
    image: { width: w, height: h, data: out },
    info: {
      kind: 'edge',
      operator,
      mode,
      threshold: T,
      count,
      percent: n ? 100 * count / n : 0,
      maxMag
    }
  };
}

function applyMethod(image, method, params) {
  const w = image.width;
  const h = image.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
    throw new Error('Некорректный размер изображения');
  }
  if (!image.data || image.data.length !== w * h * 4) {
    throw new Error('Некорректный размер буфера пикселей');
  }
  const p = params || {};
  let res;
  switch (method) {
    case 'hist':
      res = { image: { width: w, height: h, data: new Uint8ClampedArray(image.data) }, info: { kind: 'hist' } };
      break;
    case 'linear':
      res = linearContrast(image, p);
      break;
    case 'equalize-rgb':
      res = equalizeRGB(image, p);
      break;
    case 'equalize-hsv':
      res = equalizeHSV(image, p);
      break;
    case 'point':
      res = detectPoints(image, p);
      break;
    case 'line':
      res = detectLines(image, p);
      break;
    case 'edge':
      res = detectEdges(image, p);
      break;
    default:
      throw new Error('Неизвестный метод: ' + method);
  }
  res.method = method;
  res.before = analyze(image);
  res.after = analyze(res.image);
  return res;
}

module.exports = {
  METHODS,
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
};
