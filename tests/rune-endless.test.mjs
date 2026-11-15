import test from 'node:test';
import assert from 'node:assert/strict';
import { ENDLESS, CAMPAIGN, PERSONAS } from '../js/rune/config.js';
import { waveSkill, foeHpFor, isBossWave, pickPersona, newRun, scoreClaim, scoreDamage, scoreMiss, clearWave,
  cleanRecords, addRun, cleanSave, saveOf } from '../js/rune/endless.js';
import { mulberry32 } from '../js/rune/rng.js';

const S = ENDLESS.score;

test('waves 1-6 follow the campaign, then every wave is at least as hard, never past the floors', () => {
  for (let w = 1; w <= CAMPAIGN.length; w++) {
    assert.equal(waveSkill(w).memory, CAMPAIGN[w - 1].memory);
    assert.deepEqual(waveSkill(w).starMs, CAMPAIGN[w - 1].starMs, `wave ${w} uses its level's star speed`);
    assert.equal(waveSkill(w).sealCapMs, CAMPAIGN[w - 1].sealCapMs);
  }
  let prev = waveSkill(1);
  for (let w = 2; w <= 60; w++) {
    const s = waveSkill(w);
    if (w > CAMPAIGN.length) {
      assert.ok(s.memory >= prev.memory && s.typeMs <= prev.typeMs && s.thinkMs <= prev.thinkMs && s.mistake <= prev.mistake, `wave ${w}`);
    }
    assert.ok(s.memory <= ENDLESS.growth.memoryMax && s.typeMs >= ENDLESS.growth.typeMsMin && s.mistake >= ENDLESS.growth.mistakeMin);
    assert.ok(s.starMs[0] >= ENDLESS.growth.starMsMin[0] && s.starMs[0] <= s.starMs[1]);
    assert.ok(s.sealCapMs >= ENDLESS.growth.sealCapMsMin && s.sealCapMs <= CAMPAIGN[0].sealCapMs, `wave ${w} seal cap`);
    if (w > CAMPAIGN.length) assert.ok(s.sealCapMs <= prev.sealCapMs && s.starMs[1] <= prev.starMs[1], `wave ${w} seals get shorter`);
    prev = s;
  }
});

test('opponent health grows to its cap; boss waves get extra', () => {
  assert.equal(foeHpFor(1), ENDLESS.foeHp.start);
  assert.equal(foeHpFor(2), ENDLESS.foeHp.start + ENDLESS.foeHp.perWave);
  assert.equal(foeHpFor(5), ENDLESS.foeHp.start + 4 * ENDLESS.foeHp.perWave + ENDLESS.bossHpBonus);
  assert.equal(foeHpFor(99), ENDLESS.foeHp.max);
  assert.equal(foeHpFor(100), ENDLESS.foeHp.max + ENDLESS.bossHpBonus);
});

test('opponents: the Archmage on boss waves only, never the same one twice in a row', () => {
  const rng = mulberry32(5);
  let prev = null;
  for (let w = 1; w <= 200; w++) {
    const p = pickPersona(w, prev, rng);
    assert.ok(PERSONAS[p]);
    assert.equal(p === 'archmage', isBossWave(w), `wave ${w}`);
    assert.notEqual(p, prev);
    prev = p;
  }
});

test('scoring: claims, combo that grows to a cap and resets on a miss, damage', () => {
  const run = newRun(mulberry32(1));
  assert.equal(scoreClaim(run), S.claim);                        // first in a row: no combo yet
  assert.equal(scoreClaim(run), S.claim + S.comboStep);
  for (let i = 0; i < 20; i++) scoreClaim(run);
  assert.equal(scoreClaim(run), S.claim + S.comboMax, 'combo is capped');
  scoreMiss(run);
  assert.equal(scoreClaim(run), S.claim, 'a miss resets the combo');
  const before = run.score;
  assert.equal(scoreDamage(run, 17), 17 * S.damage);
  assert.equal(scoreDamage(run, 0), 0);
  assert.equal(run.score, before + 17 * S.damage);
});

test('clearing a wave: bonus, small heal capped at full health, next wave set up', () => {
  const run = newRun(mulberry32(2));
  scoreClaim(run); scoreDamage(run, 12);
  const r = clearWave(run, 40, mulberry32(3));
  assert.equal(r.wave, 1); assert.equal(r.boss, false);
  assert.equal(r.parts.clear, S.waveClear * 1); assert.equal(r.parts.health, 40 * S.hpLeft);
  assert.equal(r.gained, S.claim + 12 + S.waveClear + 40 * S.hpLeft);
  assert.equal(run.score, r.gained);
  assert.equal(run.wave, 2); assert.equal(run.hp, 40 + ENDLESS.healBetween); assert.equal(r.healed, ENDLESS.healBetween);
  assert.equal(run.combo, 0); assert.deepEqual(run.waveScore, { claims: 0, combo: 0, damage: 0 });
  assert.notEqual(run.persona, run.prev);
  const nearFull = clearWave(run, 95, mulberry32(4));
  assert.equal(run.hp, ENDLESS.playerHp); assert.equal(nearFull.healed, ENDLESS.playerHp - 95);
});

test('boss waves double the clear bonus', () => {
  const run = { ...newRun(mulberry32(1)), wave: ENDLESS.bossEvery, persona: 'archmage' };
  const r = clearWave(run, 50, mulberry32(1));
  assert.equal(r.boss, true);
  assert.equal(r.parts.clear, S.waveClear * ENDLESS.bossEvery * S.bossMultiplier);
  assert.equal(r.parts.health, 50 * S.hpLeft * S.bossMultiplier);
});

test('records: best score kept, recent runs capped, broken data dropped', () => {
  let rec = cleanRecords(null);
  assert.deepEqual(rec, { best: null, recent: [] });
  let out = addRun(rec, { score: 500, wave: 3 }, '2026-11-15'); assert.equal(out.newBest, true); rec = out.records;
  out = addRun(rec, { score: 300, wave: 2 }); assert.equal(out.newBest, false); rec = out.records;
  assert.equal(rec.best.score, 500); assert.equal(rec.recent.length, 2); assert.equal(rec.recent[0].score, 300);
  for (let i = 0; i < 20; i++) rec = addRun(rec, { score: i, wave: 1 }).records;
  assert.equal(rec.recent.length, ENDLESS.recentRuns);
  assert.deepEqual(cleanRecords({ best: { score: 'x' }, recent: [{ score: 5, wave: 2 }, 7, null] }).recent, [{ score: 5, wave: 2, date: '' }]);
});

test('the between-waves save round-trips, marks a wave in progress, and rejects junk', () => {
  const run = newRun(mulberry32(9)); clearWave(run, 60, mulberry32(9));
  const back = cleanSave(JSON.parse(JSON.stringify(saveOf(run, false))));
  assert.deepEqual([back.wave, back.hp, back.score, back.persona, back.inWave], [run.wave, run.hp, run.score, run.persona, false]);
  assert.equal(cleanSave(saveOf(run, true)).inWave, true);
  for (const junk of [null, 'x', {}, { wave: 2, hp: 50, score: 10, persona: 'nobody' }, { wave: 'a', hp: 1, score: 1, persona: 'fire' }]) assert.equal(cleanSave(junk), null);
  assert.equal(cleanSave({ wave: 3, hp: 999, score: 1, persona: 'ice' }).hp, ENDLESS.playerHp, 'health capped');
});
