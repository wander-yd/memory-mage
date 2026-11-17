import { t, mountLanguageSettings, translateElements, onLanguageChange } from '../shared/i18n.js';
// Rune battle page: lobby, networking, and feeding authoritative state to the UI and the stage.
// Rules live in js/rune/*, drawing in stage.js and js/rune/ui.js. The Host runs the match; the Guest only sends intents.
import { createMatch } from '../rune/match.js';
import { newClient, reduce } from '../rune/client.js';
import { hostRoom, joinRoom, normalizeCode, withHeartbeat, makeClock, steadyInterval } from '../rune/net.js';
import { mountRuneUi } from '../rune/ui.js';
import { createBattleStage } from './stage.js';
import { mountScenePicker } from '../shared/scenes.js';
import { mountFullscreen } from '../shared/fullscreen.js';
import { createBgm } from '../shared/bgm.js';
import { createSfx } from '../shared/sfx.js';
import { mountHud } from '../scene/hud.js';
import { VITALS, TIMING, SUDDEN_DEATH, PERSONAS, CAMPAIGN, FREE_DIFFICULTY } from '../rune/config.js';
import { createBot } from '../rune/bot.js';
import { readJson, writeJson, removeKey, readText, writeText } from '../shared/storage.js';
import { ENDLESS } from '../rune/config.js';
import { waveSkill, foeHpFor, isBossWave, newRun, scoreClaim, scoreDamage, scoreMiss, clearWave, cleanRecords, addRun, cleanSave, saveOf } from '../rune/endless.js';
import { $, esc } from '../shared/util.js';
import { mountDevTools } from '../shared/devtools.js';

mountLanguageSettings();
mountScenePicker($('scenePick'));
mountFullscreen($('fsbox'), $('fsBtn'), { key: false });   // F is a letter players type here

// ---------- background music (starts on the first click or key press; settings are remembered) ----------
const bgm = createBgm({ src: 'assets/audio/pixel-clash.mp3', volume: 0.4 });
bgm.onChange((s) => {
  const b = $('musicBtn'), v = $('musicVol');
  b.setAttribute('aria-pressed', String(s.on));
  b.textContent = t(s.failed ? 'musicFailed' : s.on ? 'music' : 'musicOff');
  b.disabled = s.failed;
  if (document.activeElement !== v) v.value = Math.round(s.volume * 100);
});
$('musicBtn').addEventListener('click', () => {
  // If this very click is what just started the music, don't also switch it off.
  if (bgm.state.on && Date.now() - bgm.state.unlockedAt < 400) return;
  bgm.toggle();
});
$('musicVol').addEventListener('input', (e) => { bgm.setVolume(e.target.value / 100); if (+e.target.value > 0 && !bgm.state.on) bgm.setOn(true); });

// ---------- sound effects (own switch and volume; per-sound tuning comes from the preview page) ----------
const sfx = createSfx();
sfx.onChange((s) => {
  const b = $('sfxBtn'), v = $('sfxVol');
  b.setAttribute('aria-pressed', String(s.on)); b.textContent = t(s.on ? 'sfx' : 'sfxOff');
  if (document.activeElement !== v) v.value = Math.round(s.volume * 100);
});
onLanguageChange(() => {
  $('musicBtn').textContent = t(bgm.state.failed ? 'musicFailed' : bgm.state.on ? 'music' : 'musicOff');
  $('sfxBtn').textContent = t(sfx.state.on ? 'sfx' : 'sfxOff');
});
$('sfxBtn').addEventListener('click', () => sfx.toggle());
mountDevTools($('devBtn'));
$('sfxVol').addEventListener('input', (e) => { sfx.setVolume(e.target.value / 100); if (+e.target.value > 0 && !sfx.state.on) sfx.setOn(true); });
/** Battle sounds, played when each spell lands (in step with the animation). The launch sound comes from the stage. */
function impactSound(e) {
  if (e.t === 'attack') {
    if (e.damage <= 0) return;
    if (e.kind === 'diamond') sfx.play('diamond'); else sfx.play('fireHit', { power: e.damage });
    if (e.blocked > 0) sfx.play('shieldBlock');
  } else if (e.t === 'shield') sfx.play('shieldUp');
  else if (e.t === 'spade') sfx.play('spade');
  else if (e.t === 'heal') sfx.play('heal');
  else if (e.t === 'club') sfx.play('club');
  else if (e.t === 'ko') sfx.play('ko');
}
const view = $('view');
const gameUi = $('gameUi'), menu = $('gameMenu'), menuButton = $('menuBtn');
let focusBeforeMenu = null;
function setMenu(open) {
  if (open) focusBeforeMenu = document.activeElement;
  menu.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
  gameUi.inert = open;
  if (open) $('menuClose').focus({ preventScroll: true });
  else {
    const target = focusBeforeMenu?.isConnected ? focusBeforeMenu : menuButton;
    target.focus({ preventScroll: true });
  }
}
menuButton.addEventListener('click', () => setMenu(menu.hidden));
$('menuClose').addEventListener('click', () => setMenu(false));
menu.addEventListener('click', (e) => { if (e.target === menu) setMenu(false); });
document.addEventListener('keydown', (e) => {
  if (menu.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setMenu(false); }
  if (e.key === 'Tab') {
    const buttons = [...menu.querySelectorAll('button:not(:disabled),select,input,summary,a[href]')].filter((x) => x.getClientRects().length);
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
}, true);
for (const surface of [gameUi, menu, document.querySelector('.stage-tools')]) {   // (the music unlock listens on window, so these stopPropagation calls don't block it)
  for (const event of ['pointerdown', 'pointermove']) surface.addEventListener(event, (e) => e.stopPropagation());
}
/** mode: 'interaction' (full panel), 'bar' (small clickable bar at the bottom, board stays visible), 'idle' (nothing). */
function showScreen(html, mode = 'interaction') {
  menuAt = null;                                   // a menu screen sets this again right after
  gameUi.classList.toggle('menu', mode === 'menu');
  gameUi.classList.toggle('battle', mode === 'bar' || mode === 'gameover');
  gameUi.classList.toggle('compact', mode === 'bar' || mode === 'gameover');   // not 'bar': site.css already uses that name
  gameUi.classList.toggle('gameover', mode === 'gameover');
  gameUi.classList.toggle('idle', mode === 'idle');
  view.innerHTML = html;
  translateElements(view);
  view.querySelectorAll('[data-language-picker]').forEach(el => { el.value = document.documentElement.lang; });
  view.scrollTop = 0;
}

const params = new URLSearchParams(location.search);
const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
if (isLocalhost && params.has('fast')) Object.assign(TIMING, { memorizeSeconds: 3, roundEndSeconds: 2 });   // test helpers (localhost only)
if (isLocalhost && params.get('recall')) TIMING.recallSeconds = Number(params.get('recall'));
if (isLocalhost && params.get('sd')) SUDDEN_DEATH.round = Number(params.get('sd'));

// ---------- state ----------
// G.you is 0 for the Host (red mage) and 1 for the Guest (blue mage).
const G = { role: null, you: 0, client: newClient(), match: null, link: null, room: null, clock: null,
  readyFor: 0, fxBusy: 0, claimSeq: 0, pending: new Map(), panelKey: '', lastSnapAsk: 0, stopTick: null,
  shown: null,                 // what the HUD shows while combat animations are still playing (null = the real state)
  peerVis: 'visible', hiddenSince: null, hiddenLong: false,
  solo: null,                  // single player: { mode: 'campaign' | 'free', level, persona, skill, recorded }
  bot: null };
let stage = null;
const hud = mountHud($('hud'));
const nowMs = () => Date.now();
/** A deadline as local wall-clock time (the Guest converts from the Host's clock). */
const localTime = (t) => (G.clock ? G.clock.toLocal(t) : t);

const ui = mountRuneUi($('runeLayer'), {
  canAct: () => G.client.phase === 'RECALLING' && !G.client.challenge && menu.hidden,
  isMenuOpen: () => !menu.hidden,
  onType: submitClaim,
  onStar: (i) => sfx.play('star', { i }),
  onConstellationDone: (id) => {
    const msg = { roundId: G.client.roundId, challengeId: id };
    if (G.role === 'host') G.match.constellationDone({ who: 0, ...msg }, nowMs());
    else G.link.send({ t: 'CONSTELLATION_DONE', ...msg });
  },
});
ui.show(false);

// ---------- HUD ----------
function names() {
  const you = G.you;
  if (G.solo) { hud.setName(0, 'YOU · RED'); hud.setName(1, PERSONAS[G.solo.persona].name); return; }
  hud.setName(0, you === 0 ? 'YOU · RED' : 'OPPONENT · RED'); hud.setName(1, you === 1 ? 'YOU · BLUE' : 'OPPONENT · BLUE');
}
/** HP, Shield and buff chips follow the animations: they change when a spell lands, never before.
 *  G.shown holds that on-screen state while animations are queued; once they finish it is dropped and the real state shows. */
const shownPlayers = () => G.shown || G.client.combat?.players || null;
function syncHud() {
  const p = shownPlayers();
  const maxOf = (i) => G.client.combat?.players[i]?.maxHp ?? VITALS.maxHp;   // a boss can have more than the usual 100
  [0, 1].forEach((i) => hud.setHp(i, p ? p[i].hp : maxOf(i), maxOf(i)));
  hud.setRound(G.client.round ? (G.client.sudden ? '突然死亡' : 'ROUND ' + G.client.round) : 'ROUND 1');
  names();
  if (p) ui.setBadges({ players: p }, G.you);
  if (stage && p) stage.setShields(p.map((x) => x.shield));
}
const onImpact = (e) => { impactSound(e); if (e.after) { G.shown = e.after; syncHud(); } };

// ---------- claims ----------
function submitClaim(coordinate, answer) {
  const claimId = `${G.you}-${++G.claimSeq}-${Math.random().toString(36).slice(2, 6)}`;
  G.pending.set(claimId, coordinate);
  const msg = { who: G.you, roundId: G.client.roundId, claimId, coordinate, answer: String(answer).slice(0, 40) };
  if (G.role === 'host') G.match.claim(msg, nowMs());
  else {
    G.link.send({ t: 'CLAIM_ATTEMPT', ...msg });
    setTimeout(() => { if (G.pending.has(claimId)) { G.pending.delete(claimId); ui.toast('没有收到房主的回应', 'bad'); } }, 5000);
  }
}
const REASON = { wrong: '不对，这格锁 1.5 秒', taken: '被对手抢先了', blocked: '你被星座封印了', 'too-early': '还在记忆阶段', 'stale-round': '', phase: '', empty: '这里是空格', partial: '', locked: '' };
function onRejected(msg) {
  const coord = G.pending.get(msg.claimId); G.pending.delete(msg.claimId);
  if (coord) ui.claimResult(coord, false, msg.reason);
  if (msg.reason === 'wrong') sfx.play('wrong');
  if (msg.reason === 'wrong' && G.solo?.mode === 'endless') scoreMiss(G.solo.run);
  if (msg.reason === 'wrong') hintOnce('wrong', '打满长度还不对：这一格对你锁 1.5 秒。先去抢别的格子，等一下再回来。');
  if (REASON[msg.reason]) ui.toast(REASON[msg.reason], 'bad');
}

// ---------- applying authoritative messages (Host and Guest alike) ----------
function handle(msg) {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'RESET') { resetLocal(); return; }
  if (msg.type === 'CLAIM_REJECTED') { onRejected(msg); return; }     // private reply: never part of the shared sequence
  const before = G.client;
  const { client, events } = reduce(G.client, msg);
  G.client = client;
  // A claim's result arrives just before its animation: keep showing the old numbers until the spell lands.
  if (msg.type === 'CLAIM_ACCEPTED' && !G.shown && before.combat) G.shown = before.combat.players;
  if (msg.type === 'CLAIM_ACCEPTED' && msg.who === G.you) {
    const coord = G.pending.get(msg.claimId); G.pending.delete(msg.claimId);
    if (coord) ui.claimResult(coord, true); ui.toast('认领成功', 'good');
  }
  for (const e of events) {
    if (!stage) { onImpact(e); continue; }
    G.fxBusy++; stage.queueRune(e, onImpact).then(() => { if (--G.fxBusy === 0) { G.shown = null; syncHud(); } });
  }
  if (msg.type !== 'CLAIM_ACCEPTED' && G.fxBusy === 0) G.shown = null;   // nothing playing: show the real state
  if (client.needsSnapshot && G.role === 'guest' && nowMs() - G.lastSnapAsk > 1000) { G.lastSnapAsk = nowMs(); G.link.send({ t: 'REQUEST_SNAPSHOT' }); }
  if (before.roundId !== client.roundId) ui.clearInput();
  playPhaseSounds(before, client, msg);
  if (G.solo?.mode === 'endless' && !G.solo.ended) {        // points: your claims (here), your damage (its combat events)
    const run = G.solo.run;
    let gain = msg.type === 'CLAIM_ACCEPTED' && msg.who === G.you ? scoreClaim(run) : 0;
    for (const e of events) if (e.t === 'attack' && e.who === G.you) gain += scoreDamage(run, e.dealt);
    if (gain) ui.setScore(endlessLabel(), run.score, gain);
  }
  if (before.phase !== client.phase && client.phase === 'MEMORIZING') ui.toast('记住所有符文！');
  if (before.phase !== client.phase && client.phase === 'RECALLING') hintOnce('recall', '把鼠标移到有符文的格子上，直接打字。打对就自动认领，不用按 Enter。');
  if (!before.challenge && client.challenge) hintOnce('club', '你被梅花封印了：按编号 1、2、3… 依次点星星（或按住鼠标拖过去），连完才能继续认领。');
  if (before.phase !== client.phase && client.phase === 'RECALLING') ui.toast(client.sudden ? `突然死亡：先认领 ${SUDDEN_DEATH.winCount} 个获胜，${SUDDEN_DEATH.idleSeconds} 秒没人认领就结算` : '开始回忆：鼠标悬停符文直接打字，打对自动认领');
  render();
  if (client.phase === 'READY' && G.readyFor !== client.roundId) {
    const roundId = G.readyFor = client.roundId;               // tell the Host we have the board and are ready, right away:
    if (G.role === 'host') G.match.ready(0, roundId, nowMs());   // a timer here could be held back for a minute in a hidden tab
    else G.link.send({ t: 'READY', roundId });
  }
}

/** Sounds for what just changed: phases, claims, seals, the end of the match. */
function playPhaseSounds(before, c, msg) {
  if (msg.type === 'CLAIM_ACCEPTED') sfx.play('claim', { kind: msg.runeType, foe: msg.who !== G.you });
  if (!before.challenge && c.challenge) sfx.play('sealed');
  if (before.challenge && !c.challenge && c.phase === 'RECALLING') sfx.play('unsealed');
  if (before.phase === c.phase) return;
  if (c.phase === 'MEMORIZING') { if (before.phase === 'COUNTDOWN') sfx.play('go'); setTimeout(() => sfx.play('memorize'), 150); }
  if (c.phase === 'RECALLING') sfx.play('recall');
  if (c.phase === 'MATCH_END' && !['disconnect', 'host-lost', 'ready-timeout'].includes(c.endReason)) {
    if (c.winner === G.you) sfx.play('win'); else if (c.winner != null) sfx.play('lose');
  }
}
const boardInPlay = () => ['MEMORIZING', 'RECALLING'].includes(G.client.phase);
function render() {
  const c = G.client;
  ui.render(c); ui.show(!['WAITING', 'READY', 'COUNTDOWN'].includes(c.phase) && !!c.board);   // nothing to peek at before memorizing
  stage?.setCalm(boardInPlay());   // no parallax or sway while the player is reading or typing on the board
  $('surrender').disabled = !G.role || ['WAITING', 'MATCH_END'].includes(c.phase);
  if (c.phase !== 'COUNTDOWN') ui.setCountdown(null);                 // don't wait for the next clock tick
  ui.showConstellation(c.challenge && c.phase === 'RECALLING' ? c.challenge : null);
  $('stage').classList.toggle('in-menu', c.phase === 'WAITING');   // no health bars or round number before a match starts
  syncHud(); renderPanel();
}

function renderPanel() {
  const c = G.client, key = `${c.phase}:${c.roundId}:${c.endReason}:${c.winner}`;
  if (key === G.panelKey) return;
  G.panelKey = key;
  if (c.phase === 'COUNTDOWN') showScreen('', 'idle');
  else if (c.phase === 'READY') showScreen(`<div class="stack center"><div class="eyebrow">第 ${c.round} 回合${c.sudden ? ' · 突然死亡' : ''}</div><h2 class="title">${c.sudden ? `突然死亡：回忆不限时，先认领 ${SUDDEN_DEATH.winCount} 个获胜` : '新的符文板就绪，等待双方准备…'}</h2></div>`, 'bar');
  else if (c.phase === 'MEMORIZING' || c.phase === 'RECALLING') showScreen('', 'idle');
  else if (c.phase === 'ROUND_END') {
    const s = c.summary || { claimed: [0, 0], unclaimed: 0, reason: '' }, me = G.you;
    showScreen(`<div class="stack center"><div class="eyebrow">第 ${c.round} 回合结束 · ${s.reason === 'cleared' ? '符文全部被认领' : '时间到'}</div>
      <h2 class="title">你认领了 ${s.claimed[me]} 个 · 对手 ${s.claimed[1 - me]} 个 · 没人认领 ${s.unclaimed} 个</h2>
      <p class="muted">所有符文的答案已显示在板上。生命 ${s.hp[me]} vs ${s.hp[1 - me]} · 护盾 ${s.shield[me]} vs ${s.shield[1 - me]}。马上进入下一回合……</p></div>`, 'bar');
  } else if (c.phase === 'MATCH_END' && G.solo?.mode === 'endless') {
    endlessEnd(c);
  } else if (c.phase === 'MATCH_END') {
    const why = { disconnect: '对手断线了，比赛结束。', 'host-lost': '房主断线了，比赛结束。', 'ready-timeout': '有一方迟迟没有准备好，比赛结束。' }[c.endReason];
    const whyMore = (c.endReason === 'disconnect' || c.endReason === 'host-lost') && c.endDetail ? `<p class="muted small">原因：${esc(c.endDetail)}</p>` : '';
    const count = (o) => c.board ? c.board.runes.filter((r) => r.claimedBy === o).length : 0;
    const mine = count(G.you === 0 ? 'player1' : 'player2'), theirs = count(G.you === 0 ? 'player2' : 'player1');
    const sd = { 'sudden-count': `突然死亡：${c.winner === G.you ? '你' : '对手'}先认领了 ${SUDDEN_DEATH.winCount} 个符文（你 ${mine} : ${theirs} 对手）。`,
      'sudden-idle': `突然死亡：${SUDDEN_DEATH.idleSeconds} 秒没人认领，按本回合认领数结算（你 ${mine} : ${theirs} 对手）${mine === theirs ? '，数量相同比生命' : ''}。` }[c.endReason];
    const won = c.winner === G.you;
    const title = why ? '比赛结束' : c.endReason === 'surrender' ? (c.endBy === G.you ? '你投降了' : '对手投降了，你赢了！') : won ? '你赢了！' : c.winner == null ? '平局' : '你输了';
    const p = c.combat?.players, me = G.you;
    const stats = p ? `<p class="muted">共 ${c.round} 回合 · 生命 你 ${p[me].hp} / 对手 ${p[1 - me].hp} · 护盾 你 ${p[me].shield} / 对手 ${p[1 - me].shield} · 板上已显示所有答案</p>` : '';
    showScreen(`<div class="go"><div class="go-text"><div class="eyebrow">GAME OVER</div><h2 class="title ${why ? '' : won ? 'win' : 'lose'}">${title}</h2>${why ? `<p class="muted">${why}</p>${whyMore}` : (sd ? `<p class="muted">${sd}</p>` : '') + stats}</div>
      <div class="row go-actions">${G.solo && soloNext(won) ? '<button type="button" class="primary" id="nextLevel">下一关</button>' : ''}${G.role === 'host' && !why ? `<button type="button" ${G.solo && soloNext(won) ? '' : 'class="primary"'} id="rematch">再来一局</button>` : ''}${G.role === 'guest' && !why ? '<span class="muted">等待房主开始下一局…</span>' : ''}
      <button type="button" id="toLobby">返回菜单</button></div></div>`, 'gameover');
    $('rematch')?.addEventListener('click', beginMatch); $('toLobby').addEventListener('click', () => leave());
    $('nextLevel')?.addEventListener('click', () => startCampaign(G.solo.level + 1));
    if (G.solo) recordSolo(won, c);
  }
}

/** Countdown shown inside the game. The Host's deadlines are converted to local time on the Guest. */
function tickClock() {
  const quiet = G.link && !G.link.closed && G.client.phase !== 'MATCH_END' ? G.link.quietMs : 0;   // 5 s of silence: warn, 20 s: give up
  ui.setNetWarning(quiet >= 5000 ? Math.floor(quiet / 1000) : null);
  const c = G.client, left = (c.deadline ? Math.max(0, Math.ceil((localTime(c.deadline) - nowMs()) / 1000)) : null);
  ui.setCountdown(c.phase === 'COUNTDOWN' ? Math.max(1, left) : null);
  // Beeps: each countdown number, and the last 3 seconds of recall (not in sudden death, which has no end time).
  const beep = c.phase === 'COUNTDOWN' ? `c${c.roundId}:${Math.max(1, left)}` : c.phase === 'RECALLING' && !c.sudden && left > 0 && left <= 3 ? `r${c.roundId}:${left}` : null;
  if (beep && beep !== G.lastBeep) { G.lastBeep = beep; sfx.play(beep[0] === 'c' ? 'countdown' : 'tick'); }
  if (c.phase === 'MEMORIZING') ui.setClock('记忆', left, left <= 3);
  else if (c.phase === 'RECALLING' && c.sudden) {
    const n = (o) => (c.board ? c.board.runes.filter((r) => r.claimedBy === o).length : 0), me = G.you === 0 ? 'player1' : 'player2';
    ui.setClock(`${c.challenge ? '被封印 · ' : ''}突然死亡 · 你 ${n(me)} : ${n(me === 'player1' ? 'player2' : 'player1')} 对手`, left <= 5 ? left : '∞', left <= 5);
  } else if (c.phase === 'RECALLING') ui.setClock(c.challenge ? '被封印' : '回忆', left, left <= 5);
  else if (c.phase === 'ROUND_END') ui.setClock('下一回合', left, false);
  else ui.setClock('', null);
}

// ---------- disconnect diagnostics ----------
// Track whether this page has been in the background, so a dropped match can say why it probably happened.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) G.hiddenSince = nowMs();
  else { if (G.hiddenSince && nowMs() - G.hiddenSince > 60000) G.hiddenLong = true; G.hiddenSince = null; }
});
function linkLostDetail(reason) {
  const what = reason === 'timeout' ? `对方 ${Math.round((G.link?.timeoutMs || 20000) / 1000)} 秒没有任何回应（网络中断、电脑休眠或浏览器被暂停）`
    : reason === 'closed' ? '连接被对方关闭（对方关了页面、刷新或离开了房间）'
    : reason === 'send-failed' ? '发送数据失败，连接已经不可用'
    : String(reason || '').startsWith('error') ? `连接出错（${reason}）` : `连接结束（${reason || '未知'}）`;
  const mine = document.hidden ? '你的页面当时在后台' : G.hiddenLong ? '你的页面之前在后台停留超过 1 分钟' : '你的页面一直在前台';
  return `${what}；${mine}；对方页面最后报告：${G.peerVis === 'hidden' ? '在后台' : '在前台'}。`;
}

// ---------- menus ----------
// Home (继续战役 / 单人模式 / 双人模式), the single-player screen with tabs (战役 / 无尽模式 / 自由对战), and the two-player screen.
// lobby(message, to) shows one of them; `to` = { screen: 'home' | 'solo' | 'duo', tab }. Leaving a match reloads the page,
// so where to come back to is kept in sessionStorage across that reload.
const BACK_KEY = 'mmage.menu.back', TAB_KEY = 'mmage.menu.tab.v1';
const SOLO_TABS = [['campaign', '战役'], ['endless', '无尽模式'], ['free', '自由对战']];
let menuAt = null;                                  // the menu screen on show (null while playing or on a lesson card)
const freePick = { persona: 'fire', diff: 1 };
const levelTag = (i) => (i === CAMPAIGN.length - 1 ? 'BOSS' : `第 ${i + 1} 关`);
function takeBack() {
  try { const v = JSON.parse(sessionStorage.getItem(BACK_KEY)); sessionStorage.removeItem(BACK_KEY); return v; } catch { return null; }
}
/** Where "back to the menu" should land for the match being played now. */
function originOf() {
  if (!G.solo) return { screen: G.role ? 'duo' : 'home' };
  return { screen: 'solo', tab: { campaign: 'campaign', free: 'free', endless: 'endless' }[G.solo.mode] || 'campaign' };
}

function lobby(message = '', to = takeBack() || { screen: 'home' }) {
  stopSession();
  G.client = newClient(); G.panelKey = ''; render(); ui.show(false); ui.setClock('', null);
  if (to.screen === 'solo') soloScreen(to.tab, message);
  else if (to.screen === 'duo') duoScreen(message);
  else homeScreen(message);
}
function menuFocus() { view.querySelector('[data-autofocus]')?.focus({ preventScroll: true }); }
function backButton() { return '<button type="button" class="menu-back" id="menuBack" aria-label="返回主菜单">← 返回</button>'; }
function mountBack() { $('menuBack')?.addEventListener('click', () => lobby('', { screen: 'home' })); }
function mountHowTo() { $('howTo')?.addEventListener('click', () => { setMenu(true); const d = menu.querySelector('details'); if (d) d.open = true; }); }

function homeScreen(message = '') {
  const prog = soloProgress(), all = prog.cleared >= CAMPAIGN.length, next = Math.min(prog.cleared, CAMPAIGN.length - 1);
  const save = cleanSave(readJson(ENDLESS_SAVE, null));
  const campaign = all ? ['战役已通关', '选择关卡重玩'] : [prog.cleared ? '继续战役' : '开始战役', `${levelTag(next)} · ${PERSONAS[CAMPAIGN[next].persona].name}`];
  showScreen(`<div class="menu-home">
    <div class="menu-brand"><h1>Memory Mage</h1><p>记忆术士 · 符文记忆对战</p></div>
    <div class="menu-main">
      <button type="button" class="menu-big primary" id="goCampaign" data-autofocus data-persona="${all ? '' : CAMPAIGN[next].persona}"><b>${campaign[0]}</b><span>${esc(campaign[1])}</span></button>
      <button type="button" class="menu-big" id="goSolo"><b>单人模式</b><span>${save ? `无尽模式进行中 · 第 ${save.wave} 波` : '战役选关 · 无尽模式 · 自由对战'}</span></button>
      <button type="button" class="menu-big" id="goDuo"><b>双人模式</b><span>和朋友联机对战</span></button>
    </div>
    <div class="menu-foot"><button type="button" id="howTo" data-i18n="rules">规则</button><label class="c"><span data-i18n="language">语言</span> <select data-language-picker aria-label="Language / 语言"><option value="zh-CN">简体中文</option><option value="en">English</option></select></label></div>
    ${message ? `<p class="small menu-msg" role="status">${esc(message)}</p>` : ''}</div>`, 'menu');
  menuAt = 'home';
  $('goCampaign').addEventListener('click', () => (all ? soloScreen('campaign') : startCampaign(next, { screen: 'home' })));
  $('goSolo').addEventListener('click', () => soloScreen());
  $('goDuo').addEventListener('click', () => duoScreen());
  mountHowTo(); menuFocus();
}

function soloScreen(tab = readText(TAB_KEY) || 'campaign', message = '') {
  if (!SOLO_TABS.some(([id]) => id === tab)) tab = 'campaign';
  writeText(TAB_KEY, tab);
  const body = tab === 'endless' ? endlessLobby() : tab === 'free' ? freeLobby() : campaignLobby();
  showScreen(`<div class="menu-page">
    <div class="menu-head">${backButton()}<h2 class="title">单人模式</h2><span></span></div>
    <div class="menu-tabs" role="tablist" aria-label="单人模式">${SOLO_TABS.map(([id, name]) =>
      `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === tab}" ${id === tab ? 'data-autofocus' : 'tabindex="-1"'}>${name}${id === 'free' && !freeUnlocked() ? ' 🔒' : ''}</button>`).join('')}</div>
    <div class="menu-body" role="tabpanel">${message ? `<p class="small menu-msg" role="status">${esc(message)}</p>` : ''}${body}</div></div>`, 'menu');
  menuAt = 'solo';
  mountBack(); mountHowTo();
  const tabs = [...view.querySelectorAll('[role=tab]')];
  tabs.forEach((b, i) => {
    b.addEventListener('click', () => soloScreen(b.dataset.tab));
    b.addEventListener('keydown', (e) => {                      // arrow keys move between tabs
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); soloScreen(tabs[(i + d + tabs.length) % tabs.length].dataset.tab); }
    });
  });
  if (tab === 'endless') mountEndlessLobby();
  else if (tab === 'free') mountFreeLobby();
  else view.querySelectorAll('.lvl[data-level]').forEach((b) => b.addEventListener('click', () => startCampaign(+b.dataset.level)));
  menuFocus();
}

function duoScreen(message = '') {
  showScreen(`<div class="menu-page">
    <div class="menu-head">${backButton()}<h2 class="title">双人模式</h2><span></span></div>
    <p class="muted small menu-note">一个人创建房间，把房间码发给朋友；另一个人输入房间码加入。房主是红法师，客人是蓝法师。</p>
    <div class="duo-cards">
      <section class="duo-card"><h3>创建房间</h3><p class="muted small">你当房主（红法师），得到一个房间码。</p>
        <button type="button" class="primary" id="mkRoom" data-autofocus>创建房间</button></section>
      <section class="duo-card"><h3>加入房间</h3><p class="muted small">输入朋友给你的 5 位房间码（蓝法师）。</p>
        <div class="row"><input id="roomCode" maxlength="5" placeholder="房间码" autocomplete="off" spellcheck="false" aria-label="房间码"><button type="button" id="joinRoom">加入</button></div></section>
    </div>
    ${isLocalhost ? `<label class="c muted small menu-note">联机方式 <select id="netMode" style="width:auto"><option value="peer">在线（两台电脑）</option><option value="local">同一浏览器的两个标签页（测试用）</option></select></label>` : ''}
    <p class="small menu-msg" id="lobbyMsg" role="status">${esc(message)}</p></div>`, 'menu');
  menuAt = 'duo';
  mountBack();
  $('mkRoom').addEventListener('click', createRoom);
  $('joinRoom').addEventListener('click', joinByCode);
  $('roomCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCode(); });
  menuFocus();
}
// Esc on the single-player or two-player screen goes back to the home screen (the game menu handles its own Esc first).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !menu.hidden || (menuAt !== 'solo' && menuAt !== 'duo')) return;
  e.preventDefault(); lobby('', { screen: 'home' });
});
const lobbyMsg = (t) => { const m = $('lobbyMsg'); if (m) m.textContent = t; };
const lobbyBusy = (b) => ['mkRoom', 'joinRoom', 'roomCode', 'netMode', 'menuBack'].forEach((id) => { const x = $(id); if (x) x.disabled = b; });
const netMode = () => $('netMode')?.value || 'peer';

async function createRoom() {
  const mode = netMode(); lobbyBusy(true); lobbyMsg('正在创建房间…');
  try {
    G.room = await hostRoom(mode); G.role = 'host'; G.you = 0;
    showScreen(`<div class="lobby"><div class="eyebrow">房间已创建</div><div class="roomcode" id="codeShow">${G.room.code}</div>
      <p class="muted">把这个房间码发给朋友，等他加入……${mode === 'local' ? '（请在同一浏览器的另一个标签页打开本页，选「同一浏览器的两个标签页」后输入）' : ''}</p>
      <div class="row"><button type="button" id="copyCode">复制房间码</button><button type="button" id="cancelRoom">取消</button></div></div>`);
    $('copyCode').addEventListener('click', () => { navigator.clipboard?.writeText(G.room.code).catch(() => {}); ui.toast('已复制'); });
    $('cancelRoom').addEventListener('click', () => lobby('', { screen: 'duo' }));
    G.room.onLink((link) => { G.link = withHeartbeat(link, { extra: () => ({ hn: nowMs() }) }); attachGuest(); });
  } catch (err) { lobby(err.message, { screen: 'duo' }); }
}
async function joinByCode() {
  const code = normalizeCode($('roomCode').value), mode = netMode();
  if (code.length !== 5) { lobbyMsg('房间码是 5 位字母或数字'); return; }
  lobbyBusy(true); lobbyMsg('正在连接…');
  try {
    const link = await joinRoom(code, mode);
    G.link = withHeartbeat(link); G.role = 'guest'; G.you = 1; G.clock = makeClock(); G.client = newClient();
    G.link.onMessage((m, isPing) => { G.clock.observe(m.hn); if (isPing) G.peerVis = m.vis || 'visible'; else handle(m); });
    G.link.onClose((reason) => {
      if (G.client.phase === 'MATCH_END') return;
      G.client = { ...G.client, phase: 'MATCH_END', endReason: 'host-lost', endDetail: linkLostDetail(reason), challenge: null }; render();
    });
    showScreen('<div class="stack center"><h2 class="title">已连接，等待房主开始……</h2></div>', 'bar');
  } catch (err) { lobby(err.message, { screen: 'duo' }); }
}

// ---------- single player ----------
const SOLO_KEY = 'mmage.solo.v1';
const MENU_INFO = $('menuInfo').textContent;
/** { cleared: how many campaign levels are beaten, in order; best: { [level]: { hp, rounds } } } */
const soloProgress = () => { const p = readJson(SOLO_KEY, null); return { cleared: p?.cleared | 0, best: p?.best || {} }; };
const freeUnlocked = () => soloProgress().cleared >= CAMPAIGN.length;
/** Is there a next campaign level to offer on the result screen? */
const soloNext = (won) => G.solo?.mode === 'campaign' && won && G.solo.level + 1 < CAMPAIGN.length;

function campaignLobby() {
  const prog = soloProgress();
  const levels = CAMPAIGN.map((lv, i) => {
    const P = PERSONAS[lv.persona], open = i <= prog.cleared, done = i < prog.cleared, best = prog.best[i], next = i === prog.cleared;
    const state = done ? 'done' : next ? 'next' : 'locked';
    return `<button type="button" class="lvl ${state}${i === CAMPAIGN.length - 1 ? ' boss' : ''}" data-level="${i}" data-persona="${lv.persona}" ${open ? '' : 'disabled'} title="${esc(P.blurb)}">
      <small>${levelTag(i)}${done ? ' · ✓ 已通关' : next ? ' · 下一关' : ''}</small><b>${open ? '' : '🔒 '}${esc(P.name)}</b>
      <span>${open ? esc(P.blurb) : '打赢上一关解锁'}</span>${best ? `<em>最好：剩 ${best.hp} 血 · ${best.rounds} 回合</em>` : ''}</button>`;
  }).join('');
  return `<p class="muted small menu-note">第一次玩？从第 1 关开始，开打前会先讲怎么玩。<button type="button" id="howTo">完整规则</button></p>
    <div class="levels">${levels}</div>`;
}
function freeLobby() {
  if (!freeUnlocked()) {
    return `<div class="menu-locked"><b>🔒 自由对战还没开放</b><p class="muted">通关战役全部 ${CAMPAIGN.length} 关后，可以任选对手和难度。</p></div>`;
  }
  const cards = Object.entries(PERSONAS).map(([id, P]) => `<button type="button" class="pick" data-persona="${id}" aria-pressed="${id === freePick.persona}">
    <b>${esc(P.name)}</b><span>${esc(P.blurb)}</span></button>`).join('');
  const diffs = FREE_DIFFICULTY.map((d, i) => `<button type="button" data-diff="${i}" aria-pressed="${i === freePick.diff}">${d.name}</button>`).join('');
  return `<div class="picks" role="group" aria-label="对手">${cards}</div>
    <div class="free-go"><div class="seg" role="group" aria-label="难度">${diffs}</div><button type="button" class="primary" id="freeGo" data-autofocus>开始自由对战</button></div>`;
}
function mountFreeLobby() {
  view.querySelectorAll('.pick').forEach((b) => b.addEventListener('click', () => {
    freePick.persona = b.dataset.persona; view.querySelectorAll('.pick').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  view.querySelectorAll('[data-diff]').forEach((b) => b.addEventListener('click', () => {
    freePick.diff = +b.dataset.diff; view.querySelectorAll('[data-diff]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  $('freeGo')?.addEventListener('click', () => {
    const d = FREE_DIFFICULTY[freePick.diff];
    startSolo({ mode: 'free', level: d.level, persona: freePick.persona, skill: CAMPAIGN[d.level], hp: VITALS.startHp });
  });
}
/** Before each campaign level: who the opponent is and what this level teaches. Nothing runs until "开始". */
function startCampaign(level, back = { screen: 'solo', tab: 'campaign' }) {
  const lv = CAMPAIGN[level]; if (!lv) return;
  stopSession(); G.client = newClient(); G.panelKey = ''; render(); ui.show(false); ui.setClock('', null);
  const P = PERSONAS[lv.persona], tag = level === CAMPAIGN.length - 1 ? 'BOSS' : `第 ${level + 1} 关`;
  const lines = (lv.lesson?.lines || []).map((t) => `<li>${esc(t)}</li>`).join('');
  showScreen(`<div class="lesson"><div class="eyebrow">${tag} · 对手：${esc(P.name)}</div>
    <h2 class="title">${esc(lv.lesson?.title || P.name)}</h2><ul>${lines}</ul>
    <p class="muted small">${esc(P.name)}：${esc(P.blurb)}${lv.hp !== VITALS.startHp ? `生命 ${lv.hp}。` : ''}</p>
    <div class="row"><button type="button" class="primary" id="lessonGo">开始</button><button type="button" id="lessonBack">返回</button></div></div>`);
  $('lessonGo').addEventListener('click', () => startSolo({ mode: 'campaign', level, persona: lv.persona, skill: lv, hp: lv.hp }));
  $('lessonBack').addEventListener('click', () => lobby('', back));
  $('lessonGo').focus({ preventScroll: true });
}
/** First-time help: each hint shows once per browser, then never again. */
const HINT_KEY = 'mmage.hints.v1';
function hintOnce(id, text) {
  const seen = readJson(HINT_KEY, {});
  if (seen[id]) return;
  seen[id] = 1; writeJson(HINT_KEY, seen); ui.hint(text);
}
function startSolo(solo) {
  stopSession();
  G.role = 'host'; G.you = 0; G.solo = solo;
  const modeName = { campaign: '战役', free: '自由对战', endless: `无尽模式第 ${solo.run?.wave} 波` }[solo.mode];
  $('menuInfo').textContent = `单人${modeName} · 你是红法师，对手是${PERSONAS[solo.persona].name}（${PERSONAS[solo.persona].blurb}）计时不会因为打开菜单而暂停。${solo.mode === 'endless' ? '中途离开或投降，挑战就结束。' : ''}`;
  beginMatch();
}
/** Save the result once per match: a campaign win unlocks the next level and may set a new best. */
function recordSolo(won, c) {
  if (!G.solo || G.solo.recorded || G.solo.mode !== 'campaign') return;
  G.solo.recorded = true;
  if (!won) return;
  const prog = soloProgress(), i = G.solo.level, hp = c.combat?.players[G.you]?.hp ?? 0, prev = prog.best[i];
  if (!prev || hp > prev.hp || (hp === prev.hp && c.round < prev.rounds)) prog.best[i] = { hp, rounds: c.round };
  prog.cleared = Math.max(prog.cleared, i + 1);
  writeJson(SOLO_KEY, prog);
}

// ---------- endless mode ----------
const ENDLESS_REC = 'mmage.endless.v1', ENDLESS_SAVE = 'mmage.endless.run.v1';
const fmtScore = (n) => Number(n).toLocaleString('en-US');
const endlessLabel = () => `第 ${G.solo.run.wave} 波${isBossWave(G.solo.run.wave) ? ' · BOSS' : ''}`;
let endlessNote = '';
/** A run saved when a wave started was left mid-wave (refresh, closed tab, leave): it ends there, at its score so far. */
function settleAbandonedRun() {
  const save = cleanSave(readJson(ENDLESS_SAVE, null));
  if (!save?.inWave) return;
  const { records } = addRun(readJson(ENDLESS_REC, null), { score: save.score, wave: save.wave });
  writeJson(ENDLESS_REC, records); removeKey(ENDLESS_SAVE);
  endlessNote = `上次的挑战在第 ${save.wave} 波中途离开，已经结束：${fmtScore(save.score)} 分。`;
}
function endlessLobby() {
  settleAbandonedRun();
  const rec = cleanRecords(readJson(ENDLESS_REC, null)), save = cleanSave(readJson(ENDLESS_SAVE, null));
  const best = rec.best ? `最高分 <b>${fmtScore(rec.best.score)}</b>（打到第 ${rec.best.wave} 波）` : '还没有纪录';
  const recent = rec.recent.length ? `<details><summary class="muted small">最近 ${rec.recent.length} 次</summary><ol class="runs">${rec.recent.map((r) =>
    `<li>${fmtScore(r.score)} 分 · 第 ${r.wave} 波 <span class="muted">${esc(r.date)}</span></li>`).join('')}</ol></details>` : '';
  const resume = save ? `<button type="button" class="primary" id="endlessResume" data-autofocus>继续上次挑战（第 ${save.wave} 波 · 生命 ${save.hp} · ${fmtScore(save.score)} 分）</button>` : '';
  return `<p class="muted small menu-note">对手一个接一个，打到输为止。你的血量会带到下一波，两波之间回 ${ENDLESS.healBetween} 点；每 ${ENDLESS.bossEvery} 波是一次 Boss。认领、连击、伤害和过关都会得分。</p>
    ${endlessNote ? `<p class="small endless-note">${esc(endlessNote)}</p>` : ''}
    <p class="endless-best">${best}</p>
    <div class="row">${resume}<button type="button" ${save ? '' : 'class="primary" data-autofocus'} id="endlessNew">开始新挑战</button></div>${recent}`;
}
function mountEndlessLobby() {
  $('endlessResume')?.addEventListener('click', () => { const save = cleanSave(readJson(ENDLESS_SAVE, null)); if (save) waveScreen(save); });
  $('endlessNew')?.addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (cleanSave(readJson(ENDLESS_SAVE, null)) && !b.dataset.armed) {      // a run in progress: confirm before dropping it
      b.dataset.armed = '1'; b.textContent = '再点一次：放弃进行中的挑战';
      setTimeout(() => { delete b.dataset.armed; b.textContent = '开始新挑战'; }, 3000); return;
    }
    removeKey(ENDLESS_SAVE); endlessNote = ''; waveScreen(newRun());
  });
}
/** Between waves (and before the first): what the last wave scored, then who is next. */
function waveScreen(run, result = null) {
  stopSession(); G.client = newClient(); G.panelKey = ''; render(); ui.show(false); ui.setClock('', null);
  const P = PERSONAS[run.persona], boss = isBossWave(run.wave), foeHp = foeHpFor(run.wave);
  const part = (label, v) => (v ? `<li><span>${label}</span><b>+${fmtScore(v)}</b></li>` : '');
  const done = result ? `<div class="eyebrow">第 ${result.wave} 波过关${result.boss ? ' · BOSS ×' + ENDLESS.score.bossMultiplier : ''}</div>
    <h2 class="title win">+${fmtScore(result.gained)} 分</h2>
    <ul class="score-parts">${part('认领', result.parts.claims)}${part('连击', result.parts.combo)}${part('伤害', result.parts.damage)}${part(`过关（第 ${result.wave} 波）`, result.parts.clear)}${part('剩余生命', result.parts.health)}</ul>
    <p class="muted">${result.healed > 0 ? `回了 ${result.healed} 点生命。` : '生命已满，不用回血。'}</p>` : '';
  showScreen(`<div class="lesson">${done}
    <div class="eyebrow">${result ? '下一波' : '无尽模式'} · 总分 ${fmtScore(run.score)}</div>
    <h2 class="title">第 ${run.wave} 波${boss ? ' · BOSS' : ''}：${esc(P.name)}</h2>
    <p class="muted">${esc(P.blurb)}对手生命 ${foeHp}，你的生命 ${run.hp} / ${ENDLESS.playerHp}。</p>
    <div class="row"><button type="button" class="primary" id="waveGo">开始第 ${run.wave} 波</button><button type="button" id="waveBack">返回菜单（之后可以继续）</button></div></div>`);
  $('waveGo').addEventListener('click', () => startWave(run));
  $('waveBack').addEventListener('click', () => { writeJson(ENDLESS_SAVE, saveOf(run, false)); lobby('', { screen: 'solo', tab: 'endless' }); });
  $('waveGo').focus({ preventScroll: true });
}
function startWave(run) {
  writeJson(ENDLESS_SAVE, saveOf(run, true));      // marked "in a wave": leaving now ends the run
  startSolo({ mode: 'endless', run, persona: run.persona, skill: waveSkill(run.wave), hp: foeHpFor(run.wave), playerHp: run.hp });
}
/** A wave's match ended: on to the next wave, or the run is over. Runs once per match. */
function endlessEnd(c) {
  const solo = G.solo, run = solo.run;
  if (!solo.ended) {
    solo.ended = true;
    if (c.winner === G.you) {
      solo.result = clearWave(run, c.combat?.players[G.you]?.hp ?? 0);
      writeJson(ENDLESS_SAVE, saveOf(run, false));
    } else {
      const { records, newBest } = addRun(readJson(ENDLESS_REC, null), { score: run.score, wave: run.wave });
      writeJson(ENDLESS_REC, records); removeKey(ENDLESS_SAVE);
      solo.final = { newBest, best: records.best };
    }
  }
  if (solo.result) {
    showScreen(`<div class="go"><div class="go-text"><div class="eyebrow">第 ${solo.result.wave} 波过关</div><h2 class="title win">+${fmtScore(solo.result.gained)} 分 · 总分 ${fmtScore(run.score)}</h2></div>
      <div class="row go-actions"><button type="button" class="primary" id="waveNext">下一波</button></div></div>`, 'gameover');
    $('waveNext').addEventListener('click', () => waveScreen(run, solo.result));
    return;
  }
  const f = solo.final, how = c.endReason === 'surrender' ? '你投降了' : c.winner == null ? '平局' : '你被打败了';
  showScreen(`<div class="go"><div class="go-text"><div class="eyebrow">无尽模式结束 · ${how} · 第 ${run.wave} 波</div>
    <h2 class="title ${f.newBest ? 'win' : ''}">${fmtScore(run.score)} 分${f.newBest ? ' · 新纪录！' : ''}</h2>
    <p class="muted">${f.newBest ? '这是你的最高分。' : `最高分 ${fmtScore(f.best.score)}（第 ${f.best.wave} 波）。`}</p></div>
    <div class="row go-actions"><button type="button" class="primary" id="endlessAgain">再来一次</button><button type="button" id="toLobby">返回菜单</button></div></div>`, 'gameover');
  $('endlessAgain').addEventListener('click', () => { endlessNote = ''; waveScreen(newRun()); });
  $('toLobby').addEventListener('click', () => leave());
}

// ---------- host session ----------
function attachGuest() {
  const link = G.link;
  link.onMessage((m, isPing) => {
    if (isPing) { G.peerVis = m.vis || 'visible'; return; }
    if (!G.match) return;
    // The Guest only ever sends intentions. Everything is validated here; nothing it says about results is trusted.
    if (m.t === 'CLAIM_ATTEMPT' && typeof m.claimId === 'string' && typeof m.coordinate === 'string' && typeof m.answer === 'string' && m.claimId.length < 40) {
      G.match.claim({ who: 1, roundId: m.roundId, claimId: m.claimId, coordinate: m.coordinate.slice(0, 3), answer: m.answer.slice(0, 40) }, nowMs());
    } else if (m.t === 'READY') G.match.ready(1, m.roundId, nowMs());
    else if (m.t === 'CONSTELLATION_DONE') G.match.constellationDone({ who: 1, roundId: m.roundId, challengeId: String(m.challengeId) }, nowMs());
    else if (m.t === 'REQUEST_SNAPSHOT') G.match.resync(1);
    else if (m.t === 'SURRENDER') G.match.surrender(1);
  });
  link.onClose((reason) => { if (G.match) G.match.disconnect(1, linkLostDetail(reason)); });
  setTimeout(() => { if (!link.closed) beginMatch(); }, 300);     // give the Guest a moment to attach its handlers
}
/** Start a fresh match (first game, or a rematch). Both clients are reset first so sequence numbers start over. */
function beginMatch() {
  G.link?.send({ type: 'RESET', hn: nowMs() }); resetLocal();   // Host → Guest messages use `type`; Guest → Host intents use `t`
  // Single player: the computer opponent takes the Guest's seat and gets exactly the Guest's messages.
  G.bot = null;
  const match = createMatch({
    vitals: G.solo ? [{ hp: G.solo.playerHp ?? VITALS.startHp }, { hp: G.solo.hp, maxHp: G.solo.hp }] : undefined,
    emit: (msg, to) => {
      if (to === 'all' || to === 0) handle(msg);
      if (to !== 'all' && to !== 1) return;
      if (G.bot) G.bot.receive(msg);
      else if (G.link && !G.link.closed) G.link.send({ ...msg, hn: nowMs() });
    } });
  if (G.solo) {
    G.solo.recorded = false;
    G.bot = createBot({ who: 1, persona: G.solo.persona, skill: G.solo.skill, actions: {
      claim: (m, now) => match.claim({ who: 1, ...m }, now),
      ready: (roundId, now) => match.ready(1, roundId, now),
      constellationDone: (m, now) => match.constellationDone({ who: 1, ...m }, now),
    } });
  }
  G.match = match;
  ui.setScore(G.solo?.mode === 'endless' ? endlessLabel() : null, G.solo?.run?.score ?? 0);
  G.match.join(0, nowMs()); G.match.join(1, nowMs());
  // One steady clock drives the Host and the bot (keeps time even if this tab is in the background). The bot acts
  // here, after the Host's own work, never inside emit.
  G.stopTick?.(); G.stopTick = steadyInterval(100, () => { if (G.match !== match) return; const t = nowMs(); match.tick(t); G.bot?.tick(t); });
}
function resetLocal() {
  G.client = newClient(); G.fxBusy = 0; G.shown = null; G.readyFor = 0; G.pending.clear(); G.panelKey = '';
  if (stage) stage.reset();
  render();
}

function stopSession() {
  G.stopTick?.(); G.stopTick = null;
  try { G.link?.close(); } catch { /* already closed */ }
  try { G.room?.close(); } catch { /* already closed */ }
  Object.assign(G, { role: null, you: 0, match: null, link: null, room: null, clock: null, readyFor: 0, solo: null, bot: null });
  $('menuInfo').textContent = MENU_INFO; ui.setScore(null);
}
/** Leave the match: reload the page (a clean slate) and come back to the menu it was started from. */
function leave(to = originOf()) {
  try { sessionStorage.setItem(BACK_KEY, JSON.stringify(to)); } catch { /* storage blocked: home screen it is */ }
  stopSession(); location.reload();
}
window.addEventListener('beforeunload', () => { try { G.link?.close(); } catch { /* leaving anyway */ } });
setInterval(tickClock, 100);

$('leave').addEventListener('click', () => leave());
$('surrender').addEventListener('click', () => {           // two clicks, like restart, so it is never an accident
  const b = $('surrender');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = '确定投降？再点一次'; setTimeout(() => { delete b.dataset.armed; b.textContent = '投降'; }, 3000); return; }
  delete b.dataset.armed; b.textContent = '投降'; setMenu(false);
  if (G.role === 'host') G.match?.surrender(0); else G.link?.send({ t: 'SURRENDER' });
});
$('restart').addEventListener('click', () => {
  const b = $('restart');
  if (G.role !== 'host' || !G.match) { ui.toast('只有房主可以重新开始'); setMenu(false); return; }
  if (G.solo?.mode === 'endless') { ui.toast('无尽模式不能重新开始这一波'); setMenu(false); return; }
  if (b.dataset.armed) { delete b.dataset.armed; b.textContent = '重新开始'; setMenu(false); beginMatch(); return; }
  b.dataset.armed = '1'; b.textContent = '确定？再点一次'; setTimeout(() => { delete b.dataset.armed; b.textContent = '重新开始'; }, 3000);
});
$('animBtn').addEventListener('click', () => {
  const on = $('animBtn').getAttribute('aria-pressed') !== 'true';
  $('animBtn').setAttribute('aria-pressed', String(on)); ui.setStill(!on); if (stage) stage.setAnim(on);
});

lobby();
/** Test stand-in for the WebGL stage (localhost ?fakestage): each combat event takes 600ms, then lands. */
function fakeStage() {
  let chain = Promise.resolve();
  return { queueRune(e, onImpact) { chain = chain.then(() => new Promise((r) => setTimeout(() => { onImpact(e); r(); }, 600))); return chain; },
    setShields() {}, setAnim() {}, setCalm() {}, reset() { chain = Promise.resolve(); } };
}
if (isLocalhost && params.has('fakestage')) stage = fakeStage();
else createBattleStage({ stage: $('stage'), canvas: $('gl'), overlay: $('fx') })
  .then((s) => { stage = s; stage.setAnim($('animBtn').getAttribute('aria-pressed') === 'true'); stage.setCalm(boardInPlay()); stage.setSound?.((n) => sfx.play(n)); syncHud(); })
  .catch((e) => { $('stage').insertAdjacentHTML('beforeend', `<p class="fail" style="position:absolute;inset:auto 0 0 0;background:#000a">场景没有加载出来（${esc(e.message)}），游戏仍然可以玩。</p>`); });

// Test hook, only on localhost: lets automated checks read state and the answers the Host already holds.
if (isLocalhost && params.has('debug')) window.__rune = { G, sfx, answers: () => (G.match ? G.match.state.board.runes.map((r) => ({ ...r })) : []) };

