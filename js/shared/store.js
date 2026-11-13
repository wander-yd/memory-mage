// Hand-off between the converter and the scene: one sprite clip kept in this browser only.
const KEY = 'studio.customClip.v1';
export function saveCustomClip(clip) {
  try { localStorage.setItem(KEY, JSON.stringify(clip)); return true; } catch (e) { return false; }
}
export function loadCustomClip() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    return c && c.dataUrl && c.frames > 0 && c.cols > 0 ? c : null;
  } catch (e) { return null; }
}
export function clearCustomClip() { try { localStorage.removeItem(KEY); } catch (e) { /* nothing stored */ } }
