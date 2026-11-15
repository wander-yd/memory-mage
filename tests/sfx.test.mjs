import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, SFX_GROUPS, SFX_TUNE, TUNE_RANGE, TUNE_DEFAULT } from '../js/shared/sfxSounds.js';
import { voicesFor, cleanTune, tuneOf, createSfx } from '../js/shared/sfx.js';

const WAVES = ['square', 'triangle', 'sine', 'sawtooth', 'noise'];
/** Every combination of a sound's options the preview page offers (sliders: their ends and default). */
function variants(s) {
  let out = [{}];
  for (const o of s.options || []) {
    const vals = o.choices ? o.choices.map(([v]) => v) : o.flag ? [false, true] : [o.min, o.value, o.max];
    out = out.flatMap((base) => vals.map((v) => ({ ...base, [o.key]: v })));
  }
  return out;
}

test('every sound builds playable voices for every option', () => {
  const groups = new Set(SFX_GROUPS.map(([g]) => g));
  for (const [name, s] of Object.entries(SOUNDS)) {
    assert.ok(s.label && groups.has(s.group), `${name}: label and a known group`);
    for (const opts of variants(s)) {
      const vs = voicesFor(name, opts);
      assert.ok(vs.length > 0, name);
      for (const v of vs) {
        assert.ok(WAVES.includes(v.wave), `${name}: wave`);
        assert.ok(v.f.every((f) => f >= 20 && f <= 20000), `${name}: frequency in hearing range`);
        assert.ok(v.dur > 0 && v.dur <= 2000 && v.at >= 0, `${name}: timing`);
        assert.ok(v.vol > 0 && v.vol <= 0.6, `${name}: volume ${v.vol} not too loud`);
      }
    }
  }
});

test('sounds the battle uses all exist', () => {
  for (const n of ['countdown', 'go', 'memorize', 'recall', 'tick', 'claim', 'wrong', 'sealed', 'star', 'unsealed',
    'fireCast', 'fireHit', 'shieldUp', 'shieldBlock', 'diamond', 'heal', 'spade', 'club', 'ko', 'win', 'lose']) assert.ok(SOUNDS[n], n);
});

test('tuning scales pitch, length and volume', () => {
  const plain = voicesFor('win'), tuned = voicesFor('win', {}, { pitch: 2, length: 0.5, volume: 1.5 });
  tuned.forEach((v, i) => {
    assert.equal(v.f[0], plain[i].f[0] * 2);
    assert.equal(v.dur, plain[i].dur * 0.5); assert.equal(v.at, plain[i].at * 0.5);
    assert.ok(Math.abs(v.vol - plain[i].vol * 1.5) < 1e-12);
  });
});

test('bigger hits sound lower and louder; opponent claims softer and lower', () => {
  const small = voicesFor('fireHit', { power: 4 }), big = voicesFor('fireHit', { power: 36 });
  assert.ok(big[1].f[0] < small[1].f[0] && big[1].vol > small[1].vol);
  const me = voicesFor('claim', { kind: 'word' }), foe = voicesFor('claim', { kind: 'word', foe: true });
  assert.ok(foe[0].f[0] < me[0].f[0] && foe[0].vol < me[0].vol);
});

test('stored tuning is cleaned: unknown sounds, keys and junk dropped, numbers clamped', () => {
  const t = cleanTune({ win: { pitch: 9, length: '0.8', volume: 'x', echo: 3 }, nope: { pitch: 1 }, lose: 5 });
  assert.deepEqual(t, { win: { pitch: TUNE_RANGE.pitch[1], length: 0.8 } });
  assert.deepEqual(cleanTune(null), {}); assert.deepEqual(cleanTune('[broken'), {});
  assert.deepEqual(tuneOf('win', t), { ...TUNE_DEFAULT, ...(SFX_TUNE.win || {}), pitch: 2, length: 0.8 });
});

test('tuning can be changed, reset per sound and reset all', () => {
  const s = createSfx();                                   // no browser here: plays nothing, but tuning still works
  assert.equal(s.play('win'), false);
  s.tune.set('win', 'pitch', 1.5); s.tune.set('lose', 'volume', 0.5);
  assert.equal(s.tune.get('win').pitch, 1.5); assert.deepEqual(s.state.tuned.sort(), ['lose', 'win']);
  assert.deepEqual(JSON.parse(s.tune.exportText()).win, { ...TUNE_DEFAULT, pitch: 1.5 });
  s.tune.set('win', 'pitch', 1);                           // back to the default: no longer counted as changed
  assert.equal(s.tune.isChanged('win'), false);
  s.tune.reset('lose'); assert.deepEqual(s.state.tuned, []);
  s.tune.set('win', 'length', 2); s.tune.set('ko', 'volume', 0);
  s.tune.resetAll(); assert.deepEqual(s.state.tuned, []); assert.deepEqual(s.tune.get('ko'), tuneOf('ko', {}));
});
