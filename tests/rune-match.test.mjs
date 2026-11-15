import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, PHASE } from '../js/rune/match.js';
import { newClient, reduce } from '../js/rune/client.js';
import { TIMING, COMBAT } from '../js/rune/config.js';

/** Two clients wired to one Host. Messages are delivered in order; set drop/dup to simulate a bad network. */
function harness({ seed = 5 } = {}) {
  let t = 1000, n = seed;
  const clients = [newClient(), newClient()], played = [[], []], log = [];
  const deliver = (i, msg) => { const r = reduce(clients[i], msg); clients[i] = r.client; played[i].push(...r.events); };
  const m = createMatch({ seedFn: () => n++, emit: (msg, to) => {
    log.push({ msg, to });
    for (const i of to === 'all' ? [0, 1] : [to]) deliver(i, msg);
  } });
  const api = { m, clients, played, log, deliver,
    now: () => t, advance: (ms) => { t += ms; m.tick(t); },
    startRecall() { m.join(0, t); m.join(1, t); const r = m.state.roundId; m.ready(0, r, t); m.ready(1, r, t); api.advance(TIMING.startCountdownSeconds * 1000); api.advance(TIMING.memorizeSeconds * 1000); },
    rune: (type, pred = () => true) => m.state.board.runes.find((r) => r.type === type && !r.claimedBy && pred(r)),
    claim(who, r, extra = {}) { return m.claim({ who, roundId: m.state.roundId, claimId: extra.claimId ?? `c${Math.random()}`, coordinate: r.coordinate, answer: r.value, ...extra }, t); } };
  return api;
}

test('lifecycle: WAITING → READY → MEMORIZING → RECALLING; claims blocked before recall', () => {
  const h = harness();
  assert.equal(h.m.state.phase, PHASE.WAITING);
  h.m.join(0, h.now()); assert.equal(h.m.state.phase, PHASE.WAITING);
  h.m.join(1, h.now()); assert.equal(h.m.state.phase, PHASE.READY);
  const r = h.m.state.roundId;
  h.m.ready(0, r, h.now()); assert.equal(h.m.state.phase, PHASE.READY);
  h.m.ready(1, r, h.now()); assert.equal(h.m.state.phase, PHASE.COUNTDOWN);
  const w = h.rune('word');
  assert.equal(h.claim(0, w).reason, 'phase', 'no claims during the countdown');
  assert.ok(h.clients[1].board.runes.every((r) => !('value' in r)), 'board hidden during the countdown');
  h.advance(TIMING.startCountdownSeconds * 1000 - 1); assert.equal(h.m.state.phase, PHASE.COUNTDOWN);
  h.advance(1); assert.equal(h.m.state.phase, PHASE.MEMORIZING);
  assert.ok(h.clients[1].board.runes.every((r) => 'value' in r), 'answers arrive when memorizing starts');
  assert.equal(h.claim(0, w).reason, 'too-early');
  h.advance(TIMING.memorizeSeconds * 1000 - 1); assert.equal(h.m.state.phase, PHASE.MEMORIZING);
  h.advance(1); assert.equal(h.m.state.phase, PHASE.RECALLING);
});
test('both clients got the same board; guest has no values during recall', () => {
  const h = harness(); h.m.join(0, 0); h.m.join(1, 0);
  h.m.ready(0, 1, 0); h.m.ready(1, 1, 0); h.advance(TIMING.startCountdownSeconds * 1000);
  assert.deepEqual(h.clients[0].board, h.clients[1].board);
  assert.ok(h.clients[1].board.runes.every((r) => 'value' in r));
  h.advance(TIMING.memorizeSeconds * 1000);
  assert.equal(h.clients[1].phase, PHASE.RECALLING);
  assert.ok(h.clients[1].board.runes.every((r) => !('value' in r)), 'answers withheld from the Guest during recall');
  assert.ok(h.clients[0].board.runes.every((r) => !('value' in r)));
});
test('correct claim wins; wrong, repeated, empty are rejected', () => {
  const h = harness(); h.startRecall();
  const w = h.rune('word');
  assert.equal(h.m.claim({ who: 0, roundId: 1, claimId: 'a', coordinate: w.coordinate, answer: 'zzzzzzzzzzzz' }, h.now()).reason, 'wrong');
  assert.equal(w.claimedBy, null);
  h.advance(1500);                                                       // wait out the wrong-guess lock
  assert.ok(h.claim(0, w, { answer: `  ${w.value.toUpperCase()} ` }).ok);
  assert.equal(w.claimedBy, 'player1');
  assert.equal(h.claim(1, w).reason, 'taken');
  const empty = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].flatMap((c) => [1, 2, 3, 4, 5, 6, 7].map((r) => c + r)).find((c) => !h.m.state.board.runes.some((r) => r.coordinate === c));
  assert.equal(h.m.claim({ who: 0, roundId: 1, claimId: 'z', coordinate: empty, answer: 'x' }, h.now()).reason, 'empty');
});
test('simultaneous claims: exactly one winner, damage applied once, clients converge', () => {
  const h = harness(); h.startRecall();
  const w = h.rune('word');
  const a = h.claim(0, w, { claimId: 'p0' }), b = h.claim(1, w, { claimId: 'p1' });
  assert.ok(a.ok && !b.ok && b.reason === 'taken');
  const { combat } = h.m.state;
  assert.equal(combat.players[1].hp, 100 - w.value.length * COMBAT.wordDamagePerLetter); assert.equal(combat.players[0].hp, 100);
  assert.deepEqual(h.clients[0].combat, h.clients[1].combat); assert.deepEqual(h.clients[0].combat, combat);
  assert.equal(h.played[0].filter((e) => e.t === 'attack').length, 1);
});
test('replaying the same claim id never applies twice', () => {
  const h = harness(); h.startRecall();
  const w = h.rune('word'); const hp = () => h.m.state.combat.players[1].hp;
  h.claim(0, w, { claimId: 'dup' }); const after = hp();
  h.claim(0, w, { claimId: 'dup' }); h.claim(0, w, { claimId: 'dup' });
  assert.equal(hp(), after);
});
test('stale round messages are rejected, and clients ignore old rounds and duplicates', () => {
  const h = harness(); h.startRecall();
  const w = h.rune('word');
  assert.equal(h.m.claim({ who: 0, roundId: 99, claimId: 'x', coordinate: w.coordinate, answer: w.value }, h.now()).reason, 'stale-round');
  assert.equal(w.claimedBy, null);
  h.claim(0, w);
  const accepted = h.log.find((l) => l.msg.type === 'COMBAT_EVENT').msg;
  const before = structuredClone(h.clients[1]);
  h.deliver(1, accepted); h.deliver(1, accepted);                        // duplicate delivery
  assert.deepEqual(h.clients[1], before);
  h.deliver(1, { ...accepted, seq: 9999, roundId: 0 });                   // old round
  assert.deepEqual(h.clients[1], before);
});
test('missed message is detected and a snapshot repairs it without replaying combat', () => {
  const h = harness(); h.startRecall();
  const a = h.rune('word'), b = h.rune('word', (r) => r !== a);
  const real = h.log.length;
  h.claim(0, a);
  const dropped = h.log.slice(real).filter((l) => l.to === 'all').map((l) => l.msg);
  // Rewind guest 1 so it looks like it missed everything from that claim.
  h.clients[1] = { ...h.clients[1], seq: dropped[0].seq - 1, combat: structuredClone(h.clients[1].combat) };
  h.claim(1, b);                                                          // guest sees a later message with a gap
  assert.ok(h.clients[1].needsSnapshot);
  h.m.resync(1);
  assert.equal(h.clients[1].needsSnapshot, false);
  assert.deepEqual(h.clients[1].combat, h.m.state.combat);
});
test('club blocks the target until completed; host rejects claims while blocked; cannot be skipped', () => {
  const h = harness({ seed: 11 }); h.startRecall();
  let seed = 11; const club = (() => { for (let s = 1; s < 500; s++) { const hh = harness({ seed: s }); hh.startRecall(); if (hh.rune('poker', (r) => r.value.endsWith('C'))) return s; } })();
  const g = harness({ seed: club }); g.startRecall();
  const c = g.rune('poker', (r) => r.value.endsWith('C')); const w = g.rune('word');
  g.claim(0, c);
  assert.ok(g.m.state.combat.players[1].club); assert.ok(g.clients[1].challenge); assert.equal(g.clients[0].challenge, null); assert.equal(g.clients[1].challenge.target, 1);
  assert.equal(g.claim(1, w).reason, 'blocked'); assert.equal(w.claimedBy, null);
  assert.equal(g.m.constellationDone({ who: 1, roundId: 1, challengeId: 'bogus' }, g.now()).reason, 'no-challenge');
  const id = g.m.state.combat.players[1].club.id;
  assert.equal(g.m.constellationDone({ who: 1, roundId: 1, challengeId: id }, g.now()).reason, 'too-fast');
  g.advance(10000);
  assert.ok(g.m.constellationDone({ who: 1, roundId: 1, challengeId: id }, g.now()).ok);
  assert.equal(g.clients[1].challenge, null);
  assert.ok(g.claim(1, w).ok);
});
test('club has no timeout: it lasts the whole recall, then the round boundary clears it', () => {
  for (let s = 1; s < 500; s++) {
    const h = harness({ seed: s }); h.startRecall();
    const c = h.rune('poker', (r) => r.value.endsWith('C')); if (!c) continue;
    h.claim(0, c); assert.ok(h.m.state.combat.players[1].club);
    h.advance(TIMING.recallSeconds * 1000 - 1);
    assert.ok(h.m.state.combat.players[1].club, 'still blocked just before recall ends'); assert.ok(h.clients[1].challenge);
    h.advance(1); assert.equal(h.m.state.phase, PHASE.ROUND_END);
    h.advance(TIMING.roundEndSeconds * 1000);
    assert.equal(h.m.state.phase, PHASE.READY); assert.equal(h.m.state.combat.players[1].club, null); assert.equal(h.clients[1].challenge, null);
    return;
  }
  assert.fail('no club board found');
});
test('round ends on timer or when all runes are claimed, then the next round starts fresh', () => {
  const h = harness(); h.startRecall();
  h.advance(TIMING.recallSeconds * 1000); assert.equal(h.m.state.phase, PHASE.ROUND_END);
  assert.equal(h.clients[1].phase, PHASE.ROUND_END);
  assert.ok(h.clients[1].board.runes.every((r) => 'value' in r), 'answers revealed at round end');
  assert.equal(h.claim(0, h.rune('word')).reason, 'phase');
  h.advance(TIMING.roundEndSeconds * 1000);
  assert.equal(h.m.state.phase, PHASE.READY); assert.equal(h.m.state.round, 2); assert.equal(h.clients[1].roundId, 2);
});
test('clearing every rune ends the round early with reason "cleared"', () => {
  const h = harness({ seed: 3 }); h.startRecall();
  for (const r of [...h.m.state.board.runes]) {
    const p = h.m.state.combat.players; p.forEach((x) => { x.hp = 100; x.club = null; });   // keep KO / Club out of this test
    h.claim(0, r);
  }
  assert.equal(h.m.state.phase, PHASE.ROUND_END);
  assert.equal(h.m.state.summary.reason, 'cleared'); assert.equal(h.m.state.summary.unclaimed, 0);
  assert.equal(h.m.state.summary.claimed[0], 25);
});
test('KO ends the match; HP/Shield persist across rounds; disconnect ends safely', () => {
  const h = harness(); h.startRecall();
  h.m.state.combat.players[1].hp = 3;
  h.claim(0, h.rune('word'));
  assert.equal(h.m.state.phase, PHASE.MATCH_END); assert.equal(h.clients[1].phase, PHASE.MATCH_END); assert.equal(h.clients[1].winner, 0);
  assert.equal(h.claim(1, h.rune('word') || { coordinate: 'A1', value: 'x' }).reason, 'phase');
  const d = harness(); d.startRecall(); d.m.disconnect(0);
  assert.equal(d.m.state.phase, PHASE.MATCH_END); assert.equal(d.clients[1].endReason, 'disconnect');
  const k = harness(); k.startRecall(); const w = k.rune('word'); k.claim(0, w);
  const hp = k.m.state.combat.players[1].hp; k.advance(TIMING.recallSeconds * 1000); k.advance(TIMING.roundEndSeconds * 1000);
  assert.equal(k.m.state.combat.players[1].hp, hp);
});
test('unready guest cannot stall the match forever', () => {
  const h = harness(); h.m.join(0, h.now()); h.m.join(1, h.now()); h.m.ready(0, 1, h.now());
  h.advance(TIMING.readyTimeoutSeconds * 1000);
  assert.equal(h.m.state.phase, PHASE.MATCH_END); assert.equal(h.m.state.endReason, 'ready-timeout');
});

test('rejections, phase changes and resyncs never make a healthy client think it missed something', () => {
  const h = harness({ seed: 21 }); h.startRecall();
  const w = h.rune('word'), b = h.rune('number');
  h.m.claim({ who: 1, roundId: 1, claimId: 'bad', coordinate: w.coordinate, answer: 'nope' }, h.now());   // rejected, only guest hears it
  h.m.claim({ who: 0, roundId: 99, claimId: 'old', coordinate: w.coordinate, answer: w.value }, h.now());  // stale
  h.claim(0, w); h.claim(1, b);
  h.m.resync(1);
  assert.equal(h.clients[0].needsSnapshot, false); assert.equal(h.clients[1].needsSnapshot, false);
  h.advance(TIMING.recallSeconds * 1000); h.advance(TIMING.roundEndSeconds * 1000);                       // two phase changes
  h.m.ready(0, 2, h.now()); h.m.ready(1, 2, h.now());
  assert.equal(h.m.state.phase, PHASE.MEMORIZING, 'no countdown from round 2 on');
  const w2 = h.rune('word'); h.advance(TIMING.memorizeSeconds * 1000); h.claim(0, w2);
  assert.equal(h.clients[0].needsSnapshot, false); assert.equal(h.clients[1].needsSnapshot, false);
  assert.equal(h.clients[0].seq, h.clients[1].seq); assert.equal(h.clients[0].seq, h.m.state.seq);
  assert.deepEqual(h.clients[0].combat, h.clients[1].combat);
});

test('a claim marks the rune as claimed (with its answer) on both clients', () => {
  const h = harness(); h.startRecall();
  const w = h.rune('word'); h.claim(0, w);
  for (const c of h.clients) {
    const r = c.board.runes.find((x) => x.id === w.id);
    assert.equal(r.claimedBy, 'player1'); assert.equal(r.value, w.value);
  }
  assert.ok(h.log.some((l) => l.msg.type === 'CLAIM_ACCEPTED'));
});

test('typing check: shorter is silent, full-length wrong locks the cell for that player only', () => {
  const h = harness({ seed: 8 }); h.startRecall();
  const w = h.rune('word'), n = h.rune('number');
  const try_ = (who, r, answer) => h.m.claim({ who, roundId: h.m.state.roundId, claimId: `k${Math.random()}`, coordinate: r.coordinate, answer }, h.now());
  assert.equal(try_(0, w, w.value.slice(0, 2)).reason, 'partial');
  assert.ok(try_(0, w, w.value.slice(0, 2).toUpperCase() + w.value.slice(2)).ok, 'completing the word claims it, any case');
  const wrongDigit = String((Number(n.value) + 1) % 10);
  assert.equal(try_(1, n, wrongDigit).reason, 'wrong');
  assert.equal(try_(1, n, n.value).reason, 'locked', 'even the right answer waits out the lock');
  h.advance(1499); assert.equal(try_(1, n, n.value).reason, 'locked');
  h.advance(1); assert.ok(try_(1, n, n.value).ok);
  const n2 = h.rune('number');
  assert.equal(try_(1, n2, String((Number(n2.value) + 1) % 10)).reason, 'wrong');
  assert.ok(try_(0, n2, n2.value).ok, 'a lock never blocks the other player');
});
test('surrender ends the match for both, the other player wins; not allowed once ended', () => {
  const h = harness(); h.startRecall();
  assert.ok(h.m.surrender(1).ok);
  assert.equal(h.m.state.phase, PHASE.MATCH_END);
  for (const c of h.clients) { assert.equal(c.phase, PHASE.MATCH_END); assert.equal(c.winner, 0); assert.equal(c.endReason, 'surrender'); assert.equal(c.endBy, 1); }
  assert.equal(h.m.surrender(0).ok, false);
  const m = harness(); assert.equal(m.m.surrender(0).ok, false, 'nothing to surrender before the match starts');
  m.m.join(0, 0); m.m.join(1, 0); assert.ok(m.m.surrender(0).ok, 'allowed while waiting for ready');
  assert.equal(m.clients[1].winner, 1);
});

// ---------------- sudden death ----------------
import { SUDDEN_DEATH } from '../js/rune/config.js';
/** Play rounds out on the timer until the sudden-death round is in recall. */
function toSudden(h) {
  h.startRecall();
  while (h.m.state.round < SUDDEN_DEATH.round) {
    h.advance(TIMING.recallSeconds * 1000); h.advance(TIMING.roundEndSeconds * 1000);
    const r = h.m.state.roundId; h.m.ready(0, r, h.now()); h.m.ready(1, r, h.now()); h.advance(TIMING.memorizeSeconds * 1000);
  }
  assert.equal(h.m.state.phase, PHASE.RECALLING); assert.equal(h.clients[1].sudden, true);
}
const quiet = (h) => h.m.state.combat.players.forEach((p) => { p.hp = 100; p.club = null; });   // keep KO / Club out of count tests

test('rounds before 15 are normal; round 15 recall has no time limit while claims keep coming', () => {
  const h = harness({ seed: 4 }); toSudden(h);
  assert.equal(h.m.state.round, 15);
  const runes = [...h.m.state.board.runes];
  for (let i = 0; i < 8; i++) { quiet(h); h.claim(i % 2, runes[i]); h.advance(9000); }   // 8 claims, 9s apart: well past 15s total
  assert.equal(h.m.state.phase, PHASE.RECALLING, 'still recalling after 72s');
  assert.equal(h.clients[0].deadline, h.m.state.deadline, 'clients get the renewed idle deadline');
});
test('first to 13 claims in the sudden-death round wins at once', () => {
  const h = harness({ seed: 4 }); toSudden(h);
  const runes = [...h.m.state.board.runes];
  for (let i = 0; i < 12; i++) { quiet(h); h.claim(1, runes[i]); }
  quiet(h); h.claim(0, runes[12]);
  assert.equal(h.m.state.phase, PHASE.RECALLING);
  quiet(h); h.claim(1, runes[13]);
  assert.equal(h.m.state.phase, PHASE.MATCH_END); assert.equal(h.m.state.endReason, 'sudden-count');
  assert.equal(h.clients[0].winner, 1); assert.equal(h.clients[1].winner, 1);
});
test('10s without any claim settles by count, then HP, else draw', () => {
  const h = harness({ seed: 4 }); toSudden(h);
  const runes = [...h.m.state.board.runes];
  quiet(h); h.claim(0, runes[0]); quiet(h); h.claim(0, runes[1]); quiet(h); h.claim(1, runes[2]);
  h.advance(SUDDEN_DEATH.idleSeconds * 1000 - 1); assert.equal(h.m.state.phase, PHASE.RECALLING);
  h.advance(1); assert.equal(h.m.state.endReason, 'sudden-idle'); assert.equal(h.clients[1].winner, 0);
  const t = harness({ seed: 4 }); toSudden(t);                    // tie on count → higher HP wins
  t.m.state.combat.players[0].hp = 40; t.m.state.combat.players[1].hp = 70;
  t.advance(SUDDEN_DEATH.idleSeconds * 1000); assert.equal(t.clients[0].winner, 1);
  const d = harness({ seed: 4 }); toSudden(d);                    // tie on both → draw
  d.m.state.combat.players.forEach((p) => { p.hp = 50; });
  d.advance(SUDDEN_DEATH.idleSeconds * 1000); assert.equal(d.m.state.phase, PHASE.MATCH_END); assert.equal(d.clients[0].winner, null);
});
test('combat still applies in sudden death: a KO wins outright', () => {
  const h = harness({ seed: 4 }); toSudden(h);
  h.m.state.combat.players[1].hp = 2; h.claim(0, h.rune('word'));
  assert.equal(h.m.state.endReason, 'ko'); assert.equal(h.clients[1].winner, 0);
});
