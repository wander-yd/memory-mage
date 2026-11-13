// Shared palette for a whole animation, so a colour never flickers between frames.

/** Median-cut palette from a list of images. Returns an array of [r,g,b]. */
export function buildPalette(images, maxColors) {
  const px = [];
  let total = 0; for (const im of images) total += im.width * im.height;
  const step = Math.max(1, Math.floor(total / 60000));
  let n = 0;
  for (const im of images) for (let i = 0; i < im.data.length; i += 4) {
    if (im.data[i + 3] < 128) continue;
    if (n++ % step === 0) px.push([im.data[i], im.data[i + 1], im.data[i + 2]]);
  }
  if (!px.length) return [];
  let boxes = [px];
  while (boxes.length < maxColors) {
    let bi = -1, bestRange = 0, bestCh = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255, hi = 0; for (const p of b) { if (p[ch] < lo) lo = p[ch]; if (p[ch] > hi) hi = p[ch]; }
        const range = (hi - lo) * Math.sqrt(b.length);
        if (range > bestRange) { bestRange = range; bi = i; bestCh = ch; }
      }
    });
    if (bi < 0 || bestRange === 0) break;
    const b = boxes[bi].sort((p, q) => p[bestCh] - q[bestCh]), mid = b.length >> 1;
    boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
  }
  return boxes.map((b) => {
    const s = [0, 0, 0]; for (const p of b) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
    return s.map((v) => Math.round(v / b.length));
  });
}

/** Snap every opaque pixel to its nearest palette colour, in place. */
export function applyPalette(img, palette) {
  if (!palette.length) return;
  const { data } = img, cache = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    let c = cache.get(key);
    if (!c) {
      let best = Infinity;
      for (const p of palette) {
        const d = (p[0] - data[i]) ** 2 + (p[1] - data[i + 1]) ** 2 + (p[2] - data[i + 2]) ** 2;
        if (d < best) { best = d; c = p; }
      }
      cache.set(key, c);
    }
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2];
  }
}
