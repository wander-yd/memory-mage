import { PLAYER_MESSAGES } from './messages.js';
import { readText, writeText } from './storage.js';

export const LANGUAGE_KEY = 'mmage.language.v1';
export const MESSAGES = {
  'zh-CN': {
    musicOff: '音乐 关', musicFailed: '音乐（无法播放）', sfxOff: '音效 关',
    language: '语言', menu: '菜单', gameMenu: '游戏菜单', resume: '返回游戏',
    music: '音乐', fullscreen: '全屏', restart: '重新开始', surrender: '投降',
    leave: '离开房间', animation: '场景动画', musicVolume: '音乐音量',
    sfx: '音效', sfxVolume: '音效音量', scene: '场景', rules: '规则',
    battle: '对战', preview: '场景预览', workshop: '像素工坊',
    title: 'Memory Mage · 记忆术士', workspace: '工作区', gameStep: '当前游戏步骤',
  },
  en: {
    musicOff: 'Music Off', musicFailed: 'Music Unavailable', sfxOff: 'Sound Effects Off',
    language: 'Language', menu: 'Menu', gameMenu: 'Game Menu', resume: 'Resume Game',
    music: 'Music', fullscreen: 'Fullscreen', restart: 'Restart', surrender: 'Surrender',
    leave: 'Leave Room', animation: 'Scene Animation', musicVolume: 'Music Volume',
    sfx: 'Sound Effects', sfxVolume: 'Effects Volume', scene: 'Scene', rules: 'Rules',
    battle: 'Battle', preview: 'Scene Preview', workshop: 'Pixel Workshop',
    title: 'Memory Mage', workspace: 'Workspace', gameStep: 'Current game step',
  },
};

for (const lang of Object.keys(MESSAGES)) Object.assign(MESSAGES[lang], PLAYER_MESSAGES[lang]);

export function initialLanguage(saved, languages = []) {
  if (Object.hasOwn(MESSAGES, saved)) return saved;
  return /^zh(?:-|$)/i.test(languages[0] || '') ? 'zh-CN' : 'en';
}
let language = initialLanguage(readText(LANGUAGE_KEY), globalThis.navigator?.languages || [globalThis.navigator?.language]);
const listeners = new Set();
export const getLanguage = () => language;
export function t(key, values = {}) {
  const text = MESSAGES[language][key] ?? MESSAGES['zh-CN'][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
}
export function setLanguage(next) {
  if (!Object.hasOwn(MESSAGES, next) || next === language) return;
  language = next;
  writeText(LANGUAGE_KEY, next);
  listeners.forEach((listener) => listener(next));
}
export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Only marked interface text is translated. Rune answers and match state are never touched. */
export function translateElements(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
}

export function mountLanguageSettings(doc = document) {
  const refresh = () => {
    doc.documentElement.lang = language;
    doc.title = t('title');
    translateElements(doc);
    doc.querySelectorAll('[data-language-picker]').forEach((el) => { el.value = language; });
  };
  const change = (event) => {
    if (event.target.matches('[data-language-picker]')) setLanguage(event.target.value);
  };
  doc.addEventListener('change', change);
  const unsubscribe = onLanguageChange(refresh);
  refresh();
  return () => { unsubscribe(); doc.removeEventListener('change', change); };
}

/** Error.message is evaluated when shown, rather than frozen in the language used during a request. */
export function localizedError(key, values = {}) {
  const error = new Error();
  Object.defineProperty(error, 'message', { configurable: true, get: () => t(key, values) });
  return error;
}
