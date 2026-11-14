// Background music: one track, looped without a gap, with an on/off switch and a volume that the browser remembers.
// Browsers do not let a page make sound before the person clicks or presses a key, so the track is fetched and
// decoded straight away, and starts on the first click or key press anywhere on the page.
// Web Audio (not <audio loop>) is used because an MP3 loop through <audio> leaves an audible pause at the seam.

const STORE = 'mm-bgm';

function loadPrefs(defaults) {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { return { ...defaults }; }
}
function savePrefs(p) {
  try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* private mode or storage off: settings just aren't kept */ }
}

/** Where the music really ends: the last sample louder than `floor`, so a silent tail never plays at the loop seam. */
export function audibleEnd(channels, sampleRate, floor = 0.003) {
  let last = 0;
  for (const data of channels) {
    for (let i = data.length - 1; i > last; i--) if (Math.abs(data[i]) > floor) { last = i; break; }
  }
  return Math.min(channels[0].length, last + Math.round(sampleRate * 0.01)) / sampleRate;   // keep 10 ms after it
}

export function createBgm({ src, volume = 0.4, fadeMs = 1200 } = {}) {
  const prefs = loadPrefs({ on: true, volume });
  const listeners = new Set();
  const S = { ctx: null, gain: null, buffer: null, source: null, loopEnd: 0, unlocked: false, unlockedAt: 0, failed: false };
  const notify = () => listeners.forEach((f) => f(api.state));

  const Ctx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (Ctx) {
    try {
      S.ctx = new Ctx(); S.gain = S.ctx.createGain(); S.gain.gain.value = 0; S.gain.connect(S.ctx.destination);
    } catch { S.ctx = null; }
  }
  if (!S.ctx) S.failed = true;

  // Fetch and decode right away, in the background: the game never waits for the music.
  const ready = !S.ctx ? Promise.resolve() : fetch(src)
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
    .then((data) => new Promise((ok, bad) => S.ctx.decodeAudioData(data, ok, bad)))
    .then((buffer) => {
      S.buffer = buffer;
      S.loopEnd = audibleEnd(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), buffer.sampleRate);
      update();
    })
    .catch(() => { S.failed = true; notify(); });

  const target = () => (prefs.on ? prefs.volume : 0);
  function ramp(to, ms) {
    const g = S.gain.gain, now = S.ctx.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(to, now + ms / 1000);
  }
  /** Start, fade, or stop to match the current settings. Safe to call any time. */
  function update() {
    if (!S.ctx || !S.buffer || !S.unlocked) { notify(); return; }
    if (S.ctx.state === 'suspended') S.ctx.resume().catch(() => {});
    if (prefs.on && !S.source) {
      const s = S.ctx.createBufferSource();
      s.buffer = S.buffer; s.loop = true; s.loopStart = 0; s.loopEnd = S.loopEnd;
      s.connect(S.gain); s.start(); S.source = s;
      ramp(target(), fadeMs);
    } else if (!prefs.on && S.source) {
      const s = S.source; S.source = null;
      ramp(0, 300); setTimeout(() => { try { s.stop(); s.disconnect(); } catch { /* already stopped */ } }, 350);
    } else if (S.source) ramp(target(), 150);
    notify();
  }

  // The first click or key press anywhere unlocks sound for the whole visit.
  const unlock = () => {
    if (S.unlocked) return;
    S.unlocked = true; S.unlockedAt = Date.now();
    ['pointerdown', 'keydown', 'touchend'].forEach((t) => window.removeEventListener(t, unlock, true));
    if (S.ctx) S.ctx.resume().catch(() => {}).finally(update); else notify();
  };
  if (typeof window !== 'undefined') ['pointerdown', 'keydown', 'touchend'].forEach((t) => window.addEventListener(t, unlock, true));

  const api = {
    ready,
    get state() {
      return { on: prefs.on, volume: prefs.volume, playing: !!S.source && prefs.on, unlocked: S.unlocked, unlockedAt: S.unlockedAt, loaded: !!S.buffer,
        failed: S.failed, duration: S.buffer ? S.buffer.duration : 0, loopEnd: S.loopEnd };
    },
    setOn(on) { prefs.on = !!on; savePrefs(prefs); update(); },
    toggle() { api.setOn(!prefs.on); },
    setVolume(v) { prefs.volume = Math.min(1, Math.max(0, Number(v) || 0)); savePrefs(prefs); update(); },
    onChange(fn) { listeners.add(fn); fn(api.state); return () => listeners.delete(fn); },
  };
  return api;
}
