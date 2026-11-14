// Live effect settings (firelight, fog, flicker speed) and per-layer animation speeds.
// Both are remembered per scene in this browser; the scene's own JSON gives the defaults.
import { readJson, writeJson } from './storage.js';

export const FX_DEFAULTS = { lightK: 1, fogK: 0.5, flickSpeed: 1 };
export const fx = { ...FX_DEFAULTS };          // current values, read every frame
export const sceneFx = { ...FX_DEFAULTS };     // this scene's defaults (FX_DEFAULTS + scene.fx)

const FX_KEY = 'studio.fx.v1';                 // { sceneId: { name: value } }
const FPS_KEY = 'studio.animFps.v1';           // { sceneId: { layerId: fps } }

/** Update one per-scene entry in a { sceneId: {...} } record. Pass value undefined to drop the whole scene entry. */
function updateScene(key, sceneId, patch) {
  const all = readJson(key, {});
  if (patch === undefined) delete all[sceneId]; else all[sceneId] = { ...(all[sceneId] || {}), ...patch };
  writeJson(key, all);
}

/** Set up fx and animation speeds for a freshly loaded scene. */
export function applySceneSettings(scene, sceneId) {
  Object.assign(sceneFx, FX_DEFAULTS, scene.fx || {});
  Object.assign(fx, sceneFx, readJson(FX_KEY, {})[sceneId] || {});
  const over = readJson(FPS_KEY, {})[sceneId] || {};
  for (const l of scene.layers) if (l.anim) { l.anim.defaultFps = l.anim.fps; if (over[l.id] > 0) l.anim.fps = over[l.id]; }
}

export function saveFx(sceneId, name, v) { fx[name] = v; updateScene(FX_KEY, sceneId, { [name]: v }); }
export function clearFx(sceneId) { Object.assign(fx, sceneFx); updateScene(FX_KEY, sceneId, undefined); }
export const saveFps = (sceneId, layerId, fps) => updateScene(FPS_KEY, sceneId, { [layerId]: fps });
export const clearFps = (sceneId) => updateScene(FPS_KEY, sceneId, undefined);

/** Slow, uneven firelight swell, about once a second; returns -1..1. */
export function flickVal(now, seed = 0) {
  const t = now / 1000 * fx.flickSpeed * Math.PI * 2 + seed;
  return 0.55 * Math.sin(t * 0.9) + 0.3 * Math.sin(t * 0.53 + 1.1) + 0.15 * Math.sin(t * 1.37 + 2.3);
}
/** Fog strength for a layer (or mage), scaled by the live slider. */
export const fogOf = (v) => (v || 0) * fx.fogK;
