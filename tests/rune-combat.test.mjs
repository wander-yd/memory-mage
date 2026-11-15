import test from 'node:test';
import assert from 'node:assert/strict';
import { newCombat, applyClaim, clearClub, resetRound } from '../js/rune/combat.js';
import { COMBAT } from '../js/rune/config.js';

const rune = (type, value, id = 'x') => ({ id, type, value, coordinate: 'A1', claimedBy: null });
const give = (s, who, patch) => { const c = structuredClone(s); Object.assign(c.players[who], patch); return c; };

test('word damage scales with length', () => {
  const d = (w) => applyClaim(newCombat(), 0, rune('word', w)).events[0].dealt;
  assert.equal(d('sun'), 6); assert.equal(d('ember'), 10); assert.equal(d('butterfly'), 18);
  assert.ok(d('sun') < d('ember') && d('ember') < d('butterfly'));
});
test('number grants shield', () => {
  for (const d of ['0', '4', '9']) {
    const { state, events } = applyClaim(newCombat(), 1, rune('number', d));
    assert.equal(state.players[1].shield, COMBAT.shieldPerNumber); assert.equal(events[0].gain, COMBAT.shieldPerNumber); assert.equal(events[0].t, 'shield');
  }
  let s = newCombat(); for (const d of ['1', '2']) s = applyClaim(s, 0, rune('number', d)).state;
  assert.equal(s.players[0].shield, 2 * COMBAT.shieldPerNumber);
});
test('shield absorbs damage before HP', () => {
  const s = give(newCombat(), 1, { shield: 8 });
  const { state, events } = applyClaim(s, 0, rune('word', 'ember'));   // 10 dmg
  assert.equal(state.players[1].shield, 0); assert.equal(state.players[1].hp, 98);
  assert.equal(events[0].blocked, 8); assert.equal(events[0].dealt, 2);
});
test('diamond: shield × multiplier, shield not consumed, opponent shield absorbs', () => {
  const s = give(newCombat(), 0, { shield: 20 });
  const a = applyClaim(s, 0, rune('poker', 'AD'));
  assert.equal(a.events[0].damage, 48); assert.equal(a.state.players[0].shield, 20);
  assert.equal(a.state.players[1].hp, 52);
  assert.equal(applyClaim(s, 0, rune('poker', '2D')).events[0].damage, 24);   // 20 × 1.2
  const b = applyClaim(give(s, 1, { shield: 30 }), 0, rune('poker', 'AD'));
  assert.equal(b.state.players[1].shield, 0); assert.equal(b.state.players[1].hp, 100 - 18);
  assert.equal(applyClaim(newCombat(), 0, rune('poker', 'AD')).events[0].damage, 0);   // no shield, no damage
});
test('spade multiplies only the next word, then is consumed; newer spade replaces older', () => {
  let r = applyClaim(newCombat(), 0, rune('poker', 'AS'));
  assert.equal(r.state.players[0].spade, 2.4);
  r = applyClaim(r.state, 0, rune('word', 'ember'));          // 10 base
  assert.equal(r.events[0].damage, 24); assert.equal(r.state.players[0].spade, null);
  r = applyClaim(r.state, 0, rune('word', 'ember'));
  assert.equal(r.events[0].damage, 10);
  let s = applyClaim(newCombat(), 0, rune('poker', 'AS')).state;
  s = applyClaim(s, 0, rune('poker', '2S')).state;
  assert.ok(Math.abs(s.players[0].spade - 1.2) < 1e-9);
  const other = applyClaim(applyClaim(newCombat(), 0, rune('poker', 'AS')).state, 0, rune('number', '99')).state;
  assert.equal(other.players[0].spade, 2.4);                  // a number does not use it up
});
test('heart heals by rank and respects max HP', () => {
  let s = give(newCombat(), 0, { hp: 50 });
  assert.equal(applyClaim(s, 0, rune('poker', '2H')).state.players[0].hp, 52);
  assert.equal(applyClaim(s, 0, rune('poker', '10H')).state.players[0].hp, 60);
  assert.equal(applyClaim(s, 0, rune('poker', 'JH')).state.players[0].hp, 61);
  assert.equal(applyClaim(s, 0, rune('poker', 'AH')).state.players[0].hp, 64);
  s = give(newCombat(), 0, { hp: 95 });
  const r = applyClaim(s, 0, rune('poker', 'AH'));
  assert.equal(r.state.players[0].hp, 100); assert.equal(r.events[0].amount, 5);
});
test('club blocks the opponent, scales with rank, larger puzzle wins, clears', () => {
  let r = applyClaim(newCombat(), 0, rune('poker', '2C'));
  assert.equal(r.state.players[1].club.stars, 2); assert.equal(r.state.players[0].club, null);
  assert.equal(applyClaim(newCombat(), 0, rune('poker', '10C')).state.players[1].club.stars, 10);
  assert.equal(applyClaim(newCombat(), 0, rune('poker', 'JC')).state.players[1].club.stars, 11);
  r = applyClaim(r.state, 0, rune('poker', 'AC')); assert.equal(r.state.players[1].club.stars, 14);
  r = applyClaim(r.state, 0, rune('poker', '5C')); assert.equal(r.state.players[1].club.stars, 14);   // smaller does not replace
  assert.equal(clearClub(r.state, 1).players[1].club, null);
});
test('KO ends the match once and later claims do nothing', () => {
  const s = give(newCombat(), 1, { hp: 5 });
  const r = applyClaim(s, 0, rune('word', 'ember'));
  assert.equal(r.state.winner, 0); assert.ok(r.events.some((e) => e.t === 'ko' && e.who === 1));
  assert.deepEqual(applyClaim(r.state, 1, rune('word', 'ember')).events, []);
});
test('input state is never mutated; round reset keeps hp/shield only', () => {
  const s = give(newCombat(), 0, { shield: 10 });
  const copy = structuredClone(s); applyClaim(s, 0, rune('word', 'ember')); assert.deepEqual(s, copy);
  let t = applyClaim(give(newCombat(), 0, { shield: 7, hp: 80 }), 0, rune('poker', 'AS')).state;
  t = applyClaim(t, 0, rune('poker', 'AC')).state;
  const r = resetRound(t);
  assert.equal(r.players[0].spade, null); assert.equal(r.players[1].club, null);
  assert.equal(r.players[0].hp, 80); assert.equal(r.players[0].shield, 7);
});
