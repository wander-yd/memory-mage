// Small helpers used across pages.
export const $ = (id) => document.getElementById(id);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
/** Smooth 0..1 ease (smoothstep on t). */
export const ease = (t) => t * t * (3 - 2 * t);
/** Smoothstep of x between edges a and b. */
export const sstep = (a, b, x) => ease(clamp((x - a) / (b - a), 0, 1));
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Escape text for use inside HTML. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
