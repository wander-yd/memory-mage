import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBoard } from '../js/rune/board.js';
import { createMatch, PHASE } from '../js/rune/match.js';
import { CAMPAIGN, TIMING, mixForRound } from '../js/rune/config.js';

test('suits: [] gives words and numbers only, still 25 runes', () => {
  for (let seed = 1; seed < 30; seed++) for (const round of [1, 5]) {
    const b = generateBoard(seed, round, { suits: [] });
    assert.equal(b.runes.length, 25);
    assert.ok(b.runes.every((r) => r.type !== 'poker'));
  }
});

test('a suit list limits the cards to those suits, keeping the round mix', () => {
  for (let seed = 1; seed < 30; seed++) {
    const b = generateBoard(seed, 5, { suits: ['D'] }), cards = b.runes.filter((r) => r.type === 'poker');
    assert.equal(cards.length, mixForRound(5).poker);
    assert.ok(cards.every((r) => r.value.endsWith('D')));
    assert.equal(new Set(cards.map((r) => r.value)).size, cards.length, 'cards stay unique');
  }
});

test('no options: the board is exactly what it was', () => {
  assert.deepEqual(generateBoard(42, 3), generateBoard(42, 3, {}));
});

test('each campaign level adds one suit and has a lesson', () => {
  CAMPAIGN.forEach((lv, i) => {
    assert.ok(lv.lesson && lv.lesson.title && lv.lesson.lines.length, `level ${i + 1} has a lesson`);
    if (i > 0 && i < 5) assert.equal(lv.suits.length, CAMPAIGN[i - 1].suits.length + 1);
  });
});

test('a match can use a longer memorize phase and pass board options through', () => {
  let t = 0;
  const m = createMatch({ emit: () => {}, seedFn: () => 7, board: { suits: [] }, memorizeSeconds: 22 });
  m.join(0, t); m.join(1, t);
  assert.ok(m.state.board.runes.every((r) => r.type !== 'poker'));
  m.ready(0, m.state.roundId, t); m.ready(1, m.state.roundId, t);
  t += TIMING.startCountdownSeconds * 1000; m.tick(t);
  assert.equal(m.state.phase, PHASE.MEMORIZING);
  t += TIMING.memorizeSeconds * 1000; m.tick(t);
  assert.equal(m.state.phase, PHASE.MEMORIZING, 'still memorizing after the usual 15 s');
  t += 7000; m.tick(t);
  assert.equal(m.state.phase, PHASE.RECALLING);
});
