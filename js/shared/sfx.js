// Sound effects: plays the synth sounds in sfxSounds.js through Web Audio. Has its own on/off switch and volume
// (separate from the music), and per-sound tuning (pitch, length, volume) that the preview page edits. Everything is
// remembered in this browser; tuning changed in another tab (the preview page) applies here straight away.
// Browsers stay silent until the first click or key press, so sounds asked for before that are skipped, not queued.
import { SOUNDS, SFX_TUNE, TUNE_DEFAULT, TUNE_RANGE } from './sfxSounds.js';
import { readJson, writeJson, removeKey } from './storage.js';

export const PREFS_KEY = 'mm-sfx', TUNE_KEY = 'mm-sfx-tune';
const MIN_GAP_MS = 40;                     // the same sound twice within this is played once (no pile-ups)

const clampTo = ([lo, hi], v) => Math.min(hi, Math.max(lo, Number(v)));
/** Keep only known sounds and in-range numbers from stored tuning (it may be old, edited or broken). */
export function cleanTune(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [name, t] of Object.entries(raw)) {
    if (!SOUNDS[name] || !t || typeof t !== 'object') continue;
    for (const k of Object.keys(TUNE_DEFAULT)) {
      if (Number.isFinite(Number(t[k]))) (out[name] ||= {})[k] = clampTo(TUNE_RANGE[k], t[k]);
    }
  }
  return out;
}
/** The tuning in effect for one sound: defaults, then what ships with the game, then this browser's own. */
export const tuneOf = (name, mine = {}) => ({ ...TUNE_DEFAULT, ...(SFX_TUNE[name] || {}), ...(mine[name] || {}) });

/** The voices of a sound with tuning applied, times in ms. Pure, so it can be tested without audio. */
export function voicesFor(name, opts = {}, tune = TUNE_DEFAULT) {
  const s = SOUNDS[name]; if (!s) return [];
  return s.build(opts).map((v) => ({ ...v, f: v.f.map((f) => f * tune.pitch), at: v.at * tune.length, dur: v.dur * tune.length,
    attack: Math.min(v.attack ?? 5, v.dur * tune.length / 2), vol: v.vol * tune.volume }));
}

export function createSfx({ ctx: shared = null } = {}) {
  const prefs = { on: true, volume: 0.6, ...readJson(PREFS_KEY, {}) };
  let mine = cleanTune(readJson(TUNE_KEY, {}));
  const listeners = new Set(), last = new Map();
  const S = { ctx: shared, master: null, noise: null, unlocked: false };
  const notify = () => listeners.forEach((f) => f(api.state));

  const hasWindow = typeof window !== 'undefined';
  const Ctx = hasWindow && (window.AudioContext || window.webkitAudioContext);
  function audio() {                                             // made on first use, so pages without sound pay nothing
    if (S.master) return S.ctx;
    try {
      if (!S.ctx && Ctx) S.ctx = new Ctx();
      if (!S.ctx) return null;
      S.master = S.ctx.createGain(); S.master.gain.value = prefs.volume; S.master.connect(S.ctx.destination);
    } catch { S.ctx = null; return null; }
    return S.ctx;
  }
  function noiseBuffer(ctx) {
    if (S.noise) return S.noise;
    const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return (S.noise = b);
  }
  function voice(ctx, v, t0) {
    const start = t0 + v.at / 1000, end = start + v.dur / 1000, a = v.attack / 1000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, v.vol), start + a);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    g.connect(S.master);
    let src;
    if (v.wave === 'noise') {
      src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx); src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = v.filter || 'lowpass'; f.Q.value = v.q ?? 1;
      f.frequency.setValueAtTime(Math.max(20, v.f[0]), start); f.frequency.exponentialRampToValueAtTime(Math.max(20, v.f[1]), end);
      src.connect(f); f.connect(g);
    } else {
      src = ctx.createOscillator(); src.type = v.wave;
      src.frequency.setValueAtTime(Math.max(20, v.f[0]), start); src.frequency.exponentialRampToValueAtTime(Math.max(20, v.f[1]), end);
      src.connect(g);
    }
    src.start(start); src.stop(end + 0.02);
    src.onended = () => { try { src.disconnect(); g.disconnect(); } catch { /* already gone */ } };
  }

  const unlock = () => {
    if (S.unlocked) return;
    S.unlocked = true;
    ['pointerdown', 'keydown', 'touchend'].forEach((t) => window.removeEventListener(t, unlock, true));
    const ctx = audio(); if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    notify();
  };
  if (hasWindow) {
    ['pointerdown', 'keydown', 'touchend'].forEach((t) => window.addEventListener(t, unlock, true));
    window.addEventListener('storage', (e) => { if (e.key === TUNE_KEY) { mine = cleanTune(readJson(TUNE_KEY, {})); notify(); } });
  }
  const saveTune = () => { if (Object.keys(mine).length) writeJson(TUNE_KEY, mine); else removeKey(TUNE_KEY); notify(); };

  const api = {
    /**
     * Play a sound. opts: the sound's options (see sfxSounds.js). test: true plays even with sound effects switched
     * off (the preview page's listen buttons). Returns whether it was played.
     */
    play(name, opts = {}, { test = false } = {}) {
      if (!SOUNDS[name] || (!prefs.on && !test) || !S.unlocked) return false;
      if (typeof document !== 'undefined' && document.hidden) return false;
      const ctx = audio(); if (!ctx) return false;
      const key = name + ':' + (opts.i ?? '') + (opts.foe ? 'f' : ''), now = Date.now();
      if (now - (last.get(key) || 0) < MIN_GAP_MS) return false;
      last.set(key, now);
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const t0 = ctx.currentTime + 0.01;
      for (const v of voicesFor(name, opts, tuneOf(name, mine))) voice(ctx, v, t0);
      return true;
    },
    get state() { return { on: prefs.on, volume: prefs.volume, unlocked: S.unlocked, tuned: Object.keys(mine) }; },
    setOn(on) { prefs.on = !!on; writeJson(PREFS_KEY, prefs); notify(); },
    toggle() { api.setOn(!prefs.on); },
    setVolume(v) {
      prefs.volume = clampTo([0, 1], v) || 0; writeJson(PREFS_KEY, prefs);
      if (S.master) S.master.gain.value = prefs.volume;
      notify();
    },
    onChange(fn) { listeners.add(fn); fn(api.state); return () => listeners.delete(fn); },
    /** Per-sound tuning (pitch, length, volume multipliers), kept in this browser. */
    tune: {
      get: (name) => tuneOf(name, mine),
      isChanged: (name) => !!mine[name],
      set(name, key, value) {
        if (!SOUNDS[name] || !(key in TUNE_DEFAULT)) return;
        const v = clampTo(TUNE_RANGE[key], value), base = tuneOf(name, {})[key];
        mine[name] = { ...(mine[name] || {}), [key]: v };
        if (Math.abs(v - base) < 1e-9) delete mine[name][key];         // back to the default: forget it
        if (!Object.keys(mine[name]).length) delete mine[name];
        saveTune();
      },
      reset(name) { delete mine[name]; saveTune(); },
      resetAll() { mine = {}; saveTune(); },
      /** The full tuning in effect for every changed sound, ready to paste into SFX_TUNE. */
      exportText() {
        const out = {};
        for (const name of Object.keys(SOUNDS)) { if (mine[name] || SFX_TUNE[name]) out[name] = tuneOf(name, mine); }
        return JSON.stringify(out, null, 2);
      },
    },
  };
  return api;
}
