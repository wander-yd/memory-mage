// Constellation puzzle: a deterministic, always-solvable star pattern.
// Stars are placed with a minimum spacing, then ordered by angle around the centre, so the connecting path is a
// simple (non-crossing) outline. The player connects stars 1 → 2 → … → n; the next target is always shown.
import { mulberry32 } from './rng.js';

export const FIELD = { w: 100, h: 60, margin: 8 };
export const MIN_GAP = 11;                      // minimum distance between two stars, in field units
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function makeConstellation(stars, seed) {
  const rng = mulberry32((seed ^ 0x9E3779B9) >>> 0), { w, h, margin } = FIELD;
  for (let attempt = 0; attempt < 40; attempt++) {
    const gap = MIN_GAP * (1 - attempt * 0.012), pts = [];
    for (let tries = 0; pts.length < stars && tries < 2000; tries++) {
      const p = { x: margin + rng() * (w - 2 * margin), y: margin + rng() * (h - 2 * margin) };
      if (pts.every((q) => dist(p, q) >= gap)) pts.push(p);
    }
    if (pts.length < stars) continue;
    const cx = pts.reduce((s, p) => s + p.x, 0) / stars, cy = pts.reduce((s, p) => s + p.y, 0) / stars;
    pts.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    const out = pts.map((p, i) => ({ i, x: +p.x.toFixed(2), y: +p.y.toFixed(2) }));
    if (isValid(out, stars)) return out;
  }
  // Deterministic fallback: stars on an ellipse. Always valid for the star counts we use (3–12).
  return Array.from({ length: stars }, (_, i) => {
    const a = (i / stars) * Math.PI * 2;
    return { i, x: +(w / 2 + Math.cos(a) * (w / 2 - margin)).toFixed(2), y: +(h / 2 + Math.sin(a) * (h / 2 - margin)).toFixed(2) };
  });
}

const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
const cross = (a, b, c, d) => ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);

/** A pattern is valid when it has the right star count, stars are inside the field, well spaced, and the path never crosses itself. */
export function isValid(pts, stars) {
  if (pts.length !== stars) return false;
  const { w, h } = FIELD;
  if (!pts.every((p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h)) return false;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (dist(pts[i], pts[j]) < MIN_GAP * 0.6) return false;
  for (let i = 0; i < pts.length - 1; i++) for (let j = i + 2; j < pts.length - 1; j++) if (cross(pts[i], pts[i + 1], pts[j], pts[j + 1])) return false;
  return true;
}

/** Progress tracker: hit(i) advances only on the next required star. */
export function createProgress(count) {
  let next = 0;
  return {
    get next() { return next; }, get done() { return next >= count; },
    hit(i) { if (i === next && next < count) { next++; return true; } return false; },
  };
}
