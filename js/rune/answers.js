// Answer normalisation and checking, plus helpers to read a poker card.
import { RANK_VALUE } from './config.js';

/** Trim stray whitespace; words and cards ignore case, numbers must match digit for digit. */
export function normalize(type, input) {
  const s = String(input == null ? '' : input).trim();
  return type === 'number' ? s : s.toUpperCase();
}
export const checkAnswer = (rune, input) => normalize(rune.type, input) === normalize(rune.type, rune.value);

export function parseCard(value) {
  const s = String(value).toUpperCase(), suit = s.slice(-1), rank = s.slice(0, -1);
  if (!(rank in RANK_VALUE) || !'HDSC'.includes(suit)) throw new Error('bad card ' + value);
  return { rank, suit, value: RANK_VALUE[rank] };
}
