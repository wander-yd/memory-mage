// Runs the two conversion engines off the main thread.
//   snapper: Pixel Snapper (MIT, Hugo Duprez) — PNG bytes in, PNG bytes out.
//   unfake:  unfake.js core (MIT) — raw RGBA in, raw RGBA out.
let snapper = null, unfake = null;

async function loadSnapper() {
  if (snapper) return snapper;
  const mod = await import('../../vendor/pixel-snapper/spritefusion_pixel_snapper.js');
  await mod.default();
  snapper = mod; return mod;
}
async function loadUnfake() {
  if (unfake) return unfake;
  const mod = await import('../../vendor/unfake/unfake_wasm.js');
  await mod.default();
  unfake = mod; return mod;
}

function unpack(packed) {
  const v = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const w = v.getUint32(0, true), h = v.getUint32(4, true);
  return { w, h, rgba: packed.slice(8, 8 + w * h * 4) };
}

const OPS = {
  async available() {
    const out = {};
    try { await loadSnapper(); out.snapper = true; } catch (e) { out.snapper = false; out.snapperError = String(e && e.message || e); }
    try { await loadUnfake(); out.unfake = true; } catch (e) { out.unfake = false; out.unfakeError = String(e && e.message || e); }
    return out;
  },
  async snapper({ png, colors, pixelSize }) {
    const m = await loadSnapper();
    const out = m.process_image(new Uint8Array(png), colors || undefined, pixelSize || undefined, undefined);
    return { png: out };
  },
  async unfake({ rgba, w, h, pixelSize }) {
    const m = await loadUnfake();
    const px = new Uint8Array(rgba);
    for (let i = 3; i < px.length; i += 4) px[i] = px[i] >= 128 ? 255 : 0;
    const DOMINANT = 3, THRESHOLD = 0.15;
    let res, period = 1;
    if (pixelSize > 1) {
      period = pixelSize;
      res = unpack(m.downscale_rgba_packed(px, w, h, Math.round(pixelSize), DOMINANT, THRESHOLD, 1));
    } else {
      const g = m.detect_grid(px, w, h);
      if (g && g.length >= 6) {
        period = (g[0] + g[1]) / 2;
        res = unpack(m.downscale_grid_packed(px, w, h, g[0], g[1], g[2], g[3], DOMINANT, THRESHOLD));
      } else {
        const s = Math.round(m.detect_auto(px, w, h));
        period = s;
        res = s > 1 ? unpack(m.downscale_rgba_packed(px, w, h, s, DOMINANT, THRESHOLD, 1)) : { w, h, rgba: px };
      }
    }
    return { rgba: res.rgba, w: res.w, h: res.h, period };
  },
};

self.onmessage = async (e) => {
  const { id, op, args } = e.data;
  try {
    const result = await OPS[op](args || {});
    const transfer = [];
    if (result && result.png) transfer.push(result.png.buffer);
    if (result && result.rgba) transfer.push(result.rgba.buffer);
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
