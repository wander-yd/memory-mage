import { t } from '../shared/i18n.js';
// Rune battle tunables. Everything a designer might want to tweak lives here; logic modules read it, never hard-code it.

export const GRID = { cols: 'ABCDEFG'.split(''), rows: 7, occupied: 25 };
export const TIMING = { startCountdownSeconds: 5, memorizeSeconds: 15, recallSeconds: 15, roundEndSeconds: 4, readyTimeoutSeconds: 20 };
/** After a full-length wrong guess, that cell is locked for that player this long (stops cycling through 0–9). */
export const WRONG_LOCK_MS = 1500;
/** Sudden death: this round has no recall limit. The first to claim `winCount` runes this round wins (13 of 25 can't be caught);
 *  if nobody claims anything for `idleSeconds`, the round is settled by count, then HP, else a draw. Combat still applies. */
export const SUDDEN_DEATH = { round: 15, winCount: 13, idleSeconds: 10 };
export const CLUB_MIN_MS_PER_STAR = 100;     // Host rejects a constellation 'done' that arrives impossibly fast
export const VITALS = { startHp: 100, maxHp: 100 };

/** How many runes of each type a board holds, by round. Counts are exact (not rolled per cell) and each row adds up to 25.
 *  Poker cards ramp up: one more each round until the last row, which applies to every later round. */
export const BOARD_MIX = [
  { word: 13, number: 8, poker: 4 },   // round 1
  { word: 12, number: 8, poker: 5 },   // round 2
  { word: 12, number: 7, poker: 6 },   // round 3
  { word: 11, number: 7, poker: 7 },   // round 4
  { word: 11, number: 6, poker: 8 },   // round 5 and later
];
export const mixForRound = (round) => BOARD_MIX[Math.min(Math.max(1, round), BOARD_MIX.length) - 1];
/** Kept for anything that wants a single overall ratio. */
export const TYPE_WEIGHTS = BOARD_MIX[BOARD_MIX.length - 1];
/** Inside poker: suits are dealt in turn from a shuffled order (equal share), ranks 2–A are equally likely. */
export const SUITS = [
  { id: 'H', name: 'Hearts' }, { id: 'D', name: 'Diamonds' }, { id: 'S', name: 'Spades' }, { id: 'C', name: 'Clubs' },
];
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const RANK_VALUE = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13, A: 14 };

/** Number rune: a single digit, 0–9. */
export const NUMBERS = { minDigits: 1, maxDigits: 1 };

export const COMBAT = {
  wordDamagePerLetter: 2,                         // Word damage = length × this
  shieldPerNumber: 4,                             // every Number rune grants this much Shield
  rankMultiplier: (rank) => (12 + RANK_VALUE[rank] - 2) / 10,   // 2 → 1.2, A → 2.4 (Diamond and Spade)
  heal: (rank) => RANK_VALUE[rank],               // Hearts: 2..14
  clubStars: (rank) => RANK_VALUE[rank],          // 2 → 2 stars … A → 14 stars
};

/** Curated, short, common English words (no obscure or sensitive ones). Lengths 3–9. */
export const WORDS = [
  'sun', 'sky', 'owl', 'ink', 'oak', 'fox', 'gem', 'orb',
  'moon', 'star', 'wind', 'fire', 'rain', 'leaf', 'rock', 'wolf', 'lake', 'bell', 'rose', 'dusk',
  'ember', 'river', 'crown', 'storm', 'flame', 'cloud', 'tower', 'light', 'raven', 'maple', 'comet', 'pearl',
  'silver', 'forest', 'shadow', 'mirror', 'dragon', 'garden', 'winter', 'castle', 'planet', 'thorn',
  'lantern', 'thunder', 'crystal', 'harvest', 'journey', 'phoenix', 'whisper', 'meadow',
  'midnight', 'moonbeam', 'sunlight', 'starfall', 'treasure', 'mountain',
  'butterfly', 'wanderer', 'lightning', 'knowledge',
];

// ---------------------------------------------------------------- single player
/** Computer opponents. Each one has a fixed taste for six kinds of rune; a higher weight means it goes for that kind first
 *  and remembers it more often (see BOT_TUNING.memoryFromWeight). `adaptive` personas switch taste by situation instead.
 *  signature = its favourite kind: in a focused round it grabs these faster and values them more (see BOT_TUNING.signature).
 *  The adaptive boss has none of its own: it uses the signature of whoever it is playing like.
 *  signatureAlt = the signature changes with the situation: `when: 'hurt'` once missing ≥ `at` HP, `when: 'shield'` once
 *  Shield ≥ `at`. Healer builds shield at full health and goes for Hearts once hurt; Ice builds shield, then cashes it in.
 *  Until then its taste for that kind counts as neutral (1), so a full-health Healer only takes a Heart to keep it from you. */
export const PERSONAS = {
  fire:    { get name() { return t("mage.fire"); }, signature: 'word', get blurb() { return t("mage.fire.about"); },
             weights: { word: 1.8, number: 0.5, diamond: 0.6, spade: 0.8, heart: 0.5, club: 0.6 } },
  ice:     { get name() { return t("mage.ice"); }, signature: 'number', signatureAlt: { kind: 'diamond', when: 'shield', at: 12 }, get blurb() { return t("mage.ice.about"); },
             weights: { word: 0.6, number: 3.0, diamond: 1.8, spade: 0.5, heart: 0.6, club: 0.5 } },
  healer:  { get name() { return t("mage.healer"); }, signature: 'number', signatureAlt: { kind: 'heart', when: 'hurt', at: 6 }, get blurb() { return t("mage.healer.about"); },
             weights: { word: 0.7, number: 2.0, diamond: 0.6, spade: 0.5, heart: 2.4, club: 0.6 } },
  thunder: { get name() { return t("mage.thunder"); }, signature: 'spade', get blurb() { return t("mage.thunder.about"); },
             weights: { word: 1.3, number: 0.5, diamond: 0.6, spade: 2.4, heart: 0.5, club: 0.6 } },
  star:    { get name() { return t("mage.star"); }, signature: 'club', get blurb() { return t("mage.star.about"); },
             weights: { word: 0.8, number: 0.6, diamond: 0.6, spade: 0.6, heart: 0.6, club: 2.6 } },
  archmage:{ get name() { return t("mage.archmage"); }, get blurb() { return t("mage.archmage.about"); }, adaptive: true,
             weights: { word: 1, number: 1, diamond: 1, spade: 1, heart: 1, club: 1 } },
};

/** The campaign, in order. Skill: memory = chance to remember a rune (before the persona's taste), typeMs = time per
 *  character, mistake = chance a remembered rune is remembered wrong, reactMs = delay before the first claim of a round,
 *  thinkMs = pause between claims, starMs = time per star when solving a Club seal (random in range),
 *  sealCapMs = the longest a Club seal can keep the bot out, however many stars (so one big Club never skips its whole round).
 *  style = how each round is played (rolled when recall starts): focus = plays its signature (faster on it), switch = plays like
 *  another mage this round, the rest = no favourite. topN = picks at random among its best few runes, better ones more often.
 *  Easy levels are focused (easy to read); harder ones switch more (harder to predict).
 *  hp = the opponent's starting and maximum health. All are starting points for playtesting.
 *  Every level uses the normal board and timing. lesson = the card shown before the level: a title and lines of plain text
 *  (level 1 explains every rune; the others are a guide to that opponent). */
export const CAMPAIGN = [
  { persona: 'fire',     memory: 0.35, typeMs: 450, mistake: 0.15, reactMs: 1600, thinkMs: 900, hp: 100, starMs: [350, 550], sealCapMs: 6000,
    style: { focus: 0.80, switch: 0.10, topN: 2 },
    lesson: { get title() { return t("lesson.1.title"); }, get lines() { return [
      t("lesson.1.1"),
      t("lesson.1.2"),
      t("lesson.1.3"),
      t("lesson.1.4"),
      t("lesson.1.5"),
      t("lesson.1.6"),
      t("lesson.1.7"),
    ]; } } },
  { persona: 'ice',      memory: 0.42, typeMs: 380, mistake: 0.12, reactMs: 1350, thinkMs: 750, hp: 100, starMs: [320, 500], sealCapMs: 5600,
    style: { focus: 0.75, switch: 0.13, topN: 2 },
    lesson: { get title() { return t("lesson.2.title"); }, get lines() { return [
      t("lesson.2.1"),
      t("lesson.2.2"),
      t("lesson.2.3"),
    ]; } } },
  { persona: 'healer',   memory: 0.50, typeMs: 320, mistake: 0.10, reactMs: 1150, thinkMs: 620, hp: 100, starMs: [290, 450], sealCapMs: 5200,
    style: { focus: 0.65, switch: 0.20, topN: 3 },
    lesson: { get title() { return t("lesson.3.title"); }, get lines() { return [
      t("lesson.3.1"),
      t("lesson.3.2"),
      t("lesson.3.3"),
    ]; } } },
  { persona: 'thunder',  memory: 0.57, typeMs: 270, mistake: 0.08, reactMs: 1000, thinkMs: 520, hp: 100, starMs: [260, 400], sealCapMs: 4800,
    style: { focus: 0.58, switch: 0.25, topN: 3 },
    lesson: { get title() { return t("lesson.4.title"); }, get lines() { return [
      t("lesson.4.1"),
      t("lesson.4.2"),
      t("lesson.4.3"),
    ]; } } },
  { persona: 'star',     memory: 0.63, typeMs: 230, mistake: 0.06, reactMs: 850,  thinkMs: 430, hp: 100, starMs: [230, 360], sealCapMs: 4400,
    style: { focus: 0.50, switch: 0.30, topN: 3 },
    lesson: { get title() { return t("lesson.5.title"); }, get lines() { return [
      t("lesson.5.1"),
      t("lesson.5.2"),
      t("lesson.5.3"),
    ]; } } },
  { persona: 'archmage', memory: 0.72, typeMs: 200, mistake: 0.04, reactMs: 700,  thinkMs: 350, hp: 120, starMs: [200, 320], sealCapMs: 4000,
    style: { focus: 0.45, switch: 0.35, topN: 3 },
    lesson: { get title() { return t("lesson.6.title"); }, get lines() { return [
      t("lesson.6.1"),
      t("lesson.6.2"),
      t("lesson.6.3"),
    ]; } } },
];
/** Free battle (unlocked after the campaign): any persona, with the skill of one campaign level. */
export const FREE_DIFFICULTY = [
  { id: 'easy', get name() { return t("difficulty.easy"); }, level: 0 }, { id: 'normal', get name() { return t("difficulty.normal"); }, level: 2 }, { id: 'hard', get name() { return t("difficulty.hard"); }, level: 5 },
];

export const BOT_TUNING = {
  memoryFromWeight: 0.5,       // remember chance × weight^this (0 = taste doesn't affect memory), capped by memoryCap
  memoryCap: 0.97,
  noise: 0.25,                 // ± random share added to every rune's score, so the order changes from game to game
  denyShare: 0.5,              // how much the bot also values taking a rune away from you (your gain from it × this)
  lowHp: 40, lowHpHeart: 2,    // at or below lowHp, Hearts score × lowHpHeart
  highRank: 13, highRankBonus: 1.3,   // K and A are worth grabbing whatever the persona
  wrongPauseMs: 600,           // extra pause after a miss
  constellation: { baseMs: 600, perStarMs: [350, 550], capMs: 6000 },   // time to solve a Club puzzle: min(cap, base + stars × random in range); a level's starMs / sealCapMs win
  /** Adaptive (boss) taste, checked in order: the first rule that fits picks the persona to play like. */
  adaptive: { lowHp: 45, shield: 12, behindBy: 3 },
  /** Signature play in a focused round. The first signature rune of the round is grabbed with a faster reaction and typing;
   *  later ones only type a little faster. After one, the bot takes `gap` other runes before its signature counts again. */
  signature: {
    bonus: 2.5, bigRank: 11, bigBonus: 1.5,   // signature score × bonus; J and up × bigBonus more (a preference, not a rule)
    reactMult: 0.45, typeMult: 0.6,           // the first signature rune of the round
    laterTypeMult: 0.8,                       // later signature runes
    gap: 1, longGapChance: 0.25,              // other runes in between (sometimes one more)
    noGapKinds: ['word', 'number', 'diamond'],   // may be taken back to back (a Diamond does not use up the Shield)
    heartChain: { stillHurt: 12, chance: 0.5 },   // after a Heart, still missing ≥ stillHurt HP: this chance of another one right away
    heartGreedy: 0.15,                        // and this chance of no gap after a Heart whatever its health
    gapPenalty: 0.1,                          // during the gap its signature scores × this, so it really takes something else
    tiltOnDeny: 0.4,                          // you took the signature rune it was going for: chance it changes plan for the round
    smartSwitch: 0.5,                         // when it switches: share of the time it picks by situation (like the boss), else at random
  },
  pickSharpness: 2,                           // among the top N, chance ∝ score^this (higher = more often the best one)
  defaultStyle: { focus: 0.65, switch: 0.2, topN: 3 },
};

// ---------------------------------------------------------------- endless mode
/** Endless: opponents one after another until you lose. Your health carries over, with a small heal between waves.
 *  Waves 1-6 use the campaign levels' skill in order; after that every wave gets stronger by `growth`, down to the floors. */
export const ENDLESS = {
  playerHp: 100, healBetween: 25,
  foeHp: { start: 60, perWave: 10, max: 150 },
  bossEvery: 5, bossHpBonus: 30,                     // every 5th wave is the Archmage, with extra health
  growth: { memory: 0.03, memoryMax: 0.9, speed: 0.95, mistake: 0.005, mistakeMin: 0.02,
    typeMsMin: 140, thinkMsMin: 250, reactMsMin: 500, starMsMin: [150, 250], sealCapMsMin: 3000,
    focus: 0.02, focusMin: 0.35, switchMax: 0.45 },   // after wave 6: focus drops by this per wave, half of it going to switch
  score: {
    claim: 10,                                       // each rune you claim
    comboStep: 2, comboMax: 20,                      // + comboStep × claims in a row without a miss (capped); a miss resets it
    damage: 1,                                       // per point of damage that gets through to the opponent
    waveClear: 100,                                  // × the wave number, for winning a wave
    hpLeft: 2,                                       // per point of your health left when you win a wave
    bossMultiplier: 2,                               // boss waves: the clear bonus (wave + health) is doubled
  },
  recentRuns: 10,
};

