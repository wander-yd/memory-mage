// Endless mode rules, kept free of the page so they can be tested: wave difficulty, opponents, health between waves,
// scoring, records and the between-waves save. The page (main.js) calls these and stores the results.
import { ENDLESS, CAMPAIGN, PERSONAS } from './config.js';

const E = ENDLESS;
export const isBossWave = (wave) => wave % E.bossEvery === 0;

/** The opponent's skill for a wave: the campaign levels for waves 1-6, then stronger every wave, never past the floors. */
export function waveSkill(wave) {
  const base = CAMPAIGN[Math.min(wave, CAMPAIGN.length) - 1], k = Math.max(0, wave - CAMPAIGN.length), g = E.growth, f = g.speed ** k;
  return { ...base,
    memory: Math.min(g.memoryMax, base.memory + g.memory * k),
    mistake: Math.max(g.mistakeMin, base.mistake - g.mistake * k),
    typeMs: Math.max(g.typeMsMin, base.typeMs * f),
    thinkMs: Math.max(g.thinkMsMin, base.thinkMs * f),
    reactMs: Math.max(g.reactMsMin, base.reactMs * f),
    starMs: base.starMs.map((ms, i) => Math.max(g.starMsMin[i], ms * f)),
    sealCapMs: Math.max(g.sealCapMsMin, base.sealCapMs * f),
    style: waveStyle(base.style, k) };
}
/** Past the campaign, opponents get harder to read: less focus on their signature, more switching (half of what focus loses). */
function waveStyle(st, k) {
  const g = E.growth, focus = Math.max(g.focusMin, st.focus - g.focus * k);
  return { ...st, focus, switch: Math.min(g.switchMax, st.switch + (st.focus - focus) / 2) };
}
export function foeHpFor(wave) {
  const hp = Math.min(E.foeHp.max, E.foeHp.start + E.foeHp.perWave * (wave - 1));
  return isBossWave(wave) ? hp + E.bossHpBonus : hp;
}
/** Boss waves bring the Archmage; other waves a random opponent, never the same one twice in a row. */
export function pickPersona(wave, previous, rng = Math.random) {
  if (isBossWave(wave)) return 'archmage';
  const pool = Object.keys(PERSONAS).filter((p) => p !== 'archmage' && p !== previous);
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

export function newRun(rng = Math.random) {
  return { wave: 1, hp: E.playerHp, score: 0, persona: pickPersona(1, null, rng), combo: 0, waveScore: emptyWaveScore() };
}
const emptyWaveScore = () => ({ claims: 0, combo: 0, damage: 0 });

/** You claimed a rune: points for the claim and the combo. Returns the points gained. */
export function scoreClaim(run) {
  const S = E.score, combo = Math.min(S.comboMax, S.comboStep * run.combo);
  run.combo++; run.waveScore.claims += S.claim; run.waveScore.combo += combo; run.score += S.claim + combo;
  return S.claim + combo;
}
/** Damage of yours that got through to the opponent. Returns the points gained. */
export function scoreDamage(run, dealt) {
  const pts = Math.max(0, Math.round(dealt)) * E.score.damage;
  run.waveScore.damage += pts; run.score += pts; return pts;
}
export function scoreMiss(run) { run.combo = 0; }

/**
 * You won the wave with `hpLeft` health. Adds the clear bonus, heals a little and sets up the next wave.
 * Returns what to show between waves: { wave, boss, parts: {claims, combo, damage, clear, health}, gained, healed, next }.
 */
export function clearWave(run, hpLeft, rng = Math.random) {
  const S = E.score, boss = isBossWave(run.wave), mult = boss ? S.bossMultiplier : 1;
  const clear = S.waveClear * run.wave * mult, health = Math.max(0, hpLeft) * S.hpLeft * mult;
  run.score += clear + health;
  const parts = { ...run.waveScore, clear, health }, gained = Object.values(parts).reduce((a, b) => a + b, 0);
  const done = run.wave, hp = Math.min(E.playerHp, Math.max(0, hpLeft) + E.healBetween);
  const healed = hp - Math.max(0, hpLeft);
  Object.assign(run, { wave: done + 1, hp, prev: run.persona, persona: pickPersona(done + 1, run.persona, rng), combo: 0, waveScore: emptyWaveScore() });
  return { wave: done, boss, parts, gained, healed, next: { wave: run.wave, persona: run.persona, hp: run.hp, foeHp: foeHpFor(run.wave) } };
}

// ---------- records and the between-waves save ----------
const num = (v, lo = 0) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.floor(Number(v))) : null);
/** Records as stored; anything broken is dropped. { best: {score, wave, date} | null, recent: [...] } */
export function cleanRecords(raw) {
  const run = (r) => (r && num(r.score) != null && num(r.wave, 1) != null ? { score: num(r.score), wave: num(r.wave, 1), date: String(r.date || '') } : null);
  return { best: run(raw?.best), recent: (Array.isArray(raw?.recent) ? raw.recent : []).map(run).filter(Boolean).slice(0, E.recentRuns) };
}
/** A finished run: `wave` is the wave it ended on. Returns { records, newBest }. */
export function addRun(records, { score, wave }, date = new Date().toISOString().slice(0, 10)) {
  const r = cleanRecords(records), entry = { score, wave, date };
  const newBest = !r.best || score > r.best.score;
  return { records: { best: newBest ? entry : r.best, recent: [entry, ...r.recent].slice(0, E.recentRuns) }, newBest };
}
/** A saved run, if it is usable. inWave: the save was made when a wave started (so leaving now ends the run). */
export function cleanSave(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const wave = num(raw.wave, 1), hp = num(raw.hp, 1), score = num(raw.score);
  if (wave == null || hp == null || score == null || !PERSONAS[raw.persona]) return null;
  return { wave, hp: Math.min(E.playerHp, hp), score, persona: raw.persona, prev: PERSONAS[raw.prev] ? raw.prev : undefined,
    combo: 0, waveScore: emptyWaveScore(), inWave: !!raw.inWave };
}
export const saveOf = (run, inWave) => ({ wave: run.wave, hp: run.hp, score: run.score, persona: run.persona, prev: run.prev, inWave });
