import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../js/shared/i18n.js';
import { CAMPAIGN, PERSONAS } from '../js/rune/config.js';

test('every campaign level has a known opponent and a lesson card', () => {
  CAMPAIGN.forEach((lv, i) => {
    assert.ok(PERSONAS[lv.persona], `level ${i + 1} opponent`);
    assert.ok(lv.lesson && lv.lesson.title && lv.lesson.lines.length, `level ${i + 1} has a lesson`);
  });
});

test('the first lesson explains every kind of rune', () => {
  for (const [lang, words] of [['zh-CN', ['单词', '数字']], ['en', ['Words', 'Number']]]) {
    setLanguage(lang);
    const text = CAMPAIGN[0].lesson.lines.join('');
    for (const k of [...words, '♦', '♥', '♠', '♣']) assert.ok(text.includes(k), `${lang}: ${k}`);
  }
});
