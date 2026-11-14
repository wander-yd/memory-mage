import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBoard, allCoordinates, typeQuotas, redact } from '../js/rune/board.js';
import { checkAnswer } from '../js/rune/answers.js';
import { GRID, RANK_VALUE, BOARD_MIX } from '../js/rune/config.js';

test('grid has 49 unique coordinates', () => {
  const c = allCoordinates();
  assert.equal(c.length, 49); assert.equal(new Set(c).size, 49);
});
test('every board: 25 occupied, 24 empty, no duplicates, valid coordinates', () => {
  const valid = new Set(allCoordinates());
  for (let seed = 1; seed <= 300; seed++) {
    const b = generateBoard(seed), coords = b.runes.map((r) => r.coordinate);
    assert.equal(b.runes.length, GRID.occupied);
    assert.equal(new Set(coords).size, 25);
    assert.equal(allCoordinates().length - b.runes.length, 24);
    assert.ok(coords.every((c) => valid.has(c)));
    assert.equal(new Set(b.runes.map((r) => r.id)).size, 25);
    assert.ok(b.runes.every((r) => r.claimedBy === null));
  }
});
test('same seed gives identical boards, different seeds differ', () => {
  assert.deepEqual(generateBoard(42), generateBoard(42));
  assert.notDeepEqual(generateBoard(42).runes.map((r) => r.coordinate), generateBoard(43).runes.map((r) => r.coordinate));
});
test('mix follows the per-round table: poker ramps 4 → 8, rows add up to 25', () => {
  BOARD_MIX.forEach((m) => assert.equal(m.word + m.number + m.poker, 25));
  const want = { 1: [13, 8, 4], 2: [12, 8, 5], 3: [12, 7, 6], 4: [11, 7, 7], 5: [11, 6, 8], 9: [11, 6, 8], 15: [11, 6, 8] };
  for (const [round, [word, number, poker]] of Object.entries(want)) for (let seed = 1; seed <= 40; seed++) {
    const counts = { word: 0, number: 0, poker: 0 };
    generateBoard(seed, +round).runes.forEach((r) => { counts[r.type]++; });
    assert.deepEqual(counts, { word, number, poker }, `round ${round}`);
  }
});
test('suits stay even and ranks stay uniform over many boards', () => {
  const suit = {}, rank = {};
  for (let seed = 1; seed <= 2000; seed++) generateBoard(seed, 5).runes.filter((r) => r.type === 'poker').forEach((r) => {
    suit[r.value.slice(-1)] = (suit[r.value.slice(-1)] || 0) + 1; rank[r.value.slice(0, -1)] = (rank[r.value.slice(0, -1)] || 0) + 1;
  });
  Object.values(suit).forEach((n) => assert.equal(n, 4000, 'each suit exactly 2 of 8 cards'));
  const avg = 16000 / 13; Object.values(rank).forEach((n) => assert.ok(Math.abs(n - avg) / avg < 0.1, 'rank within 10% of even: ' + n));
  assert.equal(Object.keys(rank).length, 13);
});
test('poker cards are unique, well formed, and all four suits appear', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const cards = generateBoard(seed).runes.filter((r) => r.type === 'poker').map((r) => r.value);
    assert.equal(new Set(cards).size, cards.length);
    cards.forEach((c) => assert.ok(c.slice(0, -1) in RANK_VALUE && 'HDSC'.includes(c.slice(-1)), c));
    assert.equal(new Set(cards.map((c) => c.slice(-1))).size, 4, 'all four suits appear (4+ cards)');
  }
});
test('numbers are digit strings, words are lowercase letters and unique', () => {
  const b = generateBoard(7);
  for (let seed = 1; seed <= 50; seed++) {
    const nums = generateBoard(seed).runes.filter((r) => r.type === 'number').map((r) => r.value);
    nums.forEach((v) => assert.match(v, /^[0-9]$/)); assert.equal(new Set(nums).size, nums.length);
  }
  const words = b.runes.filter((r) => r.type === 'word').map((r) => r.value);
  words.forEach((w) => assert.match(w, /^[a-z]+$/)); assert.equal(new Set(words).size, words.length);
  assert.ok(new Set(words.map((w) => w.length)).size >= 3, 'lengths vary');
});
test('redact strips answers', () => {
  const r = redact(generateBoard(3));
  assert.ok(r.runes.every((x) => !('value' in x)) && r.seed === undefined);
});
test('answer checking: word/poker ignore case and whitespace, number is exact', () => {
  assert.ok(checkAnswer({ type: 'word', value: 'ember' }, '  EMBER '));
  assert.ok(checkAnswer({ type: 'poker', value: '10D' }, ' 10d'));
  assert.ok(checkAnswer({ type: 'poker', value: 'AC' }, 'ac'));
  assert.ok(checkAnswer({ type: 'number', value: '4071' }, ' 4071 '));
  assert.ok(!checkAnswer({ type: 'number', value: '4071' }, '471'));
  assert.ok(!checkAnswer({ type: 'number', value: '4071' }, '04071'));
  assert.ok(!checkAnswer({ type: 'word', value: 'ember' }, 'embers'));
  assert.ok(!checkAnswer({ type: 'poker', value: '7H' }, '7D'));
});
