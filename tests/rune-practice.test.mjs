import test from 'node:test';
import assert from 'node:assert/strict';
import { createPractice, practiceDamageRange, PRACTICE } from '../js/rune/practice.js';
import { newClient, reduce } from '../js/rune/client.js';
import { lossAdvice } from '../js/rune/advice.js';

function run() {
  const s = { client: newClient(), rejected: [], now: 0, id: 0 };
  s.p = createPractice({ emit: (m) => { if (m.type === 'CLAIM_REJECTED') s.rejected.push(m.reason); else s.client = reduce(s.client, m).client; } });
  s.type = (coordinate, answer) => s.p.claim({ claimId: `c${++s.id}`, coordinate, answer }, s.now);
  s.wait = (ms = PRACTICE.nextMs) => { s.now += ms; s.p.tick(s.now); };
  s.p.start(); return s;
}
const combos = (list, k) => (k === 0 ? [[]] : list.flatMap((x, i) => combos(list.slice(i + 1), k - 1).map((c) => [x, ...c])));

test('every way through the practice ends in a win on the last word, never before', () => {
  for (const picks of combos(PRACTICE.steps[1].runes, PRACTICE.steps[1].goal)) {
    const s = run();
    for (const step of PRACTICE.steps) {
      assert.equal(s.client.phase, 'MEMORIZING', step.id); s.p.hide();
      for (const [c, , v] of step.id === 'pick' ? picks : step.runes) { assert.equal(s.client.combat.winner, null); assert.ok(s.type(c, v).ok); }
      s.wait();
    }
    assert.equal(s.client.phase, 'MATCH_END'); assert.equal(s.client.winner, 0); assert.equal(s.client.needsSnapshot, false);
  }
  const d = practiceDamageRange();
  assert.ok(d.max < PRACTICE.foeHp && d.min + d.last >= PRACTICE.foeHp);
});

test('nothing in the practice runs out of time, and looking again keeps what was claimed', () => {
  const s = run(); s.wait(600000); assert.equal(s.client.phase, 'MEMORIZING');
  s.p.hide(); assert.equal(s.client.board.runes[0].value, undefined, 'the answer is hidden');
  s.wait(600000); assert.equal(s.client.phase, 'RECALLING');
  s.type('D4', 'fire'); s.wait(); s.p.hide(); s.type('B2', 'sun');
  s.p.look(); assert.equal(s.client.phase, 'MEMORIZING'); assert.equal(s.p.progress().done, 1);
  s.p.hide(); assert.equal(s.type('B2', 'sun').reason, 'taken');
});

test('a miss is told apart from an unfinished word', () => {
  const s = run(); s.p.hide(); s.type('D4', 'fi'); s.type('D4', 'fine');
  assert.deepEqual(s.rejected, ['partial', 'wrong']); assert.equal(s.client.combat.players[1].hp, PRACTICE.foeHp);
});

test('advice after a loss follows what the player did', () => {
  assert.deepEqual(lossAdvice({ claims: 5, words: 5, misses: 0 }, 3), { id: 'few', n: 1.7 });
  assert.equal(lossAdvice({ claims: 12, words: 6, misses: 13 }, 3).id, 'misses');
  assert.equal(lossAdvice({ claims: 12, words: 3, misses: 2 }, 3).id, 'words');
  assert.equal(lossAdvice({ claims: 12, words: 9, misses: 2 }, 3).id, 'combo');
});
