// Rune battle page: lobby, networking, and feeding authoritative state to the UI and the stage.
// Rules live in js/rune/*, drawing in stage.js and js/rune/ui.js. The Host runs the match; the Guest only sends intents.
import { createMatch } from '../rune/match.js';
import { newClient, reduce } from '../rune/client.js';
import { hostRoom, joinRoom, normalizeCode, withHeartbeat, makeClock } from '../rune/net.js';
import { mountRuneUi } from '../rune/ui.js';
import { createBattleStage } from './stage.js';
import { mountScenePicker } from '../shared/scenes.js';
import { mountFullscreen } from '../shared/fullscreen.js';
import { mountHud } from '../scene/hud.js';
import { VITALS, TIMING } from '../rune/config.js';
import { $, esc } from '../shared/util.js';

mountScenePicker($('scenePick'));
mountFullscreen($('fsbox'), $('fsBtn'), { key: false });   // F is a letter players type here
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
for (const surface of [gameUi, menu, document.querySelector('.stage-tools')]) {
  for (const event of ['pointerdown', 'pointermove']) surface.addEventListener(event, (e) => e.stopPropagation());
}
/** mode: 'interaction' (full panel), 'bar' (small clickable bar at the bottom, board stays visible), 'idle' (nothing). */
function showScreen(html, mode = 'interaction') {
  gameUi.classList.toggle('battle', mode === 'bar' || mode === 'gameover');
  gameUi.classList.toggle('compact', mode === 'bar' || mode === 'gameover');   // not 'bar': site.css already uses that name
  gameUi.classList.toggle('gameover', mode === 'gameover');
  gameUi.classList.toggle('idle', mode === 'idle');
  view.innerHTML = html;
  view.scrollTop = 0;
}

const params = new URLSearchParams(location.search);
const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
if (isLocalhost && params.has('fast')) Object.assign(TIMING, { memorizeSeconds: 3, roundEndSeconds: 2 });   // test helper

// ---------- state ----------
// G.you is 0 for the Host (red mage) and 1 for the Guest (blue mage).
const G = { role: null, you: 0, client: newClient(), match: null, link: null, room: null, clock: null,
  readyFor: 0, fxBusy: 0, claimSeq: 0, pending: new Map(), panelKey: '', lastSnapAsk: 0, tickTimer: 0 };
let stage = null;
const hud = mountHud($('hud'), { deck: false });
const nowMs = () => Date.now();
/** A deadline as local wall-clock time (the Guest converts from the Host's clock). */
const localTime = (t) => (G.clock ? G.clock.toLocal(t) : t);

const ui = mountRuneUi($('runeLayer'), {
  canAct: () => G.client.phase === 'RECALLING' && !G.client.challenge && menu.hidden,
  isMenuOpen: () => !menu.hidden,
  onType: submitClaim,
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
  hud.setName(0, you === 0 ? 'YOU · RED' : 'OPPONENT · RED'); hud.setName(1, you === 1 ? 'YOU · BLUE' : 'OPPONENT · BLUE');
}
function syncHud() {
  if (G.fxBusy > 0) return;                       // while an attack animation is playing, HP changes at the moment of impact
  const c = G.client.combat;
  [0, 1].forEach((i) => hud.setHp(i, c ? c.players[i].hp : VITALS.startHp, VITALS.maxHp));
  hud.setRound(G.client.round ? 'ROUND ' + G.client.round : 'ROUND 1');
  names();
  if (stage && c) stage.setShields(c.players.map((p) => p.shield));
}
const onImpact = (e) => { if (e.hp) e.hp.forEach((v, i) => hud.setHp(i, v, VITALS.maxHp)); };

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
  if (msg.type === 'CLAIM_ACCEPTED' && msg.who === G.you) {
    const coord = G.pending.get(msg.claimId); G.pending.delete(msg.claimId);
    if (coord) ui.claimResult(coord, true); ui.toast('认领成功', 'good');
  }
  for (const e of events) {
    if (!stage) { onImpact(e); continue; }
    G.fxBusy++; stage.queueRune(e, onImpact).then(() => { G.fxBusy--; syncHud(); });
  }
  if (client.needsSnapshot && G.role === 'guest' && nowMs() - G.lastSnapAsk > 1000) { G.lastSnapAsk = nowMs(); G.link.send({ t: 'REQUEST_SNAPSHOT' }); }
  if (before.roundId !== client.roundId) ui.clearInput();
  if (before.phase !== client.phase && client.phase === 'MEMORIZING') ui.toast('记住所有符文！');
  if (before.phase !== client.phase && client.phase === 'RECALLING') ui.toast('开始回忆：鼠标悬停符文直接打字，打对自动认领');
  render();
  if (client.phase === 'READY' && G.readyFor !== client.roundId) {
    const roundId = G.readyFor = client.roundId;               // tell the Host we have the board and are ready
    setTimeout(() => {
      if (G.client.roundId !== roundId || G.client.phase !== 'READY') return;
      if (G.role === 'host') G.match.ready(0, roundId, nowMs()); else G.link.send({ t: 'READY', roundId });
    }, 450);
  }
}

function render() {
  const c = G.client;
  ui.render(c); ui.show(!['WAITING', 'READY', 'COUNTDOWN'].includes(c.phase) && !!c.board);   // nothing to peek at before memorizing
  $('surrender').disabled = !G.role || ['WAITING', 'MATCH_END'].includes(c.phase);
  if (c.phase !== 'COUNTDOWN') ui.setCountdown(null);                 // don't wait for the next clock tick
  if (c.combat) ui.setBadges(c.combat, G.you);
  ui.showConstellation(c.challenge && c.phase === 'RECALLING' ? c.challenge : null);
  syncHud(); renderPanel();
}

function renderPanel() {
  const c = G.client, key = `${c.phase}:${c.roundId}:${c.endReason}:${c.winner}`;
  if (key === G.panelKey) return;
  G.panelKey = key;
  if (c.phase === 'COUNTDOWN') showScreen('', 'idle');
  else if (c.phase === 'READY') showScreen(`<div class="stack center"><div class="eyebrow">第 ${c.round} 回合</div><h2 class="title">新的符文板就绪，等待双方准备…</h2></div>`, 'bar');
  else if (c.phase === 'MEMORIZING' || c.phase === 'RECALLING') showScreen('', 'idle');
  else if (c.phase === 'ROUND_END') {
    const s = c.summary || { claimed: [0, 0], unclaimed: 0, reason: '' }, me = G.you;
    showScreen(`<div class="stack center"><div class="eyebrow">第 ${c.round} 回合结束 · ${s.reason === 'cleared' ? '符文全部被认领' : '时间到'}</div>
      <h2 class="title">你认领了 ${s.claimed[me]} 个 · 对手 ${s.claimed[1 - me]} 个 · 没人认领 ${s.unclaimed} 个</h2>
      <p class="muted">所有符文的答案已显示在板上。生命 ${s.hp[me]} vs ${s.hp[1 - me]} · 护盾 ${s.shield[me]} vs ${s.shield[1 - me]}。马上进入下一回合……</p></div>`, 'bar');
  } else if (c.phase === 'MATCH_END') {
    const why = { disconnect: '对手断线了，比赛结束。', 'host-lost': '房主断线了，比赛结束。', 'ready-timeout': '有一方迟迟没有准备好，比赛结束。' }[c.endReason];
    const won = c.winner === G.you;
    const title = why ? '比赛结束' : c.endReason === 'surrender' ? (c.endBy === G.you ? '你投降了' : '对手投降了，你赢了！') : won ? '你赢了！' : c.winner == null ? '平局' : '你输了';
    const p = c.combat?.players, me = G.you;
    const stats = p ? `<p class="muted">共 ${c.round} 回合 · 生命 你 ${p[me].hp} / 对手 ${p[1 - me].hp} · 护盾 你 ${p[me].shield} / 对手 ${p[1 - me].shield} · 板上已显示所有答案</p>` : '';
    showScreen(`<div class="go"><div class="go-text"><div class="eyebrow">GAME OVER</div><h2 class="title ${why ? '' : won ? 'win' : 'lose'}">${title}</h2>${why ? `<p class="muted">${why}</p>` : stats}</div>
      <div class="row go-actions">${G.role === 'host' && !why ? '<button type="button" class="primary" id="rematch">再来一局</button>' : ''}${G.role === 'guest' && !why ? '<span class="muted">等待房主开始下一局…</span>' : ''}
      <button type="button" id="toLobby">返回大厅</button></div></div>`, 'gameover');
    $('rematch')?.addEventListener('click', beginMatch); $('toLobby').addEventListener('click', leave);
  }
}

/** Countdown shown inside the game. The Host's deadlines are converted to local time on the Guest. */
function tickClock() {
  const c = G.client, left = (c.deadline ? Math.max(0, Math.ceil((localTime(c.deadline) - nowMs()) / 1000)) : null);
  ui.setCountdown(c.phase === 'COUNTDOWN' ? Math.max(1, left) : null);
  if (c.phase === 'MEMORIZING') ui.setClock('记忆', left, left <= 3);
  else if (c.phase === 'RECALLING') ui.setClock(c.challenge ? '被封印' : '回忆', left, left <= 5);
  else if (c.phase === 'ROUND_END') ui.setClock('下一回合', left, false);
  else ui.setClock('', null);
}

// ---------- lobby ----------
function lobby(message = '') {
  stopSession();
  G.client = newClient(); G.panelKey = ''; render(); ui.show(false); ui.setClock('', null);
  showScreen(`<div class="lobby"><div class="eyebrow">Memory Mage · 符文记忆对战</div><h2 class="title">创建或加入房间</h2>
    <p class="muted small" style="max-width:60ch">一个人创建房间，把房间码发给朋友；另一个人输入房间码加入。房主是红法师，客人是蓝法师。</p>
    <label class="c muted small">联机方式 <select id="netMode" style="width:auto"><option value="peer">在线（两台电脑，需要网络）</option><option value="local">同一浏览器的两个标签页（测试用）</option></select></label>
    <div class="row"><button type="button" class="primary" id="mkRoom">创建房间</button><span class="muted">或</span>
      <input id="roomCode" maxlength="5" placeholder="房间码" autocomplete="off" spellcheck="false" aria-label="房间码"><button type="button" id="joinRoom">加入房间</button></div>
    <p class="muted small" id="lobbyMsg" role="status">${esc(message)}</p></div>`);
  $('mkRoom').addEventListener('click', createRoom);
  $('joinRoom').addEventListener('click', joinByCode);
  $('roomCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCode(); });
}
const lobbyMsg = (t) => { const m = $('lobbyMsg'); if (m) m.textContent = t; };
const lobbyBusy = (b) => ['mkRoom', 'joinRoom', 'roomCode', 'netMode'].forEach((id) => { const x = $(id); if (x) x.disabled = b; });

async function createRoom() {
  const mode = $('netMode').value; lobbyBusy(true); lobbyMsg('正在创建房间…');
  try {
    G.room = await hostRoom(mode); G.role = 'host'; G.you = 0;
    showScreen(`<div class="lobby"><div class="eyebrow">房间已创建</div><div class="roomcode" id="codeShow">${G.room.code}</div>
      <p class="muted">把这个房间码发给朋友，等他加入……${mode === 'local' ? '（请在同一浏览器的另一个标签页打开本页，选「同一浏览器的两个标签页」后输入）' : ''}</p>
      <div class="row"><button type="button" id="copyCode">复制房间码</button><button type="button" id="cancelRoom">取消</button></div></div>`);
    $('copyCode').addEventListener('click', () => { navigator.clipboard?.writeText(G.room.code).catch(() => {}); ui.toast('已复制'); });
    $('cancelRoom').addEventListener('click', () => lobby());
    G.room.onLink((link) => { G.link = withHeartbeat(link, { extra: () => ({ hn: nowMs() }) }); attachGuest(); });
  } catch (err) { lobby(err.message); }
}
async function joinByCode() {
  const code = normalizeCode($('roomCode').value), mode = $('netMode').value;
  if (code.length !== 5) { lobbyMsg('房间码是 5 位字母或数字'); return; }
  lobbyBusy(true); lobbyMsg('正在连接…');
  try {
    const link = await joinRoom(code, mode);
    G.link = withHeartbeat(link); G.role = 'guest'; G.you = 1; G.clock = makeClock(); G.client = newClient();
    G.link.onMessage((m, isPing) => { G.clock.observe(m.hn); if (!isPing) handle(m); });
    G.link.onClose(() => {
      if (G.client.phase === 'MATCH_END') return;
      G.client = { ...G.client, phase: 'MATCH_END', endReason: 'host-lost', challenge: null }; render();
    });
    showScreen('<div class="stack center"><h2 class="title">已连接，等待房主开始……</h2></div>', 'bar');
  } catch (err) { lobby(err.message); }
}

// ---------- host session ----------
function attachGuest() {
  const link = G.link;
  link.onMessage((m, isPing) => {
    if (isPing || !G.match) return;
    // The Guest only ever sends intentions. Everything is validated here; nothing it says about results is trusted.
    if (m.t === 'CLAIM_ATTEMPT' && typeof m.claimId === 'string' && typeof m.coordinate === 'string' && typeof m.answer === 'string' && m.claimId.length < 40) {
      G.match.claim({ who: 1, roundId: m.roundId, claimId: m.claimId, coordinate: m.coordinate.slice(0, 3), answer: m.answer.slice(0, 40) }, nowMs());
    } else if (m.t === 'READY') G.match.ready(1, m.roundId, nowMs());
    else if (m.t === 'CONSTELLATION_DONE') G.match.constellationDone({ who: 1, roundId: m.roundId, challengeId: String(m.challengeId) }, nowMs());
    else if (m.t === 'REQUEST_SNAPSHOT') G.match.resync(1);
    else if (m.t === 'SURRENDER') G.match.surrender(1);
  });
  link.onClose(() => { if (G.match) G.match.disconnect(1); });
  setTimeout(() => { if (!link.closed) beginMatch(); }, 300);     // give the Guest a moment to attach its handlers
}
/** Start a fresh match (first game, or a rematch). Both clients are reset first so sequence numbers start over. */
function beginMatch() {
  G.link.send({ type: 'RESET', hn: nowMs() }); resetLocal();   // Host → Guest messages use `type`; Guest → Host intents use `t`
  G.match = createMatch({ emit: (msg, to) => {
    if (to === 'all' || to === 0) handle(msg);
    if ((to === 'all' || to === 1) && G.link && !G.link.closed) G.link.send({ ...msg, hn: nowMs() });
  } });
  G.match.join(0, nowMs()); G.match.join(1, nowMs());
  clearInterval(G.tickTimer); G.tickTimer = setInterval(() => G.match && G.match.tick(nowMs()), 100);
}
function resetLocal() {
  G.client = newClient(); G.fxBusy = 0; G.readyFor = 0; G.pending.clear(); G.panelKey = '';
  if (stage) stage.reset();
  render();
}

function stopSession() {
  clearInterval(G.tickTimer); G.tickTimer = 0;
  try { G.link?.close(); } catch { /* already closed */ }
  try { G.room?.close(); } catch { /* already closed */ }
  Object.assign(G, { role: null, you: 0, match: null, link: null, room: null, clock: null, readyFor: 0 });
}
function leave() { stopSession(); location.reload(); }
window.addEventListener('beforeunload', () => { try { G.link?.close(); } catch { /* leaving anyway */ } });
setInterval(tickClock, 100);

$('leave').addEventListener('click', leave);
$('surrender').addEventListener('click', () => {           // two clicks, like restart, so it is never an accident
  const b = $('surrender');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = '确定投降？再点一次'; setTimeout(() => { delete b.dataset.armed; b.textContent = '投降'; }, 3000); return; }
  delete b.dataset.armed; b.textContent = '投降'; setMenu(false);
  if (G.role === 'host') G.match?.surrender(0); else G.link?.send({ t: 'SURRENDER' });
});
$('restart').addEventListener('click', () => {
  const b = $('restart');
  if (G.role !== 'host' || !G.match) { ui.toast('只有房主可以重新开始'); setMenu(false); return; }
  if (b.dataset.armed) { delete b.dataset.armed; b.textContent = '重新开始'; setMenu(false); beginMatch(); return; }
  b.dataset.armed = '1'; b.textContent = '确定？再点一次'; setTimeout(() => { delete b.dataset.armed; b.textContent = '重新开始'; }, 3000);
});
$('animBtn').addEventListener('click', () => {
  const on = $('animBtn').getAttribute('aria-pressed') !== 'true';
  $('animBtn').setAttribute('aria-pressed', String(on)); ui.setStill(!on); if (stage) stage.setAnim(on);
});

lobby();
createBattleStage({ stage: $('stage'), canvas: $('gl'), overlay: $('fx') })
  .then((s) => { stage = s; stage.setAnim($('animBtn').getAttribute('aria-pressed') === 'true'); syncHud(); })
  .catch((e) => { $('stage').insertAdjacentHTML('beforeend', `<p class="fail" style="position:absolute;inset:auto 0 0 0;background:#000a">场景没有加载出来（${esc(e.message)}），游戏仍然可以玩。</p>`); });

// Test hook, only on localhost: lets automated checks read state and the answers the Host already holds.
if (isLocalhost && params.has('debug')) window.__rune = { G, answers: () => (G.match ? G.match.state.board.runes.map((r) => ({ ...r })) : []) };
