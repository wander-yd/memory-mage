// Host-side match controller. The Host is the only place rules run: it validates every claim, applies combat,
// and broadcasts authoritative results. Time is passed in (`now`, ms) so the whole thing is testable without timers.
// Player 0 is the Host, player 1 the Guest.
import { TIMING, CLUB_MIN_MS_PER_STAR } from './config.js';
import { generateBoard } from './board.js';
import { checkAnswer } from './answers.js';
import { newCombat, applyClaim, clearClub, resetRound } from './combat.js';

export const PHASE = { WAITING: 'WAITING', READY: 'READY', MEMORIZING: 'MEMORIZING', RECALLING: 'RECALLING',
  ROUND_END: 'ROUND_END', NEXT_ROUND: 'NEXT_ROUND', MATCH_END: 'MATCH_END' };
const REVEAL = new Set([PHASE.READY, PHASE.MEMORIZING, PHASE.ROUND_END, PHASE.MATCH_END]);
const OWNER = ['player1', 'player2'];

/** emit(message, to) is called with to = 'all' | 0 | 1. The caller delivers it (locally for the Host, over P2P for the Guest). */
export function createMatch({ emit, seedFn = () => (Math.random() * 2 ** 32) >>> 0 }) {
  const M = { phase: PHASE.WAITING, roundId: 0, round: 0, seq: 0, board: null, combat: newCombat(),
    ready: [false, false], connected: [false, false], deadline: 0, handled: new Map(), endReason: null, summary: null };

  const raw = (type, payload, to) => emit(structuredClone({ ...payload, type, seq: M.seq, roundId: M.roundId }), to);   // envelope fields always win
  /** A broadcast: takes the next sequence number, so every client sees an unbroken series. */
  const send = (type, payload = {}, to = 'all') => { M.seq++; raw(type, payload, to); };
  /** One event, a different payload per player, same sequence number (so neither client sees a gap). */
  const sendEach = (type, payloadFor) => { M.seq++; for (const who of [0, 1]) raw(type, payloadFor(who), who); };
  /** Replies meant for one player only (rejections, resync) never consume a sequence number. */
  const reply = (type, payload, who) => raw(type, payload, who);

  /** What a given player is allowed to know right now: answers only in phases where everyone may see them (or once claimed). */
  function view(who) {
    const open = REVEAL.has(M.phase);
    return {
      phase: M.phase, roundId: M.roundId, round: M.round, seq: M.seq, deadline: M.deadline, combat: M.combat,
      ready: [...M.ready], winner: M.combat.winner, endReason: M.endReason, summary: M.summary, you: who,
      board: M.board && { runes: M.board.runes.map((r) => (open || r.claimedBy
        ? { ...r } : { id: r.id, coordinate: r.coordinate, type: r.type, claimedBy: r.claimedBy })) },
    };
  }
  const phaseChanged = () => sendEach('PHASE_CHANGED', (who) => ({ snapshot: view(who) }));

  function startRound(now) {
    M.roundId++; M.round++; M.handled.clear(); M.summary = null;
    M.board = generateBoard(seedFn()); M.combat = resetRound(M.combat); M.ready = [false, false];
    M.phase = PHASE.READY; M.deadline = now + TIMING.readyTimeoutSeconds * 1000;
    phaseChanged();
  }
  function endRound(now, reason) {
    const count = (p) => M.board.runes.filter((r) => r.claimedBy === p).length;
    M.summary = { reason, claimed: [count(OWNER[0]), count(OWNER[1])], unclaimed: M.board.runes.filter((r) => !r.claimedBy).length,
      hp: M.combat.players.map((p) => p.hp), shield: M.combat.players.map((p) => p.shield) };
    M.phase = PHASE.ROUND_END; M.deadline = now + TIMING.roundEndSeconds * 1000; phaseChanged();
  }
  function endMatch(reason) {
    if (M.phase === PHASE.MATCH_END) return;
    M.phase = PHASE.MATCH_END; M.endReason = reason; M.deadline = 0;
    sendEach('MATCH_ENDED', (who) => ({ winner: M.combat.winner, reason, snapshot: view(who) }));
  }

  const reject = (who, claimId, reason) => { reply('CLAIM_REJECTED', { claimId, who, reason }, who); return { ok: false, reason }; };

  return {
    state: M, view,
    join(who, now) { M.connected[who] = true; if (M.connected[0] && M.connected[1] && M.phase === PHASE.WAITING) startRound(now); },
    /** A player lost their connection. Never leave the other side stuck in a half-finished match. */
    disconnect(who) { M.connected[who] = false; endMatch('disconnect'); },
    resync(who) { reply('STATE_SNAPSHOT', { snapshot: view(who) }, who); },

    ready(who, roundId, now) {
      if (roundId !== M.roundId || M.phase !== PHASE.READY) return;
      M.ready[who] = true;
      if (M.ready[0] && M.ready[1]) { M.phase = PHASE.MEMORIZING; M.deadline = now + TIMING.memorizeSeconds * 1000; phaseChanged(); }
    },

    /** Drive time-based transitions. Call on an interval. */
    tick(now) {
      if (M.phase === PHASE.READY && now >= M.deadline) return endMatch('ready-timeout');
      if (M.phase === PHASE.MEMORIZING && now >= M.deadline) {
        M.phase = PHASE.RECALLING; M.deadline = now + TIMING.recallSeconds * 1000; phaseChanged();
      } else if (M.phase === PHASE.RECALLING) {
        M.combat.players.forEach((p, who) => {            // an unfinished constellation must never deadlock the match
          if (p.club && now >= p.club.until) { M.combat = clearClub(M.combat, who); send('CONSTELLATION_COMPLETED', { who, timedOut: true, combat: M.combat }); }
        });
        if (now >= M.deadline) endRound(now, 'timer');
      } else if (M.phase === PHASE.ROUND_END && now >= M.deadline) {
        M.phase = PHASE.NEXT_ROUND; startRound(now);
      }
    },

    /** A claim intent from either player. Returns { ok, reason? }; everything else goes out through emit. */
    claim({ who, roundId, claimId, coordinate, answer }, now) {
      if (M.phase === PHASE.MATCH_END || M.phase !== PHASE.RECALLING) return reject(who, claimId, M.phase === PHASE.MEMORIZING ? 'too-early' : 'phase');
      if (roundId !== M.roundId) return reject(who, claimId, 'stale-round');
      const key = `${who}:${claimId}`;
      if (M.handled.has(key)) { const prev = M.handled.get(key); if (!prev.ok) reject(who, claimId, prev.reason); return prev; }   // replay: never apply twice
      const done = (r) => { M.handled.set(key, r); return r; };
      const rejectOnce = (reason) => done(reject(who, claimId, reason));
      if (M.combat.players[who].club) return rejectOnce('blocked');
      const rune = M.board.runes.find((r) => r.coordinate === coordinate);
      if (!rune) return rejectOnce('empty');
      if (rune.claimedBy) return rejectOnce('taken');
      if (!checkAnswer(rune, answer)) return rejectOnce('wrong');

      rune.claimedBy = OWNER[who];
      const { state, events } = applyClaim(M.combat, who, rune);
      M.combat = state;
      const club = events.find((e) => e.t === 'club');
      let started = null;
      if (club) {
        const c = M.combat.players[club.target].club;
        if (c.runeId === rune.id) {                        // this Club is the one in force (a smaller one does not replace a bigger one)
          c.id = `${M.roundId}:${rune.id}`; c.seed = M.roundId * 131 + Number(rune.id.slice(1)); c.startedAt = now; c.until = now + TIMING.clubTimeoutSeconds * 1000;
          started = { target: club.target, challenge: { id: c.id, stars: c.stars, seed: c.seed } };
        }
      }
      send('CLAIM_ACCEPTED', { claimId, who, runeId: rune.id, coordinate, runeType: rune.type, value: rune.value, combat: M.combat });
      send('COMBAT_EVENT', { events, combat: M.combat });
      if (started) send('CONSTELLATION_STARTED', { ...started, combat: M.combat });
      if (M.combat.winner != null) endMatch('ko');
      else if (!M.board.runes.some((r) => !r.claimedBy)) endRound(now, 'cleared');
      return done({ ok: true, runeId: rune.id });
    },

    /** The affected player says their constellation is finished. Host only trusts it if it is plausible. */
    constellationDone({ who, roundId, challengeId }, now) {
      const c = M.combat.players[who].club;
      if (roundId !== M.roundId || !c || c.id !== challengeId) return { ok: false, reason: 'no-challenge' };
      if (now - c.startedAt < c.stars * CLUB_MIN_MS_PER_STAR) return { ok: false, reason: 'too-fast' };
      M.combat = clearClub(M.combat, who);
      send('CONSTELLATION_COMPLETED', { who, combat: M.combat });
      return { ok: true };
    },
  };
}
