// Computer opponent for single player. It plays as one side of a normal match and sees exactly what a Guest sees:
// it gets the Host's messages through receive(), keeps its own client view with reduce(), and can only use runes it
// "remembered" while the board was face-up. Nothing here reads the Host's answers.
// Time is passed in (`now`, ms) and actions are only taken from tick(), never from inside receive(): receive() runs in
// the middle of the Host's own work (emit is synchronous), so acting there would re-enter the match.
import { PERSONAS, BOT_TUNING, COMBAT, VITALS, RANK_VALUE } from './config.js';
import { newClient, reduce } from './client.js';
import { mulberry32 } from './rng.js';

const SUIT_KIND = { D: 'diamond', S: 'spade', H: 'heart', C: 'club' };
/** The six kinds a persona can care about: word, number, and one per poker suit. */
export const kindOf = (type, value) => (type === 'poker' ? SUIT_KIND[String(value).slice(-1)] : type);
const rankOf = (value) => String(value).slice(0, -1);
const OWNER = ['player1', 'player2'];

/** A wrong answer of the same length, so the Host treats it as a real miss (not "keep typing"). */
export function corrupt(type, value, rng) {
  const pick = (list, not) => { const opts = list.filter((x) => x !== not); return opts[Math.floor(rng() * opts.length)]; };
  if (type === 'number') return pick('0123456789'.split(''), value);
  if (type === 'poker') return rankOf(value) + pick(['H', 'D', 'S', 'C'], value.slice(-1));
  const i = Math.floor(rng() * value.length), letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
  return value.slice(0, i) + pick(letters, value[i].toLowerCase()) + value.slice(i + 1);
}

/** Which persona's taste the boss plays with right now. */
export function adaptiveTaste(me, foe, claimed) {
  const A = BOT_TUNING.adaptive;
  if (me.hp <= A.lowHp) return PERSONAS.healer.weights;
  if (me.spade) return PERSONAS.thunder.weights;
  if (me.shield >= A.shield) return PERSONAS.ice.weights;
  if (claimed.foe >= claimed.me + A.behindBy) return PERSONAS.star.weights;
  return PERSONAS.fire.weights;
}

/** What a rune is worth to `p` (against `q`) right now, before taste. ctx.bestWord: best word damage the bot still remembers. */
export function worth(kind, value, p, q, ctx) {
  const rank = kind === 'word' || kind === 'number' ? null : rankOf(value);
  switch (kind) {
    case 'word': return value.length * COMBAT.wordDamagePerLetter * (p.spade ?? 1);
    case 'number': return COMBAT.shieldPerNumber;
    case 'diamond': return p.shield * COMBAT.rankMultiplier(rank);
    case 'spade': return Math.max(0, COMBAT.rankMultiplier(rank) - (p.spade ?? 1)) * Math.max(6, ctx.bestWord);
    case 'heart': return Math.max(1, Math.min(COMBAT.heal(rank), (p.maxHp ?? VITALS.maxHp) - p.hp));
    case 'club': { const stars = COMBAT.clubStars(rank); return q.club && q.club.stars >= stars ? stars * 0.3 : stars; }
    default: return 0;
  }
}

/**
 * createBot({ who, persona, skill, seed, actions })
 *   persona: a key of PERSONAS; skill: one CAMPAIGN entry (memory, typeMs, mistake, reactMs, thinkMs)
 *   actions: { claim(msg, now) → {ok, reason}, ready(roundId, now), constellationDone(msg, now) }, wired to the match.
 * Returns { receive(msg), tick(now), state }.
 */
export function createBot({ who = 1, persona = 'fire', skill, seed = (Math.random() * 2 ** 32) >>> 0, actions }) {
  const P = PERSONAS[persona], rng = mulberry32(seed), T = BOT_TUNING;
  const B = { client: newClient(), memory: new Map(), memRound: 0, readyRound: 0, recallRound: 0,
    next: 0, target: null, solving: null, claimSeq: 0, claims: 0, misses: 0 };
  const jitter = (ms) => ms * (0.75 + rng() * 0.5);

  /** Look at the face-up board once per round and decide what sticks. */
  function memorize(c) {
    B.memory.clear(); B.memRound = c.roundId;
    for (const r of c.board.runes) {
      if (r.value === undefined || r.claimedBy) continue;
      const w = P.weights[kindOf(r.type, r.value)] ?? 1;
      const chance = Math.min(T.memoryCap, skill.memory * w ** T.memoryFromWeight);
      if (rng() >= chance) continue;
      const value = rng() < skill.mistake ? corrupt(r.type, r.value, rng) : r.value;
      B.memory.set(r.coordinate, { type: r.type, value });
    }
  }

  function pickTarget(c) {
    const players = c.combat.players, me = players[who], foe = players[1 - who];
    const open = new Set(c.board.runes.filter((r) => !r.claimedBy).map((r) => r.coordinate));
    const known = [...B.memory].filter(([coord]) => open.has(coord));
    if (!known.length) return null;
    const count = (o) => c.board.runes.filter((r) => r.claimedBy === o).length;
    const taste = P.adaptive ? adaptiveTaste(me, foe, { me: count(OWNER[who]), foe: count(OWNER[1 - who]) }) : P.weights;
    const bestWord = Math.max(0, ...known.filter(([, m]) => m.type === 'word').map(([, m]) => m.value.length * COMBAT.wordDamagePerLetter));
    let best = null;
    for (const [coord, m] of known) {
      const kind = kindOf(m.type, m.value);
      let s = (worth(kind, m.value, me, foe, { bestWord }) + T.denyShare * worth(kind, m.value, foe, me, { bestWord })) * (taste[kind] ?? 1);
      if (kind === 'heart' && me.hp <= T.lowHp) s *= T.lowHpHeart;
      if (m.type === 'poker' && RANK_VALUE[rankOf(m.value)] >= T.highRank) s *= T.highRankBonus;
      s *= 1 + T.noise * (rng() * 2 - 1);
      if (!best || s > best.s) best = { coord, s, m };
    }
    return best;
  }

  return {
    state: B,
    receive(msg) { B.client = reduce(B.client, msg).client; },
    tick(now) {
      const c = B.client;
      if (c.phase === 'READY' && B.readyRound !== c.roundId) { B.readyRound = c.roundId; actions.ready(c.roundId, now); return; }
      if (c.phase === 'MEMORIZING' && B.memRound !== c.roundId && c.board) memorize(c);
      if (c.phase !== 'RECALLING' || !c.board || !c.combat) { B.target = null; B.solving = null; return; }
      if (B.recallRound !== c.roundId) { B.recallRound = c.roundId; B.next = now + jitter(skill.reactMs); B.target = null; }

      if (c.challenge) {                                   // sealed by a Club: solve the constellation, nothing else
        if (!B.solving || B.solving.id !== c.challenge.id) {
          const [lo, hi] = skill.starMs || T.constellation.perStarMs;
          const solveMs = T.constellation.baseMs + c.challenge.stars * (lo + rng() * (hi - lo));
          B.solving = { id: c.challenge.id, at: now + Math.min(skill.sealCapMs ?? T.constellation.capMs, solveMs) };
          B.target = null;
        }
        if (now >= B.solving.at) {
          const r = actions.constellationDone({ roundId: c.roundId, challengeId: c.challenge.id }, now);
          B.solving.at = now + (r && r.ok === false ? 1000 : 300);   // refused (too fast)? try again a bit later
          B.next = now + jitter(skill.thinkMs);
        }
        return;
      }
      B.solving = null;
      if (now < B.next) return;

      if (!B.target) {                                     // choose the next rune, then spend time "typing" it
        const t = pickTarget(c); if (!t) return;
        B.target = t.coord; B.next = now + t.m.value.length * jitter(skill.typeMs); return;
      }
      const coord = B.target, m = B.memory.get(coord); B.target = null;
      const rune = c.board.runes.find((r) => r.coordinate === coord);
      if (!m || !rune || rune.claimedBy) { B.memory.delete(coord); B.next = now + jitter(skill.thinkMs) / 2; return; }
      const res = actions.claim({ roundId: c.roundId, claimId: `bot-${c.roundId}-${++B.claimSeq}`, coordinate: coord, answer: m.value }, now) || {};
      if (res.ok) B.claims++;
      if (res.reason === 'wrong') B.misses++;
      if (res.ok || ['wrong', 'taken', 'empty', 'partial'].includes(res.reason)) B.memory.delete(coord);   // a miss means it misremembered: give up on it
      B.next = now + jitter(skill.thinkMs) + (res.reason === 'wrong' ? T.wrongPauseMs : 0);
    },
  };
}
