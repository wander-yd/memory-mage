// Conversion pipeline: background removal → engine (Pixel Snapper or unfake) → clean alpha → shared size → shared palette.
import { clone, toPngBytes, fromPngBytes, hardenAlpha, padBottomCentre, hasTransparency } from './image.js';
import { borderColor, floodFromEdges, keyOut } from './background.js';
import { buildPalette, applyPalette } from './palette.js';

let worker = null, seq = 0;
const pending = new Map();
function call(op, args, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id);
      e.data.ok ? p.resolve(e.data.result) : p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || '转换组件出错')); pending.clear(); };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ id, op, args }, transfer); });
}

export const engineStatus = () => call('available');

export function removeBackground(img, mode, tol, color) {
  if (mode === 'none') return img;
  const out = clone(img), c = color || borderColor(out);
  if (!c) return out;
  if (mode === 'flood') floodFromEdges(out, c, tol); else keyOut(out, c, tol);
  return out;
}

async function runEngine(img, o) {
  if (o.engine === 'snapper') {
    const png = await toPngBytes(img);
    const r = await call('snapper', { png: png.buffer, colors: o.colors, pixelSize: o.pixelSize || 0 }, [png.buffer]);
    return fromPngBytes(r.png);
  }
  const rgba = new Uint8Array(img.data);
  const r = await call('unfake', { rgba: rgba.buffer, w: img.width, h: img.height, pixelSize: o.pixelSize || 0 }, [rgba.buffer]);
  return new ImageData(new Uint8ClampedArray(r.rgba.buffer), r.w, r.h);
}

/**
 * frames: [{ orig, cur, engine }]; idxs: which to convert; o: { engine, colors, pixelSize, bgMode, tol, bgColor, sharedPalette, paletteSize }
 * Converts from each frame's original, then makes all converted frames the same size (feet on the bottom row).
 */
export async function convertFrames(frames, idxs, o, onProgress = () => {}) {
  for (let n = 0; n < idxs.length; n++) {
    const f = frames[idxs[n]];
    onProgress(n, idxs.length);
    const src = hasTransparency(f.orig) && o.bgMode === 'auto' ? f.orig : removeBackground(f.orig, o.bgMode === 'auto' ? 'flood' : o.bgMode, o.tol, o.bgColor);
    const out = hardenAlpha(await runEngine(src, o), 2);
    f.cur = out; f.engine = o.engine; f.undo = []; f.redo = [];
  }
  onProgress(idxs.length, idxs.length);
  const conv = frames.filter((f) => f.engine);
  const w = Math.max(...conv.map((f) => f.cur.width)), h = Math.max(...conv.map((f) => f.cur.height));
  for (const f of conv) f.cur = padBottomCentre(f.cur, w, h);
  if (o.sharedPalette && conv.length) {
    const pal = buildPalette(conv.map((f) => f.cur), o.paletteSize);
    for (const f of conv) applyPalette(f.cur, pal);
    return pal;
  }
  return null;
}
