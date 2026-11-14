// Scene drawing shared by the preview page and the duel: texture loading, the draw call for each
// kind of layer, and pointer → parallax mapping. Pages add only what is theirs (casting, shields, hits).
//
// Layer kinds, as data/*.json marks them:
//   actor       the red mage (clips from data/actors.json) — drawn by the page
//   projectile  the fireball — drawn by the page
//   shield      the ice shield — drawn by the page
//   anim        torch: flame sheet + optional glow and core sprites
//   mage: n     belongs to mage n (depth/tint/look/fog from scene.mages[n]); with shadow: true it is that mage's shadow
//   everything else is a plain layer (optionally lit, flickering firelight, sprite sheet, bob)
import { clamp } from './util.js';
import { fx, flickVal, fogOf } from './fx.js';

/** Start texture loads for one layer; returns promises. */
export function loadLayer(R, l) {
  const jobs = [];
  const file = l.file || (l.anim && l.anim.sheet);
  if (file) jobs.push(R.loadTexture(file, !!l.pixel).then((t) => { l.tex = t; }));
  if (l.depthMap) jobs.push(R.loadTexture(l.depthMap).then((t) => { l.depTex = t; }));
  if (l.glow) jobs.push(R.loadTexture(l.glow.file).then((t) => { l.glowTex = t; }));
  if (l.core) jobs.push(R.loadTexture(l.core.file).then((t) => { l.coreTex = t; }));
  return jobs;
}

/** Load every layer, the actor's clips and the baked light maps. Resolves to { fire, shield } light textures. */
export async function loadSceneTextures(R, scene, layers, actor) {
  const tex = {}, L = scene.lights;
  const jobs = layers.flatMap((l) => loadLayer(R, l));
  jobs.push(R.loadTexture(L.fireBaked).then((t) => { tex.fire = t; }), R.loadTexture(L.shieldBaked).then((t) => { tex.shield = t; }));
  for (const [name, clip] of Object.entries(actor.clips)) {
    clip.name = name;
    jobs.push(R.loadTexture(clip.sheet, !!clip.pixel).then((t) => { clip.tex = t; }));
    if (clip.fx) jobs.push(R.loadTexture(clip.fx).then((t) => { clip.fxTex = t; }));
  }
  await Promise.all(jobs);
  return tex;
}

/** Sprite-sheet sampling for frame f of a clip or sheet description. */
export const spriteOf = (s, frame) => ({ rect: s.rect, cols: s.cols, rows: s.rows, frame });
/** Frame of a looping sheet at time now (frame 0 when animation is off). */
export const loopFrame = (s, now, anim, fps = s.fps || 8) => (anim ? Math.floor(now / 1000 * fps) % s.frames : 0);

/** Colour treatment for mage n: tint, rim-light look and fog. */
export function mageLook(scene, n) {
  const m = scene.mages[n];
  return { tint: m.tint, look: m.look, fog: fogOf(m.fog) };
}

/** Draw calls for an animated, additive torch layer (flame sheet + flickering glow). */
export function torchCalls(l, now, anim) {
  const a = l.anim, f = anim ? Math.floor(now / 1000 * a.fps) % a.frames : 0;
  const flick = anim ? 1 + 0.18 * flickVal(now, a.rect[0] * 0.01) : 1;
  const out = [], fog = fogOf(l.fog);
  if (l.glow && l.glowTex) out.push({ tex: l.glowTex, depth: l.depth, add: true, fog, alpha: l.glow.alpha * flick * fx.lightK, sprite: { rect: l.glow.rect, cols: 1, rows: 1, frame: 0 } });
  out.push({ tex: l.tex, depth: l.depth, add: a.add !== false, fog: fog * 0.5, sprite: { rect: a.rect, cols: a.cols, rows: a.rows, frame: f } });
  if (l.core && l.coreTex) out.push({ tex: l.coreTex, depth: l.depth, add: true, alpha: l.core.alpha * (0.85 + 0.15 * flick) * fx.lightK, sprite: { rect: l.core.rect, cols: 1, rows: 1, frame: 0 } });
  return out;
}

/**
 * Draw call for a plain, mage or shadow layer (not actor / projectile / shield / anim).
 * light: the page's floor-light settings, used when the layer is marked lit.
 */
export function layerCall(scene, l, now, anim, light) {
  const c = { tex: l.tex, dep: l.depTex, depth: l.depth, margin: l.margin, add: l.add };
  if (l.sprite) c.sprite = spriteOf(l.sprite, loopFrame(l.sprite, now, anim));
  if (l.flicker && anim) c.alpha = 1 + l.flicker * flickVal(now);
  if (l.firelight) c.alpha = (c.alpha ?? 1) * fx.lightK;
  const m = l.mage != null ? scene.mages[l.mage] : null;
  if (m) c.depth = m.depth;                                     // mage layers (and their shadows) move with the mage
  if (m && m.tint && !l.shadow) { c.tint = m.tint; c.look = m.look; }
  c.fog = fogOf(m ? m.fog : l.fog);
  if (l.bob && anim && Math.floor(now / l.bob.ms) % 2 === 1) c.bob = l.bob;
  if (l.lit) c.light = light;
  return c;
}

/** Pointer position over the stage as a parallax target in -1..1. */
export function pointerTarget(stage, e) {
  const r = stage.getBoundingClientRect();
  return [clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1), clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1)];
}
