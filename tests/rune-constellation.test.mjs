import test from 'node:test';
import assert from 'node:assert/strict';
import { makeConstellation, isValid, createProgress } from '../js/rune/constellation.js';

test('every star count and many seeds give a valid, solvable pattern', () => {
  for (let stars = 3; stars <= 12; stars++) for (let seed = 1; seed <= 200; seed++) {
    const p = makeConstellation(stars, seed);
    assert.equal(p.length, stars); assert.ok(isValid(p, stars), `stars=${stars} seed=${seed}`);
  }
});
test('deterministic: same seed, same pattern; different seeds differ', () => {
  assert.deepEqual(makeConstellation(6, 9), makeConstellation(6, 9));
  assert.notDeepEqual(makeConstellation(6, 9), makeConstellation(6, 10));
});
test('validator rejects a crossing path and a wrong count', () => {
  const bowtie = [{ x: 10, y: 10 }, { x: 90, y: 50 }, { x: 10, y: 50 }, { x: 90, y: 10 }];
  assert.ok(!isValid(bowtie, 4)); assert.ok(!isValid(makeConstellation(5, 1), 6));
});
test('progress only advances on the next star and completes in order', () => {
  const p = createProgress(3);
  assert.ok(!p.hit(2)); assert.ok(p.hit(0)); assert.ok(!p.hit(0)); assert.ok(p.hit(1)); assert.ok(!p.done); assert.ok(p.hit(2)); assert.ok(p.done);
  assert.ok(!p.hit(0));
});
