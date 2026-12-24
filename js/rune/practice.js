// The one-minute practice for new players: no clock and no opponent racing you.
// It speaks the same messages as createMatch(), so the page, the board and the stage treat it like any other match.
import { COMBAT } from './config.js';
import { checkAnswer, normalize } from './answers.js';
import { newCombat, applyClaim } from './combat.js';

/** Steps in order. goal = correct answers needed to move on. The opponent's health is set so that whatever is claimed in
 *  'pick', it survives until 'finish' and the last word always wins (checked in tests/rune-practice.test.mjs). */
export const PRACTICE = {
  foeHp: 28,
  nextMs: 1300,                                            // time to watch the spell land before the next board
  steps: [
    { id: 'first', goal: 1, runes: [['D4', 'word', 'fire']] },
    { id: 'pick', goal: 3, runes: [['B2', 'word', 'sun'], ['D3', 'number', '7'], ['F2', 'word', 'sky'], ['C5', 'number', '4'], ['E5', 'word', 'gem']] },
    { id: 'shield', goal: 1, runes: [['D4', 'number', '8']] },
    { id: 'finish', goal: 1, runes: [['D4', 'word', 'thunder']] },
  ],
};

/** emit(message) delivers to the one player. Player 0 is the learner; player 1 never acts. */
export function createPractice({ emit }) {
  const P = { phase: 'WAITING', step: -1, seq: 0, board: null, nextAt: null,
    combat: newCombat([{}, { hp: PRACTICE.foeHp, maxHp: PRACTICE.foeHp }]) };
  const claimed = () => P.board.runes.filter((r) => r.claimedBy).length;
  const send = (type, payload) => emit(structuredClone({ ...payload, type, seq: ++P.seq, roundId: P.step + 1 }));
  function view() {
    const open = P.phase !== 'RECALLING';
    return { phase: P.phase, roundId: P.step + 1, round: 1, seq: P.seq, deadline: 0, combat: P.combat, ready: [true, true],
      winner: P.combat.winner, endReason: P.phase === 'MATCH_END' ? 'practice' : null, summary: null, you: 0, sudden: false,
      board: { runes: P.board.runes.map((r) => (open || r.claimedBy ? { ...r } : { id: r.id, coordinate: r.coordinate, type: r.type, claimedBy: null })) } };
  }
  function setPhase(phase) { P.phase = phase; send('PHASE_CHANGED', { snapshot: view() }); }
  function nextStep() {
    P.step++; P.nextAt = null;
    P.board = { runes: PRACTICE.steps[P.step].runes.map(([coordinate, type, value], i) => ({ id: `p${i}`, coordinate, type, value, claimedBy: null })) };
    setPhase('MEMORIZING');
  }
  const reject = (claimId, reason) => { emit({ type: 'CLAIM_REJECTED', claimId, who: 0, reason, seq: P.seq, roundId: P.step + 1 }); return { ok: false, reason }; };

  return {
    state: P,
    start: nextStep,
    /** What the page shows about the current step. target = the only cell to type in, when there is just one. */
    progress() {
      const s = PRACTICE.steps[P.step];
      return { id: s.id, goal: s.goal, done: claimed(), waiting: P.nextAt != null, target: s.runes.length === 1 ? s.runes[0][0] : null };
    },
    /** The player has finished looking: hide the answers. */
    hide() { if (P.phase === 'MEMORIZING') setPhase('RECALLING'); },
    /** Forgot? Show the board again; claimed runes stay claimed. */
    look() { if (P.phase === 'RECALLING' && P.nextAt == null) setPhase('MEMORIZING'); },
    claim({ claimId, coordinate, answer }, now) {
      if (P.phase !== 'RECALLING' || P.nextAt != null) return reject(claimId, 'phase');
      const rune = P.board.runes.find((r) => r.coordinate === coordinate);
      if (!rune || rune.claimedBy) return reject(claimId, rune ? 'taken' : 'empty');
      if (!checkAnswer(rune, answer)) {
        return reject(claimId, normalize(rune.type, answer).length < normalize(rune.type, rune.value).length ? 'partial' : 'wrong');
      }
      rune.claimedBy = 'player1';
      const { state, events } = applyClaim(P.combat, 0, rune);
      P.combat = state;
      if (claimed() >= PRACTICE.steps[P.step].goal) P.nextAt = now + PRACTICE.nextMs;
      send('CLAIM_ACCEPTED', { claimId, who: 0, runeId: rune.id, coordinate, runeType: rune.type, value: rune.value, combat: P.combat });
      send('COMBAT_EVENT', { events, combat: P.combat });
      return { ok: true, runeId: rune.id };
    },
    tick(now) {
      if (P.nextAt == null || now < P.nextAt) return;
      if (P.step + 1 < PRACTICE.steps.length) { nextStep(); return; }
      P.nextAt = null; P.phase = 'MATCH_END';
      send('MATCH_ENDED', { winner: P.combat.winner, reason: 'practice', snapshot: view() });
    },
  };
}

/** Most and least damage the player can do before the last step (used to keep PRACTICE.foeHp right). */
export function practiceDamageRange() {
  const dmg = ([, type, value]) => (type === 'word' ? value.length * COMBAT.wordDamagePerLetter : 0);
  const totals = PRACTICE.steps.slice(0, -1).map((s) => { const d = s.runes.map(dmg).sort((a, b) => a - b); return [d.slice(0, s.goal), d.slice(-s.goal)].map((x) => x.reduce((a, b) => a + b, 0)); });
  return { min: totals.reduce((a, t) => a + t[0], 0), max: totals.reduce((a, t) => a + t[1], 0), last: dmg(PRACTICE.steps.at(-1).runes[0]) };
}
