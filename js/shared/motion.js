// Shared camera amplitudes. Versioned initialization runs once in each browser.
import { readJson, writeJson } from './storage.js';

const KEY = 'studio.motion.v1';
const VERSION = 1;
export const MOTION_DEFAULTS = Object.freeze({ manual: 70, auto: 38 });
const valid = (v, fallback) => Number.isFinite(v) && v >= 0 && v <= 70 ? v : fallback;
let saved = readJson(KEY, {});
if (!saved || saved.version !== VERSION) {
  saved = { ...MOTION_DEFAULTS, version: VERSION };
  writeJson(KEY, saved);
}
export const motion = {
  manual: valid(saved.manual, MOTION_DEFAULTS.manual),
  auto: valid(saved.auto, MOTION_DEFAULTS.auto),
};
export function saveMotion(name, value) {
  if (!(name in MOTION_DEFAULTS)) return;
  motion[name] = valid(value, MOTION_DEFAULTS[name]);
  writeJson(KEY, { ...motion, version: VERSION });
}

// Smooth the final pixel offset, so changing amplitude or mode cannot cause a jump.
export function motionOffset(target, automatic = false) {
  const amp = automatic ? motion.auto : motion.manual;
  return [target[0] * amp, target[1] * amp * 0.4];
}
export function stepMotion(current, target, amount) {
  current[0] += (target[0] - current[0]) * amount;
  current[1] += (target[1] - current[1]) * amount;
}
