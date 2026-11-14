// Hand-off between the workshop and the scene: one sprite clip kept in this browser only.
import { readJson, writeJson, removeKey } from './storage.js';

const KEY = 'studio.customClip.v1';
export const saveCustomClip = (clip) => writeJson(KEY, clip);
export function loadCustomClip() {
  const c = readJson(KEY, null);
  return c && c.dataUrl && c.frames > 0 && c.cols > 0 ? c : null;
}
export const clearCustomClip = () => removeKey(KEY);
