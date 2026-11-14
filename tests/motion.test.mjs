import test from 'node:test';
import assert from 'node:assert/strict';
const values = new Map([['studio.fx.v1', '{"terrace":{"fogK":0.5}}']]);
globalThis.localStorage = { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v) };
let serial = 0;
const load = () => import(`../js/shared/motion.js?test=${++serial}`);

test('initialize once, retain later adjustments, and leave other settings untouched', async () => {
  const first = await load();
  assert.deepEqual(first.motion, {manual:70, auto:38});
  first.saveMotion('manual', 54); first.saveMotion('auto', 22);
  const next = await load();
  assert.deepEqual(next.motion, {manual:54, auto:22});
  assert.equal(values.get('studio.fx.v1'), '{"terrace":{"fogK":0.5}}');
});
test('old motion version resets only its two amplitudes', async () => {
  values.set('studio.motion.v1', JSON.stringify({version:0, manual:12, auto:9}));
  const m = await load();
  assert.deepEqual(m.motion, {manual:70, auto:38});
  assert.deepEqual(m.motionOffset([1,1]), [70,28]);
  assert.deepEqual(m.motionOffset([1,1],true), [38,15.200000000000001]);
  const cur=[34,8]; m.stepMotion(cur,m.motionOffset([1,1]),0.08);
  assert.deepEqual(cur,[36.88,9.6]);
});
test('blocked storage still allows this session to adjust amplitudes', async () => {
  globalThis.localStorage = {getItem(){throw Error('blocked')},setItem(){throw Error('blocked')}};
  const m=await load();
  assert.deepEqual(m.motion,{manual:70,auto:38});
  m.saveMotion('auto', 20); assert.equal(m.motion.auto,20);
});
