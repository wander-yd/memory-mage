// The one conversion path, used for the live preview and for every export.
import { detectGrid, downscale, opaqueBounds } from './pixelate.js';
import { borderColor, floodFromEdges, keyOut } from './background.js';
import { buildPalette, applyPalette } from './palette.js';

export const DEFAULTS = { cols: 9, rows: 1, left: 0, top: 0, right: 0, bottom: 0, block: 1, ox: 0, oy: 0,
  bgMode: 'flood', tol: 18, bgColor: null, paletteOn: false, paletteSize: 24, canvas: 0, trim: true, fps: 12 };

export function cellGeometry(w, h, p) {
  const cw = (w - p.left - p.right) / p.cols, ch = (h - p.top - p.bottom) / p.rows;
  return cw >= 1 && ch >= 1 ? { cw, ch } : null;
}

/** Suggest block size from the first cell. Returns { size, ox, oy } with size 0 when nothing regular is found. */
export function suggestGrid(source, p) {
  const g = cellGeometry(source.width, source.height, p); if (!g) return { size: 0, ox: 0, oy: 0 };
  const cell = cropCell(source, p, g, 0, 0);
  removeBackground(cell, p, p.bgColor || borderColor(source));
  return detectGrid(cell);
}

function cropCell(source, p, g, r, c) {
  const x = Math.round(p.left + c * g.cw), y = Math.round(p.top + r * g.ch), w = Math.round(g.cw), h = Math.round(g.ch);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let yy = 0; yy < h; yy++) {
    const sy = y + yy; if (sy < 0 || sy >= source.height) continue;
    const x0 = Math.max(0, x), x1 = Math.min(source.width, x + w); if (x1 <= x0) continue;
    out.set(source.data.subarray((sy * source.width + x0) * 4, (sy * source.width + x1) * 4), (yy * w + (x0 - x)) * 4);
  }
  return { data: out, width: w, height: h };
}

function removeBackground(cell, p, color) {
  if (p.bgMode === 'none' || !color) return;
  if (p.bgMode === 'flood') floodFromEdges(cell, color, p.tol); else keyOut(cell, color, p.tol);
}

/**
 * source: RGBA image. Returns { frames: [image...], frameW, frameH, palette, anchor:[x,y], message }.
 * Every frame has the same size; the sprite's feet sit on the same row in every frame.
 */
export function convert(source, p) {
  const g = cellGeometry(source.width, source.height, p);
  if (!g) return { frames: [], frameW: 0, frameH: 0, palette: [], anchor: [0, 0], message: '行列数或边距不对：裁掉之后没有像素了。' };
  const color = p.bgColor || borderColor(source);
  let small = [];
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols; c++) {
    const cell = cropCell(source, p, g, r, c);
    removeBackground(cell, p, color);
    small.push(downscale(cell, p.block, p.ox, p.oy));
  }
  let palette = [];
  if (p.paletteOn) { palette = buildPalette(small, p.paletteSize); small.forEach((im) => applyPalette(im, palette)); }

  // union box of the sprite across all frames, so trimming never shifts one frame against another
  let box = null;
  if (p.trim) for (const im of small) {
    const b = opaqueBounds(im); if (!b) continue;
    box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
  }
  const sw = small[0].width, sh = small[0].height;
  if (!box) box = { x0: 0, y0: 0, x1: sw - 1, y1: sh - 1 };
  const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
  const frameW = p.canvas > 0 ? p.canvas : bw, frameH = p.canvas > 0 ? p.canvas : bh;
  const dx = Math.floor((frameW - bw) / 2), dy = frameH - bh;          // bottom-centre
  const frames = small.map((im) => {
    const out = new Uint8ClampedArray(frameW * frameH * 4);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const tx = x + dx, ty = y + dy; if (tx < 0 || ty < 0 || tx >= frameW || ty >= frameH) continue;
      const sx = x + box.x0, sy = y + box.y0; if (sx >= im.width || sy >= im.height) continue;
      const s = (sy * im.width + sx) * 4, t = (ty * frameW + tx) * 4;
      out[t] = im.data[s]; out[t + 1] = im.data[s + 1]; out[t + 2] = im.data[s + 2]; out[t + 3] = im.data[s + 3];
    }
    return { data: out, width: frameW, height: frameH };
  });
  const clipped = p.canvas > 0 && (bw > frameW || bh > frameH);
  return { frames, frameW, frameH, palette, anchor: [frameW / 2, frameH], bgColor: color,
    message: clipped ? `角色有 ${bw}×${bh} 格，比 ${frameW}×${frameH} 的画布大，被裁掉了一部分。请加大画布。` : '' };
}
