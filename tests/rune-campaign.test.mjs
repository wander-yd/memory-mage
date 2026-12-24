import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage, t } from '../js/shared/i18n.js';
import { CAMPAIGN, PERSONAS } from '../js/rune/config.js';

test('every campaign level has a known opponent and a lesson card', () => {
  CAMPAIGN.forEach((lv, i) => {
    assert.ok(PERSONAS[lv.persona], `level ${i + 1} opponent`);
    assert.ok(lv.lesson && lv.lesson.title && lv.lesson.lines.length, `level ${i + 1} has a lesson`);
  });
});

test('lesson cards stay short: at most three lines, each a glance long', () => {
  for (const [lang, limit] of [['zh-CN', 24], ['en', 60]]) {
    setLanguage(lang);
    CAMPAIGN.forEach((lv, i) => {
      assert.ok(lv.lesson.lines.length <= 3, `${lang} level ${i + 1}: ${lv.lesson.lines.length} lines`);
      for (const line of lv.lesson.lines) assert.ok(line.length <= limit, `${lang} level ${i + 1}: ${line}`);
    });
  }
});

test('every kind of rune the first lesson leaves out is explained when it first shows up', () => {
  for (const [lang, number] of [['zh-CN', '数字'], ['en', 'Number']]) {
    setLanguage(lang);
    assert.ok(t('first.number').includes(number));
    for (const [suit, mark] of [['D', '♦'], ['H', '♥'], ['S', '♠'], ['C', '♣']]) assert.ok(t(`first.${suit}`).includes(mark), `${lang}: ${mark}`);
  }
});
