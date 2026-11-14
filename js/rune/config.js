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
  shieldPerNumber: 3,                             // every Number rune grants this much Shield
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
