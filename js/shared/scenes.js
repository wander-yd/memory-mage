// The arenas the site can show. Both the preview page and the duel read the choice from here.
import { readText, writeText } from './storage.js';
import { applySceneSettings } from './fx.js';

export const SCENES = [
  { id: 'terrace', name: '月下石台', file: 'data/terrace.json' },
  { id: 'arena', name: '旧竞技场', file: 'data/scene.json' },
];
const KEY = 'studio.scene.v1';
const known = (id) => SCENES.some((s) => s.id === id);

export function currentSceneId() {
  const h = location.hash.slice(1);
  if (known(h)) return h;
  const v = readText(KEY);
  return known(v) ? v : SCENES[0].id;
}
export const sceneFile = () => SCENES.find((s) => s.id === currentSceneId()).file;

/** Fill a <select> with the scenes; changing it remembers the choice and reloads the page. */
export function mountScenePicker(select) {
  if (!select) return;
  const cur = currentSceneId();
  for (const s of SCENES) select.add(new Option(s.name, s.id, false, s.id === cur));
  select.addEventListener('change', () => {
    writeText(KEY, select.value);
    location.hash = select.value; location.reload();
  });
}

/** Load the chosen scene plus its actor, and apply this browser's saved effect settings. */
export async function loadSceneData() {
  const [scene, actors] = await Promise.all([sceneFile(), 'data/actors.json'].map((u) => fetch(u).then((r) => r.json())));
  applySceneSettings(scene, currentSceneId());
  return { scene, actors, actor: actors[scene.actor || 'redMage'] };
}
