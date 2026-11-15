import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, PHASE } from '../js/rune/match.js';
import { newClient, reduce } from '../js/rune/client.js';
import { createBot, corrupt, kindOf } from '../js/rune/bot.js';
import { newCombat, applyClaim } from '../js/rune/combat.js';
import { CAMPAIGN, PERSONAS, TIMING, CLUB_MIN_MS_PER_STAR, BOT_TUNING } from '../js/rune/config.js';
import { mulberry32 } from '../js/rune/rng.js';

/** A match with a passive human (player 0) and a bot (player 1), driven by a fake clock in 100 ms ticks. */
function solo({ level = 0, persona, seed = 7, boardSeed = 100, vitals } = {}) {
  let t = 1000, n = boardSeed, human = newClient();
  const log = [], skill = CAMPAIGN[level];
  let bot = null;
  const m = createMatch({ seedFn: () => n++, vitals, emit: (msg, to) => {
    if (to === 'all' || to === 0) human = reduce(human, msg).client;
    if (to === 'all' || to === 1) bot.receive(msg);
  } });
  const calls = [];
  bot = createBot({ who: 1, persona: persona || skill.persona, skill, seed, actions: {
    claim: (msg, now) => { const r = m.claim({ who: 1, ...msg }, now); calls.push({ ...msg, now, ...r }); return r; },
    ready: (roundId, now) => m.ready(1, roundId, now),
    constellationDone: (msg, now) => { const r = m.constellationDone({ who: 1, ...msg }, now); log.push({ done: now, ...r }); return r; },
  } });
  const api = { m, bot, calls, log, get human() { return human; }, now: () => t,
    step(ms = 100) { for (let k = 0; k < ms; k += 100) { t += 100; m.tick(t); bot.tick(t); if (human.phase === 'READY' && m.state.ready[0] === false) m.ready(0, human.roundId, t); } },
    until(pred, maxMs = 3_600_000) { for (let k = 0; k < maxMs && !pred(); k += 100) api.step(); },
    join() { m.join(0, t); m.join(1, t); } };
  return api;
}
const claimsInRound1 = (opts) => {
  const s = solo(opts); s.join();
  s.until(() => s.m.state.phase === PHASE.ROUND_END || s.m.state.phase === PHASE.MATCH_END);
  return s.calls.filter((c) => c.ok);
};

test('a bot plays a whole match on its own: readies every round, claims runes, and the match ends', () => {
  const s = solo({ level: 5 }); s.join();
  s.until(() => s.m.state.phase === PHASE.MATCH_END);
  assert.equal(s.m.state.phase, PHASE.MATCH_END);
  assert.notEqual(s.m.state.endReason, 'ready-timeout');
  assert.equal(s.m.state.combat.winner, 1, 'a passive human loses');
  assert.ok(s.bot.state.claims > 5);
});

test('the bot only knows what it saw: hidden answers stay hidden, and memory comes from the face-up board', () => {
  const s = solo({ level: 2 }); s.join();
  s.until(() => s.m.state.phase === PHASE.RECALLING);
  const view = s.bot.state.client.board.runes;
  assert.ok(view.every((r) => r.claimedBy || r.value === undefined), 'no answers in the bot view during recall');
  const truth = new Map(s.m.state.board.runes.map((r) => [r.coordinate, r]));
  for (const [coord, mem] of s.bot.state.memory) {
    assert.ok(truth.has(coord));
    assert.equal(mem.value.length, truth.get(coord).value.length, 'a misremembered rune keeps its length');
  }
  assert.ok(s.bot.state.memory.size > 0 && s.bot.state.memory.size < 25);
});

test('no claims before recall starts', () => {
  const s = solo({ level: 5 }); s.join();
  s.until(() => s.m.state.phase === PHASE.RECALLING);
  assert.equal(s.calls.length, 0);
  const start = s.now(); s.step(5000);
  assert.ok(s.calls.length > 0 && s.calls[0].now >= start + CAMPAIGN[5].reactMs * 0.75);
});

test('sealed by a Club: the bot stops claiming, then solves it in a believable time', () => {
  const s = solo({ level: 5, boardSeed: 1 }); s.join();
  s.until(() => s.m.state.phase === PHASE.RECALLING);
  let club = s.m.state.board.runes.find((r) => r.type === 'poker' && r.value.endsWith('C') && !r.claimedBy);
  if (!club) {   // give this board a Club so the test is independent of the seed
    club = s.m.state.board.runes.find((r) => !r.claimedBy); club.type = 'poker'; club.value = '9C';
  }
  const at = s.now();
  assert.equal(s.m.claim({ who: 0, roundId: s.m.state.roundId, claimId: 'h1', coordinate: club.coordinate, answer: club.value }, at).ok, true);
  const before = s.calls.length;
  s.until(() => !s.m.state.combat.players[1].club, 30_000);
  const done = s.log.find((x) => x.ok);
  assert.ok(done, 'the constellation gets solved');
  assert.ok(done.done - at >= 9 * CLUB_MIN_MS_PER_STAR);
  const during = s.calls.slice(before).filter((c) => c.now < done.done);
  assert.equal(during.length, 0, 'no claims while sealed');
});

test('each level solves Club seals at its own pace: higher levels faster, never faster than the rules allow', () => {
  const solveTime = (level, seed) => {
    const s = solo({ level, seed, boardSeed: 1 }); s.join();
    s.until(() => s.m.state.phase === PHASE.RECALLING);
    const club = s.m.state.board.runes.find((r) => !r.claimedBy); club.type = 'poker'; club.value = '9C';   // 9 stars: even level 1 finishes inside a 15 s recall
    const at = s.now();
    s.m.claim({ who: 0, roundId: s.m.state.roundId, claimId: 'h1', coordinate: club.coordinate, answer: '9C' }, at);
    s.until(() => s.log.some((x) => x.ok), 60_000);
    return s.log.find((x) => x.ok).done - at;
  };
  const avg = (level) => { let t = 0; for (let i = 1; i <= 8; i++) t += solveTime(level, i); return t / 8; };
  const easy = avg(0), boss = avg(5);
  assert.ok(easy > boss + 1000, `level 1 ${easy} ms should be well slower than the boss ${boss} ms`);
  assert.ok(boss >= 9 * CLUB_MIN_MS_PER_STAR);
  const [lo, hi] = CAMPAIGN[5].starMs;
  assert.ok(boss > 9 * lo && boss < BOT_TUNING.constellation.baseMs + 9 * hi + 400, 'boss time follows its starMs');
});

test('a higher level claims more runes (averaged over boards)', () => {
  const avg = (level) => { let sum = 0; for (let i = 0; i < 12; i++) sum += claimsInRound1({ level, persona: 'fire', seed: i + 1, boardSeed: 200 + i }).length; return sum / 12; };
  const easy = avg(0), hard = avg(5);
  assert.ok(hard > easy + 2, `hard ${hard} should beat easy ${easy}`);
});

test('personas play differently: Fire takes words, Ice takes numbers', () => {
  const share = (persona, type) => {
    let hit = 0, all = 0;
    for (let i = 0; i < 12; i++) {
      const s = solo({ level: 3, persona, seed: 50 + i, boardSeed: 300 + i }); s.join();
      s.until(() => s.m.state.phase === PHASE.ROUND_END);
      const claimed = s.m.state.board.runes.filter((r) => r.claimedBy === 'player2');
      hit += claimed.filter((r) => r.type === type).length; all += claimed.length;
    }
    return hit / all;
  };
  assert.ok(share('fire', 'word') > share('ice', 'word') + 0.15);
  assert.ok(share('ice', 'number') > share('fire', 'number') + 0.15);
});

test('same seeds, same game', () => {
  const run = () => claimsInRound1({ level: 3, seed: 9, boardSeed: 9 }).map((c) => `${c.coordinate}@${c.now}`).join();
  assert.equal(run(), run());
});

test('a boss can start with more health, and heals up to its own maximum', () => {
  const s = solo({ level: 5, vitals: [{}, { hp: 120, maxHp: 120 }] });
  assert.equal(s.m.state.combat.players[1].hp, 120);
  const c = newCombat([{}, { hp: 110, maxHp: 120 }]);
  assert.equal(applyClaim(c, 1, { id: 'x', type: 'poker', value: 'AH' }).state.players[1].hp, 120);
});

test('corrupt() always gives a different answer of the same length', () => {
  const rng = mulberry32(3);
  for (const [type, v] of [['number', '7'], ['word', 'dragon'], ['poker', '10H'], ['poker', 'AS']]) {
    for (let i = 0; i < 50; i++) { const w = corrupt(type, v, rng); assert.notEqual(w.toUpperCase(), v.toUpperCase()); assert.equal(w.length, v.length); }
  }
  assert.equal(kindOf('poker', 'QD'), 'diamond'); assert.equal(kindOf('word', 'sun'), 'word');
  assert.ok(Object.keys(PERSONAS).length === 6 && CAMPAIGN.length === 6);
});

test('a Club seal never keeps the bot out longer than its level\'s cap, even an Ace', () => {
  for (let level = 0; level < CAMPAIGN.length; level++) {
    for (let seed = 1; seed <= 4; seed++) {
      const s = solo({ level, seed, boardSeed: 1 }); s.join();
      s.until(() => s.m.state.phase === PHASE.RECALLING);
      const club = s.m.state.board.runes.find((r) => !r.claimedBy); club.type = 'poker'; club.value = 'AC';   // 14 stars
      const at = s.now();
      s.m.claim({ who: 0, roundId: s.m.state.roundId, claimId: 'h1', coordinate: club.coordinate, answer: 'AC' }, at);
      s.until(() => s.log.some((x) => x.ok), 30_000);
      const took = s.log.find((x) => x.ok).done - at;
      assert.ok(took <= CAMPAIGN[level].sealCapMs + 200, `level ${level + 1}: sealed ${took} ms, cap ${CAMPAIGN[level].sealCapMs}`);
      assert.ok(took >= 14 * CLUB_MIN_MS_PER_STAR, 'still slower than the rules allow');
    }
  }
});
