import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, PHASE } from '../js/rune/match.js';
import { newClient, reduce } from '../js/rune/client.js';
import { createBot, corrupt, kindOf } from '../js/rune/bot.js';
import { newCombat, applyClaim } from '../js/rune/combat.js';
import { CAMPAIGN, PERSONAS, TIMING, CLUB_MIN_MS_PER_STAR, BOT_TUNING, ENDLESS } from '../js/rune/config.js';
import { mulberry32 } from '../js/rune/rng.js';

/** A match with a passive human (player 0) and a bot (player 1), driven by a fake clock in 100 ms ticks. */
function solo({ level = 0, persona, seed = 7, boardSeed = 100, vitals, skill: skillIn } = {}) {
  let t = 1000, n = boardSeed, human = newClient();
  const log = [], skill = skillIn || CAMPAIGN[level];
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

// ---------- round plans and signature play ----------
const SIG = BOT_TUNING.signature;
/** A star mage that remembers everything, with a chosen style, on a board that holds the given cards. */
function starGame({ seed, style, cards = ['KC', '9C', '5C'], level = 3 }) {
  const s = solo({ persona: 'star', seed, boardSeed: 400 + seed, skill: { ...CAMPAIGN[level], memory: 1, mistake: 0, style } }); s.join();
  const spots = s.m.state.board.runes.filter((r) => r.type !== 'poker' || !r.value.endsWith('C')).slice(0, cards.length);
  s.m.state.board.runes.filter((r) => r.type === 'poker' && r.value.endsWith('C') && !spots.includes(r)).forEach((r) => { r.value = r.value.slice(0, -1) + 'H'; });
  spots.forEach((r, i) => { r.type = 'poker'; r.value = cards[i]; });
  return s;
}
const isClub = (c) => /C$/.test(c.answer);

test('each round has a plan, rolled from the level style: easy levels focus more, hard ones switch more', () => {
  const plans = (level) => {
    const n = { focus: 0, switch: 0, plain: 0 };
    for (let i = 0; i < 300; i++) {
      const s = solo({ level, seed: i, boardSeed: 2000 + i }); s.join();
      s.until(() => s.m.state.phase === PHASE.RECALLING); s.step();
      n[s.bot.state.plan.mode]++;
    }
    return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v / 300]));
  };
  const easy = plans(0), hard = plans(5);
  for (const [p, lv] of [[easy, 0], [hard, 5]]) {
    const st = CAMPAIGN[lv].style;
    assert.ok(Math.abs(p.focus - st.focus) < 0.08 && Math.abs(p.switch - st.switch) < 0.08, `level ${lv + 1}: ${JSON.stringify(p)}`);
  }
  assert.ok(easy.focus > hard.focus && easy.switch < hard.switch);
  for (let i = 1; i < CAMPAIGN.length; i++) assert.ok(CAMPAIGN[i].style.focus <= CAMPAIGN[i - 1].style.focus, 'focus never rises with level');
});

test('a focused round grabs the first signature rune fast, and takes more of them than a plain round', () => {
  const run = (style) => {
    let firstAt = 0, clubs = 0, all = 0;
    for (let i = 0; i < 30; i++) {
      const s = starGame({ seed: i, style }); s.until(() => s.m.state.phase === PHASE.RECALLING); const t0 = s.now();
      s.until(() => s.m.state.phase !== PHASE.RECALLING);
      const ok = s.calls.filter((c) => c.ok), firstClub = ok.find(isClub);
      firstAt += firstClub ? firstClub.now - t0 : 15000; clubs += ok.filter(isClub).length; all += ok.length;
    }
    return { firstAt: firstAt / 30, share: clubs / all };
  };
  const focus = run({ focus: 1, switch: 0, topN: 3 }), plain = run({ focus: 0, switch: 0, topN: 3 });
  assert.ok(focus.firstAt < plain.firstAt * 0.7, `first club ${focus.firstAt} ms focused vs ${plain.firstAt} ms plain`);
  assert.ok(focus.share > plain.share, `club share ${focus.share} focused vs ${plain.share} plain`);
});

test('signature runes are spaced out: after one, it takes something else first', () => {
  let pairs = 0, back = 0;
  for (let i = 0; i < 30; i++) {
    const s = starGame({ seed: i, style: { focus: 1, switch: 0, topN: 3 }, cards: ['KC', 'QC', '9C', '7C'] });
    s.until(() => s.m.state.phase === PHASE.ROUND_END || s.m.state.phase === PHASE.MATCH_END);
    const ok = s.calls.filter((c) => c.ok);
    for (let k = 1; k < ok.length; k++) if (isClub(ok[k - 1])) { pairs++; if (isClub(ok[k])) back++; }
  }
  assert.ok(pairs > 20 && back / pairs < 0.2, `club followed by club ${back}/${pairs}`);
});

test('not always the biggest card first', () => {
  let king = 0, clubFirst = 0;
  for (let i = 0; i < 60; i++) {
    const s = starGame({ seed: i, style: { focus: 1, switch: 0, topN: 3 }, cards: ['KC', '9C'] });
    s.until(() => s.calls.some((c) => c.ok), 60_000);
    const first = s.calls.find((c) => c.ok);
    if (isClub(first)) { clubFirst++; if (first.answer === 'KC') king++; }
  }
  assert.ok(clubFirst > 30, `a club first in ${clubFirst}/60`);
  assert.ok(king / clubFirst > 0.4 && king / clubFirst < 0.97, `KC was the first club ${king}/${clubFirst}`);
});

test('take the signature rune it was going for, and a focused bot may change plan for the round', () => {
  const keep = SIG.tiltOnDeny; SIG.tiltOnDeny = 1;
  try {
    let tilted = 0;
    for (let i = 0; i < 10; i++) {
      // Thunder going for a Spade (a Club would seal the bot instead, which is a different story).
      const s = solo({ persona: 'thunder', seed: i, boardSeed: 400 + i, skill: { ...CAMPAIGN[3], memory: 1, mistake: 0, style: { focus: 1, switch: 0, topN: 1 } } });
      s.join();
      const ks = s.m.state.board.runes.find((r) => r.type === 'word'); ks.type = 'poker'; ks.value = 'KS';
      s.until(() => s.m.state.phase === PHASE.RECALLING); s.step();
      assert.equal(s.bot.state.target, ks.coordinate, 'it is going for the Spade');
      s.m.claim({ who: 0, roundId: s.m.state.roundId, claimId: 'h', coordinate: ks.coordinate, answer: 'KS' }, s.now());
      s.step(3000);
      if (s.bot.state.plan.mode === 'switch' && s.bot.state.plan.tilted) tilted++;
    }
    assert.ok(tilted >= 8, `changed plan ${tilted}/10`);
  } finally { SIG.tiltOnDeny = keep; }
});

test('endless: later waves focus less and switch more, within the limits', () => {
  return import('../js/rune/endless.js').then(({ waveSkill }) => {
    const g = ENDLESS.growth;
    for (let w = 1; w <= CAMPAIGN.length; w++) assert.deepEqual(waveSkill(w).style, CAMPAIGN[w - 1].style);
    let prev = waveSkill(CAMPAIGN.length).style;
    for (let w = CAMPAIGN.length + 1; w <= 60; w++) {
      const st = waveSkill(w).style;
      assert.ok(st.focus <= prev.focus && st.focus >= g.focusMin && st.switch >= prev.switch && st.switch <= g.switchMax, `wave ${w}`);
      assert.ok(st.focus + st.switch <= 1);
      prev = st;
    }
  });
});

// ---------- signatures that follow the situation, and which kinds may be taken back to back ----------
/** A focused bot that remembers everything; `cards` replace board runes (numbers stay), `me` patches its starting state. */
function focusedGame({ persona, seed, cards = [], me = {}, level = 2 }) {
  const s = solo({ persona, seed, boardSeed: 600 + seed, skill: { ...CAMPAIGN[level], memory: 1, mistake: 0, style: { focus: 1, switch: 0, topN: 3 } } });
  s.join();
  const poker = s.m.state.board.runes.filter((r) => r.type === 'poker');
  poker.forEach((r) => { r.type = 'word'; r.value = 'oak'; });                       // only the cards the test asks for
  const spots = s.m.state.board.runes.filter((r) => r.type === 'word').slice(0, cards.length);
  spots.forEach((r, i) => { r.type = 'poker'; r.value = cards[i]; });
  Object.assign(s.m.state.combat.players[1], me);
  return s;
}
const kindAns = (a) => (/^\d$/.test(a) ? 'number' : /^(10|[2-9JQKA])[HDSC]$/.test(a) ? { D: 'diamond', S: 'spade', H: 'heart', C: 'club' }[a.slice(-1)] : 'word');
/** Of the bot's claims that follow one of `kind`, the share that are `kind` again. */
function backToBack(games, kind, limit = 99) {
  let pairs = 0, same = 0;
  for (const ok of games) for (let k = 1; k < Math.min(ok.length, limit); k++) if (kindAns(ok[k - 1].answer) === kind) { pairs++; if (kindAns(ok[k].answer) === kind) same++; }
  return { pairs, share: same / Math.max(1, pairs) };
}
const playRound = (s) => { s.until(() => s.m.state.phase === PHASE.ROUND_END || s.m.state.phase === PHASE.MATCH_END); return s.calls.filter((c) => c.ok); };

test('builders go back to back: Ice chains Numbers, Fire chains Words', () => {
  const ice = backToBack(Array.from({ length: 20 }, (_, i) => playRound(focusedGame({ persona: 'ice', seed: i }))), 'number', 5);
  assert.ok(ice.pairs > 20 && ice.share > 0.6, `ice number→number ${ice.share}`);
  const fire = backToBack(Array.from({ length: 20 }, (_, i) => playRound(focusedGame({ persona: 'fire', seed: i }))), 'word');
  assert.ok(fire.pairs > 20 && fire.share > 0.8, `fire word→word ${fire.share}`);
});

test('Ice switches to Diamonds once its Shield is thick, grabs them faster, and may take them back to back', () => {
  const firstD = (shield) => {
    let at = 0, n = 0;
    for (let i = 0; i < 20; i++) {
      const s = focusedGame({ persona: 'ice', seed: i, cards: ['KD'], me: { shield } });
      s.until(() => s.m.state.phase === PHASE.RECALLING); const t0 = s.now();
      s.until(() => s.calls.some((c) => c.ok && c.answer === 'KD') || s.m.state.phase !== PHASE.RECALLING);
      const c = s.calls.find((x) => x.ok && x.answer === 'KD'); if (c) { at += c.now - t0; n++; }
    }
    return at / Math.max(1, n);
  };
  const thin = firstD(0), thick = firstD(15);
  assert.ok(thick < thin * 0.6, `KD at ${thick} ms with 15 Shield vs ${thin} ms with none`);
  const d = backToBack(Array.from({ length: 20 }, (_, i) => playRound(focusedGame({ persona: 'ice', seed: i, cards: ['KD', 'QD', 'JD'], me: { shield: 15 } }))), 'diamond');
  assert.ok(d.pairs > 15 && d.share > 0.5, `diamond→diamond ${d.share}`);
});

test('Healer builds Shield at full health and only goes for Hearts once hurt', () => {
  let heartsFull = 0, numbersFull = 0, firstFull = 0, heartFirstHurt = 0;
  for (let i = 0; i < 20; i++) {
    const full = playRound(focusedGame({ persona: 'healer', seed: i, cards: ['KH', 'QH'] })).slice(0, 4);
    heartsFull += full.filter((c) => kindAns(c.answer) === 'heart').length; numbersFull += full.filter((c) => kindAns(c.answer) === 'number').length;
    firstFull += full.length;
    const hurt = playRound(focusedGame({ persona: 'healer', seed: i, cards: ['KH', 'QH'], me: { hp: 70 } }));
    if (hurt[0] && kindAns(hurt[0].answer) === 'heart') heartFirstHurt++;
  }
  assert.ok(heartsFull / firstFull < 0.1, `hearts at full health ${heartsFull}/${firstFull}`);
  assert.ok(numbersFull / firstFull > 0.5, `numbers at full health ${numbersFull}/${firstFull}`);
  assert.ok(heartFirstHurt >= 12, `hurt healer opens with a Heart ${heartFirstHurt}/20`);
});

test('a badly hurt Healer often takes two Hearts in a row; a lightly hurt one mostly does not', () => {
  const chain = (hp) => backToBack(Array.from({ length: 40 }, (_, i) => playRound(focusedGame({ persona: 'healer', seed: i, cards: ['KH', 'QH', '9H', '8H'], me: { hp } }))), 'heart');
  const bad = chain(55), light = chain(92);
  assert.ok(bad.pairs > 20 && light.pairs > 10, `pairs ${bad.pairs} / ${light.pairs}`);
  assert.ok(bad.share > light.share + 0.2 && light.share < 0.3, `heart→heart badly hurt ${bad.share}, lightly ${light.share}`);
});

test('Spades still keep a gap (only Words, Numbers and Diamonds may go back to back)', () => {
  const s = backToBack(Array.from({ length: 30 }, (_, i) => playRound(focusedGame({ persona: 'thunder', seed: i, cards: ['AS', 'KS', 'QS', 'JS'] }))), 'spade');
  assert.ok(s.pairs > 20 && s.share < 0.25, `spade→spade ${s.share} over ${s.pairs}`);
  assert.deepEqual([...BOT_TUNING.signature.noGapKinds].sort(), ['diamond', 'number', 'word']);
});
