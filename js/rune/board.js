// Rune board generation. Pure: the Host calls generateBoard(seed, round) and sends the result to the Guest.
import { GRID, TYPE_WEIGHTS, SUITS, RANKS, NUMBERS, WORDS, mixForRound } from './config.js';
import { mulberry32, shuffle, randInt } from './rng.js';

export const allCoordinates = () => GRID.cols.flatMap((c) => Array.from({ length: GRID.rows }, (_, r) => `${c}${r + 1}`));

/** Split `total` into per-type counts proportional to weights (largest remainder), so the mix is fixed, not random. */
export function typeQuotas(total, weights = TYPE_WEIGHTS) {
  const sum = Object.values(weights).reduce((a, b) => a + b, 0);
  const raw = Object.entries(weights).map(([type, w]) => ({ type, exact: total * w / sum }));
  const out = Object.fromEntries(raw.map((r) => [r.type, Math.floor(r.exact)]));
  let left = total - Object.values(out).reduce((a, b) => a + b, 0);
  for (const r of [...raw].sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)))) {
    if (left <= 0) break;
    out[r.type]++; left--;
  }
  return out;
}

function makeWords(n, rng) {
  // Sample across lengths so long and short words both appear.
  const byLen = {};
  WORDS.forEach((w) => { (byLen[w.length] ||= []).push(w); });
  const lens = shuffle(Object.keys(byLen), rng), picked = new Set(), out = [];
  for (let i = 0; out.length < n; i++) {
    const pool = byLen[lens[i % lens.length]].filter((w) => !picked.has(w));
    if (!pool.length) { if (i > lens.length * 20) break; continue; }
    const w = pool[Math.floor(rng() * pool.length)];
    picked.add(w); out.push(w);
  }
  return out;
}
function makeNumbers(n, rng) {
  const seen = new Set(), out = [];
  while (out.length < n) {
    const digits = randInt(rng, NUMBERS.minDigits, NUMBERS.maxDigits);
    let s = String(randInt(rng, digits === 1 ? 0 : 1, 9));     // a lone digit may be 0; longer numbers never start with 0
    for (let i = 1; i < digits; i++) s += String(randInt(rng, 0, 9));
    if (!seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out;
}
function makeCards(n, rng, allowed = SUITS.map((s) => s.id)) {
  // Suits are dealt round-robin from a shuffled order; every card on a board is unique.
  const suits = shuffle(allowed, rng), seen = new Set(), out = [];
  while (out.length < n) {                                  // the suit only moves on once a card is accepted, so suits stay even
    const card = `${RANKS[Math.floor(rng() * RANKS.length)]}${suits[out.length % suits.length]}`;
    if (!seen.has(card)) { seen.add(card); out.push(card); }
  }
  return out;
}

/**
 * Build a board. Returns { seed, runes } where runes is an array of
 * { id, coordinate, type, value, claimedBy } for the occupied cells only.
 * The 49-coordinate grid is allCoordinates(); coordinates missing from runes are empty.
 */
export function generateBoard(seed = (Math.random() * 2 ** 32) >>> 0, round = 1, { suits } = {}) {
  const rng = mulberry32(seed);
  const quotas = { ...mixForRound(round) };
  // A campaign level can limit which suits appear (teaching one at a time). No suits at all: the poker share is
  // split between words and numbers, so a board still holds 25 runes.
  if (suits && !suits.length) { quotas.word += Math.ceil(quotas.poker / 2); quotas.number += Math.floor(quotas.poker / 2); quotas.poker = 0; }
  const values = {
    word: makeWords(quotas.word, rng), number: makeNumbers(quotas.number, rng), poker: makeCards(quotas.poker, rng, suits && suits.length ? suits : undefined),
  };
  const items = shuffle(Object.entries(values).flatMap(([type, vs]) => vs.map((value) => ({ type, value }))), rng);
  const coords = shuffle(allCoordinates(), rng).slice(0, GRID.occupied);
  const runes = coords.map((coordinate, i) => ({
    id: `r${i}`, coordinate, type: items[i].type, value: items[i].value, claimedBy: null,
  }));
  return { seed, runes };
}

export const runeAt = (board, coordinate) => board.runes.find((r) => r.coordinate === coordinate) || null;
export const unclaimedCount = (board) => board.runes.filter((r) => !r.claimedBy).length;

/** What a Guest may hold during recall: everything except the answers. */
export const redact = (board) => ({
  seed: undefined,
  runes: board.runes.map(({ id, coordinate, type, claimedBy }) => ({ id, coordinate, type, claimedBy })),
});
