import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SPELLS, MOVES, moveFrame, bossForm } from '../js/game/spells.js';
import { PERSONAS } from '../js/rune/config.js';

const root = new URL('../', import.meta.url);
const pngSize = (file) => { const b = readFileSync(new URL(file, root)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('every opponent has a spell and a sheet of moves that fits the grid', () => {
  const blue = pngSize('assets/sprites/terrace/moves_blue.png'), cell = [blue[0] / MOVES.cols, blue[1] / MOVES.rows];
  for (const id of Object.keys(PERSONAS)) assert.equal(typeof SPELLS[id]?.fly, 'function', id);
  for (const id of ['blue', 'archmage2', ...Object.keys(PERSONAS)]) {
    assert.deepEqual(pngSize(`assets/sprites/terrace/moves_${id}.png`), blue, id);
    assert.deepEqual(pngSize(`assets/sprites/terrace/still_${id}.png`), cell, id);
  }
  for (const file of ['blue', 'red']) {
    const [w, h] = pngSize(`assets/sprites/terrace/moves_${file}.png`);
    assert.equal(w % MOVES.cols, 0); assert.equal(h % MOVES.rows, 0);
  }
});

test('a clip plays once and ends, a held clip stays on its last frame, idle loops', () => {
  const [row, count] = MOVES.cast, at = (act, now) => moveFrame(act, now);
  assert.deepEqual(at({ clip: 'cast', t0: 0, fps: 10 }, 0), { cell: row * MOVES.cols, done: false });
  assert.deepEqual(at({ clip: 'cast', t0: 0, fps: 10 }, 5000), { cell: row * MOVES.cols + count - 1, done: true });
  assert.deepEqual(at({ clip: 'cast', t0: 0, fps: 10, hold: true }, 5000), { cell: row * MOVES.cols + count - 1, done: false });
  assert.equal(at({ clip: 'cast', t0: 0, fps: 10, from: 3 }, 0).cell, row * MOVES.cols + 3);
  assert.deepEqual([0, 1000].map((now) => at(null, now).cell), [0, 0]);
});

test('both mages are drawn with square pixels that fill whole scene pixels', () => {
  const json = (f) => JSON.parse(readFileSync(new URL(f, root), 'utf8'));
  const red = json('data/actors.json').redMageBack, blue = json('data/terrace.json').layers.find((l) => l.id === 'blue');
  for (const [file, rect, px] of [['red', red.moves.rect, 7], ['blue', blue.moves.rect, 6]]) {
    const [w, h] = pngSize(`assets/sprites/terrace/moves_${file}.png`);
    assert.deepEqual([rect[2] / (w / MOVES.cols), rect[3] / (h / MOVES.rows)], [px, px], file);
  }
  assert.deepEqual(blue.sprite.rect, blue.moves.rect); assert.deepEqual(red.clips.idle.rect, red.moves.rect);
});

test('the boss changes at half health, stays changed when healed, and starts over in a new match', () => {
  assert.equal(bossForm(1, null, 120), 1); assert.equal(bossForm(1, 61, 120), 1);
  assert.equal(bossForm(1, 60, 120), 2); assert.equal(bossForm(2, 80, 120), 2);
  assert.equal(bossForm(2, 120, 120), 1); assert.equal(bossForm(1, 0, 120), 1); assert.equal(bossForm(2, 0, 120), 2);
});
