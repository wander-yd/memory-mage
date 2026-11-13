import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeTasks, scoreTask, combatStats, resolveRound, validAllocation, isOver, winner, SYMBOLS } from '../js/game/rules.js';

const die = (n) => (n - 1) / 6 + 0.01;                       // rng value that rolls n
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
const S = (fire, shield, lightning) => ({ fire, shield, lightning });

test('allocation must be whole seconds summing to 30', () => {
  assert.ok(validAllocation([10, 10, 10])); assert.ok(validAllocation([30, 0, 0]));
  assert.ok(!validAllocation([10, 10, 9])); assert.ok(!validAllocation([31, -1, 0])); assert.ok(!validAllocation([10.5, 9.5, 10]));
});
test('tasks: zero seconds disables a spell; item counts are right', () => {
  const t = makeTasks([20, 0, 10]);
  assert.deepEqual(t.map((x) => x.id), ['fire', 'lightning']);
  assert.equal(t[0].items.length, 4); assert.equal(t[1].items.length, 6);
  const sh = makeTasks([0, 30, 0])[0];
  assert.equal(new Set(sh.items).size, 8); assert.equal(sh.choices.length, 9);
  assert.equal(new Set(SYMBOLS).size, SYMBOLS.length);
});
test('scoring is positional and forgiving about case and spaces', () => {
  const task = { items: ['EMBER', 'RIVER', 'CROWN', 'FROST'] };
  assert.equal(scoreTask(task, [' ember ', 'river', 'FROST', 'CROWN']), 2);
  assert.equal(scoreTask(task, []), 0);
  assert.equal(scoreTask({ items: ['0', '1', '2'] }, ['0', '9', '2']), 2);
});
test('shield defence: one point per two symbols, capped at 4', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 7, 8].map((n) => combatStats(S(0, n, 0)).defense), [0, 0, 1, 1, 2, 3, 4]);
});
test('fireball damage is the dice total; shield blocks and reflects, rounded up', () => {
  const r = resolveRound([100, 100], [S(2, 0, 1), S(0, 8, 0)], seq(die(6), die(4)));
  const cast = r.events.find((e) => e.t === 'cast');
  assert.deepEqual([cast.damage, cast.blocked, cast.dealt, cast.reflected], [10, 4, 6, 1]);
  assert.deepEqual(r.hp, [99, 94]);
  assert.deepEqual(r.events.map((e) => e.t), ['shield', 'lightning', 'cast']);
});
test('no shield means nothing blocked and nothing reflected', () => {
  const r = resolveRound([100, 100], [S(1, 0, 0), S(0, 1, 0)], seq(die(3)));
  assert.deepEqual(r.hp, [100, 97]); assert.ok(!r.events.some((e) => e.t === 'shield'));
});
test('higher initiative strikes first and a knocked-out mage cannot answer', () => {
  const r = resolveRound([100, 5], [S(1, 0, 3), S(4, 0, 2)], seq(die(6), die(6), die(6), die(6), die(6)));
  assert.deepEqual(r.order, [0, 1]); assert.deepEqual(r.hp, [100, 0]);
  assert.deepEqual(r.events.map((e) => e.t), ['lightning', 'lightning', 'cast', 'fizzle', 'ko']);
});
test('lower-initiative player A goes second', () => {
  const r = resolveRound([100, 100], [S(1, 0, 0), S(1, 0, 4)], seq(die(2), die(5)));
  assert.deepEqual(r.order, [1, 0]);
  assert.deepEqual(r.events.filter((e) => e.t === 'cast').map((e) => e.who), [1, 0]);
  assert.deepEqual(r.hp, [95, 98]);
});
test('equal initiative: both fireballs land even if both are lethal', () => {
  const r = resolveRound([3, 3], [S(1, 0, 2), S(1, 0, 2)], seq(die(6), die(6)));
  assert.ok(r.simultaneous); assert.deepEqual(r.hp, [0, 0]);
  assert.equal(r.events.filter((e) => e.t === 'cast').length, 2); assert.equal(r.events.filter((e) => e.t === 'ko').length, 2);
});
test('reflected damage can knock out the caster', () => {
  const r = resolveRound([1, 100], [S(1, 0, 1), S(0, 2, 0)], seq(die(5)));
  assert.deepEqual(r.hp, [0, 96]); assert.deepEqual(r.events.at(-1), { t: 'ko', who: 0 });
});
test('hp never goes below zero and inputs are not mutated', () => {
  const hp = [2, 2], r = resolveRound(hp, [S(4, 0, 1), S(0, 0, 0)], seq(die(6)));
  assert.deepEqual(r.hp, [2, 0]); assert.deepEqual(hp, [2, 2]);
});
test('game end and winner', () => {
  assert.ok(!isOver(7, [50, 50])); assert.ok(isOver(8, [50, 50])); assert.ok(isOver(2, [0, 40]));
  assert.equal(winner([40, 10]), 0); assert.equal(winner([10, 40]), 1); assert.equal(winner([20, 20]), -1);
});
