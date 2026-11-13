// Pure image functions for turning "fake" pixel art (big soft blocks) into true-resolution pixels.
// An image here is { data: Uint8ClampedArray (RGBA), width, height } — same shape as ImageData.

const luma = (d, i) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;

/** Edge strength per column (axis 'x') or per row (axis 'y'), ignoring transparent pixels. */
function edgeProfile(img, axis) {
  const { data, width: w, height: h } = img, n = axis === 'x' ? w : h, out = new Float32Array(n);
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = (y * w + x) * 4, j = axis === 'x' ? i + 4 : i + w * 4;
    if (data[i + 3] < 128 || data[j + 3] < 128) continue;
    out[axis === 'x' ? x : y] += Math.abs(luma(data, i) - luma(data, j));
  }
  return out;
}

/** Period of the block grid along one axis, or 0 when no regular grid shows up. */
function periodOf(profile, maxPeriod) {
  const n = profile.length; let mean = 0;
  for (let i = 0; i < n; i++) mean += profile[i]; mean /= n;
  const maxLag = Math.min(Math.floor(n / 2), maxPeriod * 8);
  const ac = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0; for (let i = 0; i + lag < n; i++) s += (profile[i] - mean) * (profile[i + lag] - mean);
    ac[lag] = s / (n - lag);
  }
  if (ac[0] <= 0) return 0;
  let first = 0;
  for (let lag = 2; lag <= Math.min(maxPeriod, maxLag - 1); lag++) {
    if (ac[lag] > ac[lag - 1] && ac[lag] >= ac[lag + 1] && ac[lag] > 0.12 * ac[0]) { first = lag; break; }
  }
  if (!first) return 0;
  // refine with later repeats: the k-th peak sits near k periods, which gives sub-pixel precision
  let period = first;
  for (let k = 2; k <= 8; k++) {
    const guess = Math.round(period * k), span = Math.max(1, Math.round(k * 0.6));
    let best = -1, bestV = -Infinity;
    for (let lag = guess - span; lag <= guess + span; lag++) {
      if (lag > 1 && lag < maxLag && ac[lag] > bestV) { bestV = ac[lag]; best = lag; }
    }
    if (best < 0 || bestV < 0.08 * ac[0]) break;
    period = best / k;
  }
  return period;
}

function phaseOf(profile, period) {
  let best = 0, bestScore = -1;
  for (let o = 0; o < period; o += 0.25) {
    let s = 0;
    for (let p = o; p < profile.length; p += period) { const i = Math.round(p) - 1; if (i >= 0) s += profile[i]; }
    if (s > bestScore) { bestScore = s; best = o; }
  }
  return best;
}

/** Estimate block size (source pixels per art pixel) and grid offset. size is 0 if not found. */
export function detectGrid(img, maxPeriod = 32) {
  const px = edgeProfile(img, 'x'), py = edgeProfile(img, 'y');
  const sx = periodOf(px, maxPeriod), sy = periodOf(py, maxPeriod);
  let size = 0;
  if (sx && sy) size = Math.abs(sx - sy) / Math.max(sx, sy) < 0.2 ? (sx + sy) / 2 : Math.min(sx, sy);
  else size = sx || sy;
  if (!size) return { size: 0, ox: 0, oy: 0 };
  size = Math.round(size * 20) / 20;
  return { size, ox: phaseOf(px, size), oy: phaseOf(py, size) };
}

/** One output pixel per block: the most common colour in the block's middle wins. */
export function downscale(img, size, ox = 0, oy = 0) {
  const { data, width: w, height: h } = img;
  if (!(size > 1)) return { data: new Uint8ClampedArray(data), width: w, height: h };
  const startX = ox > 0 ? ox - size : ox, startY = oy > 0 ? oy - size : oy;
  const ow = Math.max(1, Math.round((w - startX) / size)), oh = Math.max(1, Math.round((h - startY) / size));
  const out = new Uint8ClampedArray(ow * oh * 4), inset = size * 0.2;
  const bins = new Map();
  for (let cy = 0; cy < oh; cy++) for (let cx = 0; cx < ow; cx++) {
    const x0 = Math.max(0, Math.ceil(startX + cx * size + inset)), x1 = Math.min(w, Math.floor(startX + (cx + 1) * size - inset) + 1);
    const y0 = Math.max(0, Math.ceil(startY + cy * size + inset)), y1 = Math.min(h, Math.floor(startY + (cy + 1) * size - inset) + 1);
    bins.clear(); let opaque = 0, total = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4; total++;
      if (data[i + 3] < 128) continue;
      opaque++;
      const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      let b = bins.get(key); if (!b) { b = [0, 0, 0, 0]; bins.set(key, b); }
      b[0]++; b[1] += data[i]; b[2] += data[i + 1]; b[3] += data[i + 2];
    }
    if (!total || opaque * 2 < total) continue;
    let win = null; for (const b of bins.values()) if (!win || b[0] > win[0]) win = b;
    const o = (cy * ow + cx) * 4;
    out[o] = win[1] / win[0]; out[o + 1] = win[2] / win[0]; out[o + 2] = win[3] / win[0]; out[o + 3] = 255;
  }
  return { data: out, width: ow, height: oh };
}

/** Bounding box of opaque pixels, or null for an empty image. */
export function opaqueBounds(img) {
  const { data, width: w, height: h } = img; let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
