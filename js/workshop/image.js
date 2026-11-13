// Small image helpers. An "image" here is an ImageData (data, width, height).

export function blank(w, h) { return new ImageData(Math.max(1, w), Math.max(1, h)); }
export function clone(img) { return new ImageData(new Uint8ClampedArray(img.data), img.width, img.height); }

export function fromDrawable(src, w = src.width, h = src.height) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  return ctx.getImageData(0, 0, w, h);
}

export function toCanvas(img, scale = 1) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(img, 0, 0);
  if (scale === 1) return c;
  const s = document.createElement('canvas'); s.width = img.width * scale; s.height = img.height * scale;
  const ctx = s.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.drawImage(c, 0, 0, s.width, s.height);
  return s;
}

export const toBlob = (img, scale = 1) => new Promise((res) => toCanvas(img, scale).toBlob(res, 'image/png'));
export async function toPngBytes(img) { return new Uint8Array(await (await toBlob(img)).arrayBuffer()); }
export async function fromBlob(blob) {
  const bmp = await createImageBitmap(blob);
  const img = fromDrawable(bmp); bmp.close && bmp.close(); return img;
}
export const fromPngBytes = (bytes) => fromBlob(new Blob([bytes], { type: 'image/png' }));

export function crop(img, x, y, w, h) {
  const out = blank(w, h);
  for (let yy = 0; yy < h; yy++) {
    const sy = y + yy; if (sy < 0 || sy >= img.height) continue;
    const x0 = Math.max(0, x), x1 = Math.min(img.width, x + w); if (x1 <= x0) continue;
    out.data.set(img.data.subarray((sy * img.width + x0) * 4, (sy * img.width + x1) * 4), (yy * w + (x0 - x)) * 4);
  }
  return out;
}

/** Place img on a w×h canvas, horizontally centred, feet on the bottom row. */
export function padBottomCentre(img, w, h) {
  if (img.width === w && img.height === h) return img;
  const out = blank(w, h), dx = Math.floor((w - img.width) / 2), dy = h - img.height;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const tx = x + dx, ty = y + dy; if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
    const s = (y * img.width + x) * 4, t = (ty * w + tx) * 4;
    out.data[t] = img.data[s]; out.data[t + 1] = img.data[s + 1]; out.data[t + 2] = img.data[s + 2]; out.data[t + 3] = img.data[s + 3];
  }
  return out;
}

export function flipH(img) {
  const out = blank(img.width, img.height), w = img.width;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, t = (y * w + (w - 1 - x)) * 4;
    out.data[t] = img.data[s]; out.data[t + 1] = img.data[s + 1]; out.data[t + 2] = img.data[s + 2]; out.data[t + 3] = img.data[s + 3];
  }
  return out;
}

export function opaqueBounds(img) {
  const { data, width: w, height: h } = img; let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

export function hasTransparency(img) {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 250) return true;
  return false;
}

/** Make every pixel fully opaque or fully clear, and drop specks of at most `minArea` pixels. In place. */
export function hardenAlpha(img, minArea = 2) {
  const { data, width: w, height: h } = img, n = w * h;
  for (let i = 3; i < data.length; i += 4) data[i] = data[i] >= 128 ? 255 : 0;
  if (minArea <= 0) return img;
  const seen = new Uint8Array(n), stack = new Int32Array(n), comp = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    if (seen[p] || !data[p * 4 + 3]) continue;
    let top = 0, size = 0; stack[top++] = p; seen[p] = 1;
    while (top) {
      const q = stack[--top]; comp[size++] = q; const x = q % w, y = (q / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const r = ny * w + nx; if (!seen[r] && data[r * 4 + 3]) { seen[r] = 1; stack[top++] = r; }
      }
    }
    if (size <= minArea) for (let k = 0; k < size; k++) data[comp[k] * 4 + 3] = 0;
  }
  return img;
}

/** Most used opaque colours across images, as [r,g,b] (max `limit`). */
export function topColours(images, limit = 48) {
  const counts = new Map();
  for (const im of images) for (let i = 0; i < im.data.length; i += 4) {
    if (im.data[i + 3] < 128) continue;
    const k = (im.data[i] << 16) | (im.data[i + 1] << 8) | im.data[i + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => [k >> 16, (k >> 8) & 255, k & 255]);
}

export const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
export const unhex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
