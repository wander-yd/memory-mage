// Background removal. Both functions clear alpha in place and return how many pixels were removed.

const near = (d, i, c, tol) => (Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2])) / 3 <= tol;

/** Most common colour on the image border — a good guess for a flat background. */
export function borderColor(img) {
  const { data, width: w, height: h } = img, bins = new Map();
  const add = (x, y) => {
    const i = (y * w + x) * 4; if (data[i + 3] < 128) return;
    const k = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    let b = bins.get(k); if (!b) { b = [0, 0, 0, 0]; bins.set(k, b); }
    b[0]++; b[1] += data[i]; b[2] += data[i + 1]; b[3] += data[i + 2];
  };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y++) { add(0, y); add(w - 1, y); }
  let win = null; for (const b of bins.values()) if (!win || b[0] > win[0]) win = b;
  return win ? [Math.round(win[1] / win[0]), Math.round(win[2] / win[0]), Math.round(win[3] / win[0])] : null;
}

/** Remove everything connected to the border that matches the colour. Holes inside the sprite stay. */
export function floodFromEdges(img, color, tol) {
  const { data, width: w, height: h } = img, seen = new Uint8Array(w * h), queue = new Int32Array(w * h);
  let head = 0, tail = 0, removed = 0;
  const push = (p) => { if (!seen[p] && (data[p * 4 + 3] < 128 || near(data, p * 4, color, tol))) { seen[p] = 1; queue[tail++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++], x = p % w, y = (p / w) | 0;
    if (data[p * 4 + 3] !== 0) { data[p * 4 + 3] = 0; removed++; }
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
  }
  return removed;
}

/** Remove every pixel that matches the colour, wherever it is. */
export function keyOut(img, color, tol) {
  const { data } = img; let removed = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] !== 0 && near(data, i, color, tol)) { data[i + 3] = 0; removed++; }
  return removed;
}
