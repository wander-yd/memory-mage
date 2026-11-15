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

/** Which persona the boss plays like right now (also used when any bot switches plan "by situation"). */
export function adaptivePersona(me, foe, claimed) {
  const A = BOT_TUNING.adaptive;
  if (me.hp <= A.lowHp) return 'healer';
  if (me.spade) return 'thunder';
  if (me.shield >= A.shield) return 'ice';
  if (claimed.foe >= claimed.me + A.behindBy) return 'star';
  return 'fire';
}
/** A persona's signature right now: some change with the situation (Healer once hurt, Ice once its Shield is thick). */
export function signatureOf(persona, me) {
  const alt = persona.signatureAlt;
  if (!alt) return persona.signature;
  const on = alt.when === 'hurt' ? (me.maxHp ?? VITALS.maxHp) - me.hp >= alt.at : alt.when === 'shield' ? me.shield >= alt.at : false;
  return on ? alt.kind : persona.signature;
}
/** Which persona's taste the boss plays with right now. */
export const adaptiveTaste = (me, foe, claimed) => PERSONAS[adaptivePersona(me, foe, claimed)].weights;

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
 *   persona: a key of PERSONAS; skill: one CAMPAIGN entry (memory, typeMs, mistake, reactMs, thinkMs, starMs, sealCapMs, style)
 *   actions: { claim(msg, now) → {ok, reason}, ready(roundId, now), constellationDone(msg, now) }, wired to the match.
 * Returns { receive(msg), tick(now), state }.
 *
 * Each round starts with a plan (state.plan), rolled from skill.style when recall begins:
 *   focus  — plays its own taste; its signature runes score higher and the first one is grabbed fast;
 *            after a signature rune it takes `gap` other runes before the next one counts as signature again.
 *   switch — plays like another mage for the round (at random, or by situation like the boss). No speed-up.
 *   plain  — no favourite at all.
 * If you take the signature rune it was going for, a focused bot may switch plan for the rest of the round.
 */
export function createBot({ who = 1, persona = 'fire', skill, seed = (Math.random() * 2 ** 32) >>> 0, actions }) {
  const P = PERSONAS[persona], rng = mulberry32(seed), T = BOT_TUNING, SIG = T.signature;
  const style = skill.style || T.defaultStyle;
  const B = { client: newClient(), memory: new Map(), memRound: 0, readyRound: 0, recallRound: 0,
    next: 0, target: null, targetSig: false, targetKind: null, react: false, solving: null, claimSeq: 0, claims: 0, misses: 0, plan: null };
  const jitter = (ms) => ms * (0.75 + rng() * 0.5);
  const others = Object.keys(PERSONAS).filter((k) => k !== persona && !PERSONAS[k].adaptive);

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

  const switchTo = () => (rng() < SIG.smartSwitch ? 'adaptive' : others[Math.floor(rng() * others.length)]);
  function rollPlan() {
    const r = rng(), mode = r < style.focus ? 'focus' : r < style.focus + style.switch ? 'switch' : 'plain';
    const as = mode === 'focus' ? (P.adaptive ? 'adaptive' : persona) : mode === 'switch' ? switchTo() : null;
    return { mode, as, gap: 0, sigClaims: 0, tilted: false };
  }
  /** You took the signature rune it wanted: sometimes it gives up on its plan for the rest of the round. */
  function tilt() {
    const pl = B.plan;
    if (pl.mode !== 'focus' || pl.tilted || rng() >= SIG.tiltOnDeny) return;
    B.plan = { ...pl, mode: 'switch', as: switchTo(), tilted: true };
  }

  const count = (c, o) => c.board.runes.filter((r) => r.claimedBy === o).length;
  /** After a signature rune, how many other runes come first. Builders (words, numbers) none; a Heart depends on health. */
  function gapAfter(kind) {
    if (SIG.noGapKinds.includes(kind)) return 0;
    if (kind === 'heart') {
      const me = B.client.combat.players[who], missing = (me.maxHp ?? VITALS.maxHp) - me.hp;   // already healed: claims apply at once
      if (missing >= SIG.heartChain.stillHurt && rng() < SIG.heartChain.chance) return 0;
      if (rng() < SIG.heartGreedy) return 0;
    }
    return SIG.gap + (rng() < SIG.longGapChance ? 1 : 0);
  }
  /** The taste and signature the current plan plays with (the boss and "by situation" re-read the game every pick). */
  function lens(c, me, foe) {
    const pl = B.plan;
    if (!pl || pl.mode === 'plain') return { weights: null, sig: null };
    const key = pl.as === 'adaptive' ? adaptivePersona(me, foe, { me: count(c, OWNER[who]), foe: count(c, OWNER[1 - who]) }) : pl.as;
    const Q = PERSONAS[key], now = signatureOf(Q, me);
    // A taste that belongs to a situation (Healer's Hearts, Ice's Diamonds) only counts once that situation is on.
    const weights = Q.signatureAlt && now !== Q.signatureAlt.kind ? { ...Q.weights, [Q.signatureAlt.kind]: 1 } : Q.weights;
    return { weights, sig: pl.mode === 'focus' ? now : null };
  }

  function pickTarget(c) {
    const players = c.combat.players, me = players[who], foe = players[1 - who];
    const open = new Set(c.board.runes.filter((r) => !r.claimedBy).map((r) => r.coordinate));
    const known = [...B.memory].filter(([coord]) => open.has(coord));
    if (!known.length) return null;
    const { weights, sig } = lens(c, me, foe), sigOn = sig && B.plan.gap === 0, resting = sig && B.plan.gap > 0;
    const bestWord = Math.max(0, ...known.filter(([, m]) => m.type === 'word').map(([, m]) => m.value.length * COMBAT.wordDamagePerLetter));
    const scored = known.map(([coord, m]) => {
      const kind = kindOf(m.type, m.value), big = m.type === 'poker' && RANK_VALUE[rankOf(m.value)] >= SIG.bigRank;
      const isSig = !!sigOn && kind === sig;
      let s = (worth(kind, m.value, me, foe, { bestWord }) + T.denyShare * worth(kind, m.value, foe, me, { bestWord })) * (weights ? weights[kind] ?? 1 : 1);
      if (kind === 'heart' && me.hp <= T.lowHp) s *= T.lowHpHeart;
      if (m.type === 'poker' && RANK_VALUE[rankOf(m.value)] >= T.highRank) s *= T.highRankBonus;
      if (isSig) s *= SIG.bonus * (big ? SIG.bigBonus : 1);
      else if (resting && kind === sig) s *= SIG.gapPenalty;      // just took one: something else first
      s *= 1 + T.noise * (rng() * 2 - 1);
      return { coord, s, m, sig: isSig, kind };
    }).sort((a, b) => b.s - a.s);
    // Not always the very best: pick among the top few, better ones more often.
    const top = scored.slice(0, Math.max(1, style.topN || 1)), w = top.map((t) => Math.max(t.s, 1e-6) ** T.pickSharpness);
    let r = rng() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < top.length; i++) { r -= w[i]; if (r <= 0) return top[i]; }
    return top[top.length - 1];
  }

  return {
    state: B,
    receive(msg) { B.client = reduce(B.client, msg).client; },
    tick(now) {
      const c = B.client;
      if (c.phase === 'READY' && B.readyRound !== c.roundId) { B.readyRound = c.roundId; actions.ready(c.roundId, now); return; }
      if (c.phase === 'MEMORIZING' && B.memRound !== c.roundId && c.board) memorize(c);
      if (c.phase !== 'RECALLING' || !c.board || !c.combat) { B.target = null; B.solving = null; return; }
      if (B.recallRound !== c.roundId) {                  // recall starts: roll the round's plan; the first pick pays the reaction time
        B.recallRound = c.roundId; B.plan = rollPlan(); B.next = now; B.target = null; B.react = true;
      }

      if (c.challenge) {                                   // sealed by a Club: solve the constellation, nothing else
        if (!B.solving || B.solving.id !== c.challenge.id) {
          const [lo, hi] = skill.starMs || T.constellation.perStarMs;
          const solveMs = T.constellation.baseMs + c.challenge.stars * (lo + rng() * (hi - lo));
          B.solving = { id: c.challenge.id, at: now + Math.min(skill.sealCapMs ?? T.constellation.capMs, solveMs) };
          B.target = null; B.react = false;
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
        const first = t.sig && B.plan.sigClaims === 0;     // the round's first signature rune: pounce
        const react = B.react ? jitter(skill.reactMs) * (first ? SIG.reactMult : 1) : 0;
        const typeMult = t.sig ? (first ? SIG.typeMult : SIG.laterTypeMult) : 1;
        B.react = false; B.target = t.coord; B.targetSig = t.sig; B.targetKind = t.kind;
        B.next = now + react + t.m.value.length * jitter(skill.typeMs) * typeMult; return;
      }
      const coord = B.target, m = B.memory.get(coord), wasSig = B.targetSig; B.target = null; B.targetSig = false;   // targetKind stays until the next pick: gapAfter() reads it
      const rune = c.board.runes.find((r) => r.coordinate === coord);
      if (!m || !rune || rune.claimedBy) {
        if (wasSig && rune?.claimedBy === OWNER[1 - who]) tilt();
        B.memory.delete(coord); B.next = now + jitter(skill.thinkMs) / 2; return;
      }
      const res = actions.claim({ roundId: c.roundId, claimId: `bot-${c.roundId}-${++B.claimSeq}`, coordinate: coord, answer: m.value }, now) || {};
      if (res.ok) {
        B.claims++;
        if (wasSig) { B.plan.sigClaims++; B.plan.gap = gapAfter(B.targetKind); }
        else if (B.plan.gap > 0) B.plan.gap--;
      }
      if (res.reason === 'taken' && wasSig) tilt();
      if (res.reason === 'wrong') B.misses++;
      if (res.ok || ['wrong', 'taken', 'empty', 'partial'].includes(res.reason)) B.memory.delete(coord);   // a miss means it misremembered: give up on it
      B.next = now + jitter(skill.thinkMs) + (res.reason === 'wrong' ? T.wrongPauseMs : 0);
    },
  };
}
