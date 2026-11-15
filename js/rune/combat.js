// Combat rules. Pure and deterministic: applyClaim(state, who, rune) returns a NEW state plus an ordered event list.
// Only the Host calls this; clients just play the events back.
import { COMBAT, VITALS } from './config.js';
import { parseCard } from './answers.js';

/** A player's starting state. hp/maxHp default to VITALS; single player can give the computer opponent more (a boss). */
export const newPlayer = ({ hp = VITALS.startHp, maxHp = VITALS.maxHp } = {}) => ({ hp, maxHp, shield: 0, spade: null, club: null });
export const newCombat = (vitals = [{}, {}]) => ({ players: [newPlayer(vitals[0]), newPlayer(vitals[1])], winner: null });
const clone = (s) => ({ ...s, players: s.players.map((p) => ({ ...p, club: p.club && { ...p.club } })) });

/** Shield absorbs first, the rest hits HP. Returns what happened. */
function hit(target, amount) {
  const blocked = Math.min(target.shield, amount), dealt = amount - blocked;
  target.shield -= blocked; target.hp = Math.max(0, target.hp - dealt);
  return { blocked, dealt };
}

export function applyClaim(stateIn, who, rune) {
  if (stateIn.winner != null) return { state: stateIn, events: [] };
  const state = clone(stateIn), me = state.players[who], foe = state.players[1 - who], events = [];
  const strike = (kind, base, damage, extra = {}) => {
    const { blocked, dealt } = hit(foe, damage);
    events.push({ t: 'attack', kind, who, target: 1 - who, runeId: rune.id, base, damage, blocked, dealt,
      hp: [state.players[0].hp, state.players[1].hp], shield: [state.players[0].shield, state.players[1].shield], ...extra });
  };

  if (rune.type === 'word') {
    const base = rune.value.length * COMBAT.wordDamagePerLetter, mult = me.spade ?? 1;
    me.spade = null;                                          // the buff is spent by the next Word
    strike('word', base, Math.round(base * mult), { mult });
  } else if (rune.type === 'number') {
    const gain = COMBAT.shieldPerNumber;
    me.shield += gain;
    events.push({ t: 'shield', who, runeId: rune.id, gain, shield: [state.players[0].shield, state.players[1].shield] });
  } else {
    const { rank, suit } = parseCard(rune.value);
    if (suit === 'D') {                                       // Diamond: hits for Shield × mult and keeps the Shield
      const mult = COMBAT.rankMultiplier(rank);
      strike('diamond', me.shield, Math.round(me.shield * mult), { mult });
    } else if (suit === 'S') {                                // Spade: a newer one replaces the old multiplier
      me.spade = COMBAT.rankMultiplier(rank);
      events.push({ t: 'spade', who, runeId: rune.id, mult: me.spade });
    } else if (suit === 'H') {
      const amount = COMBAT.heal(rank), before = me.hp;
      me.hp = Math.min(me.maxHp ?? VITALS.maxHp, me.hp + amount);
      events.push({ t: 'heal', who, runeId: rune.id, amount: me.hp - before, hp: [state.players[0].hp, state.players[1].hp] });
    } else {                                                  // Club: blocks the opponent; the bigger puzzle wins, no stacking
      const stars = COMBAT.clubStars(rank);
      if (!foe.club || stars > foe.club.stars) foe.club = { stars, from: who, runeId: rune.id };
      events.push({ t: 'club', who, target: 1 - who, runeId: rune.id, stars: foe.club.stars });
    }
  }
  state.players.forEach((p, i) => {
    if (p.hp <= 0 && state.winner == null) { state.winner = 1 - i; events.push({ t: 'ko', who: i }); }
  });
  const after = state.players.map((p) => ({ hp: p.hp, shield: p.shield, spade: p.spade, club: p.club && { stars: p.club.stars } }));
  events.forEach((e) => { e.after = after; });               // what the HUD should show once this event lands
  return { state, events };
}

/** The opponent finished their constellation. */
export function clearClub(stateIn, who) {
  const state = clone(stateIn); state.players[who].club = null; return state;
}
/** Round boundary: HP and Shield carry over, temporary buffs and challenges do not. */
export function resetRound(stateIn) {
  const state = clone(stateIn); state.players.forEach((p) => { p.spade = null; p.club = null; }); return state;
}
