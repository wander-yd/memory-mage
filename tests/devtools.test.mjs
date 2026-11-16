import test from 'node:test';
import assert from 'node:assert/strict';

/** Load devtools.js fresh with a fake page: host name, address query and what this browser remembered. */
async function page({ host = 'memory-mage-sage.vercel.app', search = '', saved } = {}) {
  const store = new Map(saved === undefined ? [] : [['mmage.devtools.v1', JSON.stringify(saved)]]);
  const cls = new Set(), attrs = {}, handlers = {};
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.location = { hostname: host, search };
  globalThis.document = { body: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } } };
  const button = { setAttribute: (k, v) => { attrs[k] = v; }, addEventListener: (k, f) => { handlers[k] = f; } };
  const { mountDevTools } = await import(`../js/shared/devtools.js?${Math.random()}`);
  const dt = mountDevTools(button);
  return { dt, cls, attrs, click: () => handlers.click(), saved: () => JSON.parse(store.get('mmage.devtools.v1') ?? 'null') };
}

test('players do not see the developer tabs by default', async () => {
  const p = await page();
  assert.equal(p.dt.on, false); assert.ok(!p.cls.has('dev')); assert.equal(p.attrs['aria-pressed'], 'false');
});
test('the menu switch shows them and is remembered', async () => {
  const p = await page(); p.click();
  assert.ok(p.cls.has('dev')); assert.equal(p.attrs['aria-pressed'], 'true'); assert.equal(p.saved(), true);
  const again = await page({ saved: true }); assert.ok(again.cls.has('dev'));
  again.click(); assert.ok(!again.cls.has('dev')); assert.equal(again.saved(), false);
});
test('?dev turns them on; localhost shows them unless switched off', async () => {
  const q = await page({ search: '?dev' }); assert.ok(q.cls.has('dev')); assert.equal(q.saved(), true);
  assert.ok((await page({ host: 'localhost' })).cls.has('dev'));
  assert.ok(!(await page({ host: 'localhost', saved: false })).cls.has('dev'));
});
