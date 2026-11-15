// The game's sound effects, made from simple synth "voices" (no audio files). Each sound builds a list of voices from
// its options; the preview page lists them all and lets you tune pitch, length and volume per sound.
//
// A voice: { wave, f: [from, to], at, dur, vol, attack?, filter?, q? }
//   wave   'square' | 'triangle' | 'sine' | 'sawtooth' | 'noise'
//   f      start and end frequency in Hz (for noise: the filter's frequency)
//   at     start time in ms, dur its length in ms, vol 0..1, attack fade-in in ms (default 5)
//   filter for noise: 'lowpass' | 'bandpass' | 'highpass' (default 'lowpass'); q its sharpness (default 1)

const note = (wave, f, at, dur, vol, extra = {}) => ({ wave, f: [f, f], at, dur, vol, ...extra });
const slide = (wave, f0, f1, at, dur, vol, extra = {}) => ({ wave, f: [f0, f1], at, dur, vol, ...extra });
const noise = (filter, f0, f1, at, dur, vol, q = 1) => ({ wave: 'noise', filter, f: [f0, f1], at, dur, vol, q });

/** Group order and names, for the preview page. */
export const SFX_GROUPS = [
  ['flow', '开局和阶段'], ['claim', '认领和答错'], ['seal', '梅花封印'], ['battle', '战斗'], ['end', '结束'],
];

/**
 * name → { label, group, options?, build(o) }
 * options: what the preview page lets you vary (the battle passes the same keys).
 *   { key, label, choices: [[value, name], ...] } | { key, label, min, max, step, value } | { key, label, flag: true }
 */
export const SOUNDS = {
  countdown: { label: '倒数 3、2、1', group: 'flow', build: () => [note('square', 660, 0, 90, 0.22)] },
  go:        { label: '开始', group: 'flow', build: () => [note('square', 1320, 0, 200, 0.22), note('triangle', 660, 0, 200, 0.2)] },
  memorize:  { label: '记忆开始', group: 'flow', build: () => [
    slide('triangle', 880, 1320, 0, 260, 0.12), slide('triangle', 1100, 1650, 50, 260, 0.1), slide('triangle', 1320, 1980, 100, 300, 0.09)] },
  recall:    { label: '回忆开始（翻牌）', group: 'flow', build: () => [noise('bandpass', 3000, 1200, 0, 90, 0.3, 1.5), slide('square', 440, 220, 0, 70, 0.1)] },
  tick:      { label: '最后 3 秒滴答', group: 'flow', build: () => [note('square', 1500, 0, 30, 0.1)] },

  claim: {
    label: '认领成功', group: 'claim',
    options: [{ key: 'kind', label: '符文', choices: [['word', '单词'], ['number', '数字'], ['poker', '扑克牌']] },
      { key: 'foe', label: '对手认领（更轻更低）', flag: true }],
    build: ({ kind = 'word', foe = false } = {}) => {
      const k = foe ? 0.6 : 1, v = foe ? 0.45 : 1;
      if (kind === 'number') return [note('triangle', 784 * k, 0, 120, 0.24 * v), note('square', 1568 * k, 0, 50, 0.05 * v)];
      if (kind === 'poker') return [note('triangle', 880 * k, 0, 150, 0.18 * v), note('triangle', 1318 * k, 0, 150, 0.14 * v), note('square', 1760 * k, 0, 40, 0.04 * v)];
      return [note('triangle', 1046 * k, 0, 130, 0.24 * v), note('square', 2093 * k, 0, 50, 0.05 * v)];
    },
  },
  wrong: { label: '答错', group: 'claim', build: () => [slide('square', 140, 110, 0, 200, 0.16), slide('square', 147, 115, 0, 200, 0.12)] },

  sealed:   { label: '被封印', group: 'seal', build: () => [slide('square', 600, 150, 0, 250, 0.16), noise('lowpass', 800, 200, 0, 220, 0.22)] },
  star: {
    label: '连星星（一颗）', group: 'seal', options: [{ key: 'i', label: '第几颗', min: 0, max: 13, step: 1, value: 0 }],
    build: ({ i = 0 } = {}) => [note('triangle', 523 * 2 ** (Math.min(i, 13) * 2 / 12), 0, 90, 0.18)],
  },
  unsealed: { label: '解开封印', group: 'seal', build: () => [523, 659, 784, 1046].map((f, i) => note('triangle', f, i * 60, 130, 0.17)) },

  fireCast: { label: '单词攻击：发射', group: 'battle', build: () => [noise('bandpass', 500, 2500, 0, 280, 0.25, 1.2), slide('sawtooth', 180, 520, 0, 240, 0.07)] },
  fireHit: {
    label: '单词攻击：命中', group: 'battle', options: [{ key: 'power', label: '伤害', min: 2, max: 40, step: 1, value: 12 }],
    build: ({ power = 12 } = {}) => {
      const t = Math.min(1, Math.max(0, (power - 2) / 38));             // bigger hits: lower and louder
      const k = 1.2 - 0.45 * t, v = 0.75 + 0.5 * t;
      return [noise('lowpass', 1800 * k, 200 * k, 0, 350, 0.38 * v), slide('sine', 160 * k, 45 * k, 0, 320, 0.44 * v)];
    },
  },
  shieldUp:    { label: '数字护盾展开', group: 'battle', build: () => [slide('sine', 330, 660, 0, 380, 0.18), slide('triangle', 660, 990, 40, 300, 0.07)] },
  shieldBlock: { label: '护盾挡下伤害', group: 'battle', build: () => [
    note('square', 1800, 0, 60, 0.08), slide('triangle', 1250, 1200, 0, 450, 0.18), noise('highpass', 5000, 5000, 0, 80, 0.12)] },
  diamond:     { label: '♦ 方块（护盾爆发）', group: 'battle', build: () => [
    noise('lowpass', 3000, 300, 0, 420, 0.4), slide('sine', 120, 40, 0, 380, 0.45), slide('triangle', 1400, 700, 0, 200, 0.1)] },
  heal:        { label: '♥ 红心（回血）', group: 'battle', build: () => [
    ...[784, 988, 1175].map((f, i) => note('triangle', f, i * 90, 220, 0.14)), slide('sine', 1568, 2093, 180, 300, 0.06)] },
  spade:       { label: '♠ 黑桃（蓄力）', group: 'battle', build: () => [slide('sawtooth', 80, 600, 0, 450, 0.1), noise('bandpass', 4000, 4000, 0, 450, 0.12, 2)] },
  club:        { label: '♣ 梅花（封印对手）', group: 'battle', build: () => [slide('square', 300, 75, 0, 500, 0.13), slide('sine', 150, 60, 0, 500, 0.3)] },
  ko:          { label: '生命归零', group: 'battle', build: () => [noise('lowpass', 2500, 80, 0, 900, 0.5), slide('sine', 110, 30, 0, 900, 0.5)] },

  win:  { label: '胜利', group: 'end', build: () => [523, 659, 784, 1046].map((f, i) => note('square', f, i * 120, i === 3 ? 420 : 160, 0.14)) },
  lose: { label: '失败', group: 'end', build: () => [523, 466, 415, 349].map((f, i) => note('triangle', f, i * 160, i === 3 ? 520 : 200, 0.18)) },
};

/** Per-sound tuning the preview page can change: multipliers on pitch, length and volume. */
export const TUNE_RANGE = { pitch: [0.5, 2, 0.05], length: [0.5, 2, 0.05], volume: [0, 2, 0.05] };
export const TUNE_DEFAULT = Object.freeze({ pitch: 1, length: 1, volume: 1 });

/** Tuning that ships with the game (per sound, any of pitch / length / volume). Numbers copied from the preview page's
 *  "复制数值" go here. A player's own tuning in the preview page is stored in their browser on top of this. */
export const SFX_TUNE = {};
