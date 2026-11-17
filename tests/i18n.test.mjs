import test from 'node:test';
import assert from 'node:assert/strict';
import { initialLanguage, setLanguage, getLanguage, t, onLanguageChange, MESSAGES, LANGUAGE_KEY, mountLanguageSettings } from '../js/shared/i18n.js';

test('saved choice wins; Chinese browser language selects Chinese; others use English', () => {
  assert.equal(initialLanguage('en', ['zh-TW']), 'en');
  assert.equal(initialLanguage('zh-CN', ['en']), 'zh-CN');
  assert.equal(initialLanguage('invalid', ['zh-TW']), 'zh-CN');
  assert.equal(initialLanguage(null, ['fr']), 'en');
  assert.equal(initialLanguage(null, []), 'en');
  assert.deepEqual(Object.keys(MESSAGES.en).sort(), Object.keys(MESSAGES['zh-CN']).sort());
});

test('switch persists only language, notifies once, and works with blocked storage', () => {
  const data = new Map([['mmage.solo.v1', '{"cleared":3}']]);
  globalThis.localStorage = { getItem:k=>data.get(k), setItem:(k,v)=>data.set(k,v) };
  setLanguage('zh-CN');
  let changes = 0; const stop = onLanguageChange(() => changes++);
  setLanguage('en'); setLanguage('en'); setLanguage('invalid');
  assert.equal(changes, 1); assert.equal(t('menu'), 'Menu');
  assert.equal(data.get(LANGUAGE_KEY), 'en');
  assert.equal(data.get('mmage.solo.v1'), '{"cleared":3}');
  stop(); globalThis.localStorage = {setItem(){throw Error('blocked')}};
  setLanguage('zh-CN'); assert.equal(getLanguage(), 'zh-CN');
});

test('both pickers update without rebuilding or touching the game surface', () => {
  const label = {dataset:{i18n:'menu'}, textContent:''}, pickers=[{},{}];
  let handler;
  const doc={documentElement:{}, title:'',
    querySelectorAll:q=>q==='[data-i18n]'?[label]:q==='[data-language-picker]'?pickers:[],
    addEventListener:(name,fn)=>{handler=fn}, removeEventListener(){}};
  const dispose=mountLanguageSettings(doc);
  handler({target:{matches:()=>true,value:'en'}});
  assert.equal(doc.documentElement.lang,'en'); assert.equal(doc.title,'Memory Mage');
  assert.equal(label.textContent,'Menu'); assert.ok(pickers.every(p=>p.value==='en'));
  dispose();
});
