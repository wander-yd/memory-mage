// Client-side view of the match. Host and Guest both feed authoritative messages through reduce().
// Messages carry full combat state, so a duplicate, late or missed message can never double-apply damage:
// stale rounds and already-seen sequence numbers are dropped, and a gap asks for a snapshot.
export const newClient = () => ({ phase: 'WAITING', roundId: 0, round: 0, seq: 0, deadline: 0, combat: null, board: null,
  winner: null, endReason: null, summary: null, ready: [false, false], challenge: null, needsSnapshot: false, you: 0 });

const fromSnapshot = (c, s, seq) => ({ ...c, you: s.you, phase: s.phase, roundId: s.roundId, round: s.round, deadline: s.deadline, combat: s.combat,
  board: s.board, winner: s.winner, endReason: s.endReason, endBy: s.endBy, summary: s.summary, sudden: !!s.sudden, endDetail: s.endDetail ?? null, ready: s.ready, seq,
  challenge: (() => { const k = s.combat.players[s.you]?.club; return k ? { id: k.id, stars: k.stars, seed: k.seed, target: s.you } : null; })(),
  needsSnapshot: false });

/** Returns { client, events } where events are only the ones that are new (safe to animate). */
export function reduce(c, msg) {
  if (msg.type === 'MATCH_ENDED') {
    if (c.phase === 'MATCH_END') return { client: c, events: [] };
    return { client: { ...fromSnapshot(c, msg.snapshot, Math.max(c.seq, msg.seq)), challenge: null }, events: [] };
  }
  if (msg.roundId < c.roundId) return { client: c, events: [] };            // old round: ignore
  if (msg.type === 'STATE_SNAPSHOT' && msg.seq >= c.seq) {                  // a snapshot is idempotent, so the same seq is fine
    return { client: fromSnapshot(c, msg.snapshot, msg.seq), events: [] };
  }
  if (msg.seq <= c.seq) return { client: c, events: [] };                   // duplicate or out-of-date
  if (msg.type === 'PHASE_CHANGED' || msg.type === 'STATE_SNAPSHOT') {
    return { client: fromSnapshot(c, msg.snapshot, msg.seq), events: [] };
  }
  if (msg.roundId > c.roundId) return { client: { ...c, needsSnapshot: true }, events: [] };   // we missed a round change
  const gap = msg.seq !== c.seq + 1;
  let next = { ...c, seq: msg.seq, needsSnapshot: c.needsSnapshot || gap, combat: msg.combat || c.combat };
  let events = [];
  if (msg.type === 'CLAIM_ACCEPTED' && c.board) {
    next.board = { runes: c.board.runes.map((r) => (r.id === msg.runeId
      ? { ...r, value: msg.value, claimedBy: msg.who === 0 ? 'player1' : 'player2' } : r)) };
  } else if (msg.type === 'DEADLINE') {
    next.deadline = msg.deadline;
  } else if (msg.type === 'COMBAT_EVENT') {
    events = msg.events;
  } else if (msg.type === 'CONSTELLATION_STARTED') {
    if (msg.target === c.you) next.challenge = { ...msg.challenge, target: msg.target };
  } else if (msg.type === 'CONSTELLATION_COMPLETED') {
    if (msg.who === c.you) next.challenge = null;
  }
  return { client: next, events };
}
