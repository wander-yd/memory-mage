// The arenas the site can show. Both the preview page and the duel read the choice from here.
export const SCENES = [
  { id: 'terrace', name: '月下石台', file: 'data/terrace.json' },
  { id: 'arena', name: '旧竞技场', file: 'data/scene.json' },
];
const KEY = 'studio.scene.v1';
export function currentSceneId() {
  const h = location.hash.slice(1);
  if (SCENES.some((s) => s.id === h)) return h;
  try { const v = localStorage.getItem(KEY); if (SCENES.some((s) => s.id === v)) return v; } catch (e) { /* no storage */ }
  return SCENES[0].id;
}
export function sceneFile() { return SCENES.find((s) => s.id === currentSceneId()).file; }
/** Fill a <select> with the scenes; changing it remembers the choice and reloads the page. */
export function mountScenePicker(select) {
  if (!select) return;
  const cur = currentSceneId();
  for (const s of SCENES) select.add(new Option(s.name, s.id, false, s.id === cur));
  select.addEventListener('change', () => {
    try { localStorage.setItem(KEY, select.value); } catch (e) { /* no storage */ }
    location.hash = select.value; location.reload();
  });
}
// Live effect settings shared by both pages.
export const fx = { lightK: 1 };
const LIGHT_KEY = 'studio.lightK.v1';
function readLight() { try { return JSON.parse(localStorage.getItem(LIGHT_KEY) || '{}') || {}; } catch (e) { return {}; } }
export function saveLight(k) {
  fx.lightK = k; const all = readLight(); all[currentSceneId()] = k;
  try { localStorage.setItem(LIGHT_KEY, JSON.stringify(all)); } catch (e) { /* no storage */ }
}
// Per-browser speed overrides for animated layers: { sceneId: { layerId: fps } }.
const FPS_KEY = 'studio.animFps.v1';
function readFps() { try { return JSON.parse(localStorage.getItem(FPS_KEY) || '{}') || {}; } catch (e) { return {}; } }
export function saveFps(layerId, fps) {
  const all = readFps(), id = currentSceneId(); all[id] = { ...(all[id] || {}), [layerId]: fps };
  try { localStorage.setItem(FPS_KEY, JSON.stringify(all)); } catch (e) { /* no storage */ }
}
export function clearFps() {
  const all = readFps(); delete all[currentSceneId()];
  try { localStorage.setItem(FPS_KEY, JSON.stringify(all)); } catch (e) { /* no storage */ }
}
/** Load the chosen scene plus its actors; layers may also carry an animated sheet and a glow sprite. */
export async function loadSceneData() {
  const [scene, actors] = await Promise.all([sceneFile(), 'data/actors.json'].map((u) => fetch(u).then((r) => r.json())));
  const lk = readLight()[currentSceneId()]; fx.lightK = lk >= 0 ? lk : 1;
  const over = readFps()[currentSceneId()] || {};
  for (const l of scene.layers) if (l.anim) { l.anim.defaultFps = l.anim.fps; if (over[l.id] > 0) l.anim.fps = over[l.id]; }
  return { scene, actors, actor: actors[scene.actor || 'redMage'] };
}
/** Draw calls for an animated, additive torch layer (flame sheet + flickering glow). */
export function torchCalls(l, now, anim) {
  const a = l.anim, f = anim ? Math.floor(now / 1000 * a.fps) % a.frames : 0;
  const flick = anim ? 1 + 0.12 * Math.sin(now * 0.011 + a.rect[0]) + 0.08 * Math.sin(now * 0.023 + 1.7) : 1;
  const out = [];
  if (l.glow && l.glowTex) out.push({ tex: l.glowTex, depth: l.depth, add: true, alpha: l.glow.alpha * flick * fx.lightK, sprite: { rect: l.glow.rect, cols: 1, rows: 1, frame: 0 } });
  out.push({ tex: l.tex, depth: l.depth, add: a.add !== false, sprite: { rect: a.rect, cols: a.cols, rows: a.rows, frame: f } });
  return out;
}
/** Start texture loads for one layer; returns promises. */
export function loadLayer(R, l) {
  const jobs = [];
  const file = l.file || (l.anim && l.anim.sheet);
  if (file) jobs.push(R.loadTexture(file, !!l.pixel).then((t) => { l.tex = t; }));
  if (l.depthMap) jobs.push(R.loadTexture(l.depthMap).then((t) => { l.depTex = t; }));
  if (l.glow) jobs.push(R.loadTexture(l.glow.file).then((t) => { l.glowTex = t; }));
  return jobs;
}
