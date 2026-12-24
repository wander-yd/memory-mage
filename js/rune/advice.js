// One piece of advice after a lost single-player match, from what the player actually did.

/** tally: { claims, words, misses } for the whole match. Returns { id, n? }: the message key is `advice.${id}`. */
export function lossAdvice({ claims, words, misses }, rounds) {
  const perRound = claims / Math.max(1, rounds);
  if (perRound < 3) return { id: 'few', n: Math.round(perRound * 10) / 10 };
  if (misses > claims) return { id: 'misses' };
  if (words < claims / 2) return { id: 'words' };
  return { id: 'combo' };
}
