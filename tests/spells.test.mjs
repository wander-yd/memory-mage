import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SPELLS, MOVES, moveFrame } from '../js/game/spells.js';
import { PERSONAS } from '../js/rune/config.js';

const root = new URL('../', import.meta.url);
const pngSize = (file) => { const b = readFileSync(new URL(file, root)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('every opponent has a spell and a sheet of moves that fits the grid', () => {
  const blue = pngSize('assets/sprites/terrace/moves_blue.png');
  for (const id of Object.keys(PERSONAS)) {
    assert.equal(typeof SPELLS[id]?.fly, 'function', id);
    assert.deepEqual(pngSize(`assets/sprites/terrace/moves_${id}.png`), blue, id);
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
