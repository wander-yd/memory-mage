// Battle page: turn flow and panels. Rules live in rules.js, drawing in stage.js.
import { BUDGET, RECALL_SECONDS, SPELLS, makeTasks, validAllocation, scoreTask, resolveRound, isOver, winner, ROUNDS, MAX_HP } from './rules.js';
import { createBattleStage } from './stage.js';
import { mountScenePicker } from '../shared/scenes.js';
import { mountFullscreen } from '../shared/fullscreen.js';
import { mountHud } from '../scene/hud.js';
import { $, esc } from '../shared/util.js';

mountScenePicker($('scenePick'));
mountFullscreen($('fsbox'), $('fsBtn'));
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
function showScreen(html, mode = 'interaction') {
  gameUi.classList.toggle('battle', mode === 'battle');
  view.innerHTML = html;
  view.scrollTop = 0;
}

const params = new URLSearchParams(location.search);
const SPEED = Math.max(1, Math.min(50, Number(params.get('speed')) || 1));   // for testing: shortens every timer
const NAMES = ['玩家 A', '玩家 B'], SIDE = ['红法师 · 近处', '蓝法师 · 远处'];

// game counts restarts, so work that was waiting (the battle animation) can tell it belongs to an old game.
const G = { game: 0, round: 1, player: 0, hp: [MAX_HP, MAX_HP], scores: [null, null], log: [], timer: 0 };
let stage = null;
const hud = mountHud($('hud'), { deck: false });

function syncHud() {
  G.hp.forEach((v, i) => hud.setHp(i, v)); hud.setName(0, 'Player A'); hud.setName(1, 'Player B');
  hud.setRound('ROUND ' + G.round);
}
function stopTimer() { clearInterval(G.timer); G.timer = 0; }
/** Countdown that survives tab throttling: works from a deadline, not from tick counts. */
function countdown(seconds, onTick, onDone) {
  stopTimer();
  const end = Date.now() + seconds * 1000 / SPEED;
  const step = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) * SPEED / 1000));
    onTick(left);
    if (Date.now() >= end) { stopTimer(); onDone(); }
  };
  G.timer = setInterval(step, 100); step();
}
const setClock = (left) => { const c = $('clock'); if (c) { c.textContent = left + 's'; c.classList.toggle('low', left <= 5); } };

// ---------- screens ----------
function handoff() {
  stopTimer(); syncHud();
  showScreen(`<div class="stack center">
    <div class="eyebrow">第 ${G.round} / ${ROUNDS} 回合 · 交换设备</div>
    <h2 class="title">请把设备交给${NAMES[G.player]}（${SIDE[G.player]}）</h2>
    <p class="muted">另一位玩家请不要看屏幕。双方的选择和成绩会在回合结束时一起揭晓。</p>
    <button type="button" class="primary" id="ready">我是${NAMES[G.player]}，开始</button></div>`);
  $('ready').addEventListener('click', allocate);
  if (menu.hidden) $('ready').focus({ preventScroll: true });
}

function allocate() {
  const alloc = [10, 10, 10];
  const presets = [[10, 10, 10], [20, 0, 10], [15, 15, 0], [30, 0, 0], [12, 12, 6]];
  showScreen(`<div class="stack">
    <div class="spread"><div><div class="eyebrow">第 ${G.round} 回合 · ${NAMES[G.player]}</div><h2 class="title">分配 30 秒学习时间</h2></div>
      <div class="muted">还剩 <b class="num" id="left">0</b> 秒</div></div>
    <div class="alloc">${SPELLS.map((s, i) => `<div class="spell" id="sp${i}"><header><img src="${s.icon}" alt=""><div><b>${s.name}</b><div class="muted small">${s.desc}</div></div></header>
      <div class="sec num" id="sec${i}">10 秒</div>
      <input type="range" id="r${i}" min="0" max="30" value="10" aria-label="${s.name} 学习秒数">
      <div class="steps"><button type="button" data-i="${i}" data-d="-5">−5</button><button type="button" data-i="${i}" data-d="-1">−1</button><button type="button" data-i="${i}" data-d="1">+1</button><button type="button" data-i="${i}" data-d="5">+5</button></div></div>`).join('')}</div>
    <div class="spread"><div class="presets"><span class="muted small">快速分配：</span>${presets.map((p) => `<button type="button" data-p="${p}">${p.join(' / ')}</button>`).join('')}</div>
      <button type="button" class="primary" id="go" disabled>开始学习</button></div></div>`);
  const set = (i, v) => {
    const others = alloc.reduce((s, x, j) => s + (j === i ? 0 : x), 0);
    alloc[i] = Math.max(0, Math.min(BUDGET - others, Math.round(v))); render();
  };
  const render = () => {
    alloc.forEach((v, i) => { $('r' + i).value = v; $('sec' + i).textContent = v ? v + ' 秒' : '不使用'; $('sp' + i).classList.toggle('off', !v); });
    $('left').textContent = BUDGET - alloc[0] - alloc[1] - alloc[2];
    $('go').disabled = !validAllocation(alloc);
  };
  SPELLS.forEach((_, i) => $('r' + i).addEventListener('input', (e) => set(i, +e.target.value)));
  view.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => set(+b.dataset.i, alloc[+b.dataset.i] + +b.dataset.d)));
  view.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => { b.dataset.p.split(',').forEach((v, i) => { alloc[i] = +v; }); render(); }));
  $('go').addEventListener('click', () => { if (validAllocation(alloc)) study(makeTasks([...alloc]), 0, [...alloc]); });
  render();
}

function studyContent(t) {
  if (t.id === 'fire') return `<div class="tiles">${t.items.map((w, i) => `<div class="tile"><small>单词 ${i + 1}</small>${esc(w)}</div>`).join('')}</div>`;
  if (t.id === 'lightning') return `<div class="tiles">${t.items.map((d) => `<div class="tile digit">${d}</div>`).join('')}</div>`;
  const cells = [...t.items.slice(0, 4), null, ...t.items.slice(4)];
  return `<div class="grid3">${cells.map((s) => s ? `<div>${s}</div>` : '<div class="mid">空</div>').join('')}</div><p class="muted small center">记住每个符号的位置，中间格是空的。</p>`;
}
function study(tasks, i, alloc) {
  G.tasks = tasks;
  if (i >= tasks.length) { recall(tasks, 0, alloc, {}); return; }
  const t = tasks[i];
  showScreen(`<div class="stack">
    <div class="spread"><div><div class="eyebrow">学习 ${i + 1} / ${tasks.length} · ${NAMES[G.player]}</div><h2 class="title">${t.name}：记住下面的内容</h2></div><div class="clock" id="clock"></div></div>
    ${studyContent(t)}
    <div class="spread"><span class="notice">不要截图或写下来。另一位玩家请不要看。</span><button type="button" id="skip">我记住了，下一项</button></div></div>`);
  const next = () => { stopTimer(); study(tasks, i + 1, alloc); };
  $('skip').addEventListener('click', next);
  countdown(t.time, setClock, next);
}

function recall(tasks, i, alloc, scores) {
  if (i >= tasks.length) { turnDone(tasks, alloc, scores); return; }
  const t = tasks[i];
  let input = '';
  if (t.id === 'fire') input = `<div class="answers">${t.items.map((_, k) => `<input type="text" id="a${k}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="单词 ${k + 1}" aria-label="单词 ${k + 1}">`).join('')}</div>`;
  if (t.id === 'lightning') input = `<input type="text" id="digits" class="digits" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="______" aria-label="6 位数字">`;
  if (t.id === 'shield') input = `<p class="muted small center">先点一个符号，再点格子放进去。点已放的格子可以清空。中间格留空。</p>
    <div class="symbols">${t.choices.map((s) => `<button type="button" data-s="${s}" aria-pressed="false">${s}</button>`).join('')}</div>
    <div class="grid3">${Array.from({ length: 9 }, (_, k) => k === 4 ? '<div class="mid">空</div>' : `<button type="button" data-c="${k}" aria-label="第 ${k + 1} 格"></button>`).join('')}</div>`;
  showScreen(`<div class="stack">
    <div class="spread"><div><div class="eyebrow">回忆 ${i + 1} / ${tasks.length} · ${NAMES[G.player]}</div><h2 class="title">${t.name}：按顺序写出来</h2></div><div class="clock" id="clock"></div></div>
    ${input}
    <div class="spread"><span class="muted small">最多 ${RECALL_SECONDS} 秒，时间到会自动提交。</span><button type="button" class="primary" id="submit">提交</button></div></div>`);

  const board = Array(9).fill('');
  let chosen = null;
  if (t.id === 'shield') {
    view.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => {
      chosen = b.dataset.s; view.querySelectorAll('[data-s]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }));
    view.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => {
      const k = +b.dataset.c;
      if (board[k] && (!chosen || board[k] === chosen)) { board[k] = ''; b.textContent = ''; return; }
      if (!chosen) return;
      const prev = board.indexOf(chosen);                    // each symbol can sit in one cell only
      if (prev >= 0) { board[prev] = ''; view.querySelector(`[data-c="${prev}"]`).textContent = ''; }
      board[k] = chosen; b.textContent = chosen;
    }));
  }
  const first = view.querySelector('input'); if (first && menu.hidden) first.focus({ preventScroll: true });
  if (t.id === 'fire') view.querySelectorAll('.answers input').forEach((inp, k, all) => inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (all[k + 1]) all[k + 1].focus(); else submit(); }
  }));
  if (t.id === 'lightning') $('digits').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  let done = false;
  function submit() {
    if (done) return; done = true; stopTimer();
    let answer = [];
    if (t.id === 'fire') answer = t.items.map((_, k) => $('a' + k).value);
    if (t.id === 'lightning') answer = $('digits').value.replace(/\D/g, '').slice(0, 6).split('');
    if (t.id === 'shield') answer = [0, 1, 2, 3, 5, 6, 7, 8].map((k) => board[k]);
    scores[t.id] = { score: scoreTask(t, answer), max: t.items.length, correct: t.items };
    recall(tasks, i + 1, alloc, scores);
  }
  $('submit').addEventListener('click', submit);
  countdown(RECALL_SECONDS, setClock, submit);
}

function turnDone(tasks, alloc, scores) {
  const flat = { fire: 0, shield: 0, lightning: 0 };
  Object.entries(scores).forEach(([k, v]) => { flat[k] = v.score; });
  G.scores[G.player] = { flat, detail: scores, alloc };
  const rows = SPELLS.filter((s) => scores[s.id]).map((s) => {
    const r = scores[s.id];
    return `<div class="result"><div><b>${s.name}</b>：<span class="num">${r.score} / ${r.max}</span></div><details><summary class="muted small">看正确答案</summary><p class="small">${r.correct.map(esc).join(' · ')}</p></details></div>`;
  }).join('') || '<p class="muted">这回合没有使用任何魔法。</p>';
  const last = G.player === 1;
  showScreen(`<div class="stack center"><div class="eyebrow">${NAMES[G.player]} 完成</div><h2 class="title">你的记忆成绩</h2>
    <div class="stack" style="width:min(460px,100%)">${rows}</div>
    <p class="muted">成绩已记下。${last ? '准备好后一起看战斗。' : '请把设备交给玩家 B。'}</p>
    <button type="button" class="primary" id="next">${last ? '揭晓本回合战斗' : '交给玩家 B'}</button></div>`);
  $('next').addEventListener('click', () => { if (last) battle(); else { G.player = 1; handoff(); } });
}

function describe(e) {
  const n = (w) => NAMES[w];
  if (e.t === 'shield') return `${n(e.who)} 冰盾就位，防御 ${e.defense}。`;
  if (e.t === 'lightning') return `${n(e.who)} 闪电，先攻 ${e.initiative}。`;
  if (e.t === 'cast') return `${n(e.who)} 火球 ${e.damage} 点（骰子 ${e.dice.join('+')}）：挡下 ${e.blocked}，${n(e.target)} 受到 ${e.dealt}${e.reflected ? `，反伤 ${e.reflected} 打回 ${n(e.who)}` : ''}。`;
  if (e.t === 'fizzle') return `${n(e.who)} 已被击倒，火球没能放出。`;
  if (e.t === 'ko') return `${n(e.who)} 倒下了。`;
  return '';
}

async function battle() {
  const hpBefore = [...G.hp];
  const r = resolveRound(G.hp, [G.scores[0].flat, G.scores[1].flat]);
  showScreen(`<div class="stack center"><div class="eyebrow">第 ${G.round} 回合 · 战斗</div><h2 class="title">${r.simultaneous ? '先攻相同，双方同时出手' : `${NAMES[r.order[0]]} 先攻`}</h2><p class="muted">战斗进行中……</p></div>`, 'battle');
  const game = G.game;
  if (stage) await stage.play(r.events, { speed: SPEED, onHp: (hp) => hp.forEach((v, i) => hud.setHp(i, v)) });
  if (game !== G.game) return;                       // restarted while the battle was playing
  gameUi.classList.remove('battle');
  G.hp = r.hp; syncHud();
  const lines = r.events.map(describe).filter(Boolean);
  G.log.push({ round: G.round, lines });
  const over = isOver(G.round, G.hp);
  const summary = [0, 1].map((w) => {
    const s = r.stats[w];
    return `<div class="result"><div><b>${NAMES[w]}</b> · 分配 ${G.scores[w].alloc.join(' / ')} 秒</div>
      <div class="small muted">火球骰子 ${s.dice} · 防御 ${s.defense} · 先攻 ${s.initiative}</div>
      <div class="dice">${r.dice[w].map((d) => `<span class="die">${d}</span>`).join('') || '<span class="small muted">没有火球</span>'}</div>
      <div class="small">生命 <span class="num">${hpBefore[w]} → ${G.hp[w]}</span></div></div>`;
  }).join('');
  const win = winner(G.hp);
  const title = over ? (win < 0 ? '平局！' : `${NAMES[win]} 获胜！`) : '本回合结果';
  showScreen(`<div class="stack">
    <div><div class="eyebrow">${over ? '对决结束' : `第 ${G.round} 回合 · 结算`}</div><h2 class="title">${title}</h2></div>
    <div class="alloc">${summary}</div>
    <div class="log">${lines.map((l) => `<p>${esc(l)}</p>`).join('') || '<p>这回合没有人放出火球。</p>'}</div>
    ${over ? `<p class="notice">最终生命：玩家 A ${G.hp[0]} · 玩家 B ${G.hp[1]}</p>` : ''}
    <div><button type="button" class="primary" id="next">${over ? '再来一局' : `进入第 ${G.round + 1} 回合`}</button></div></div>`);
  $('next').addEventListener('click', () => {
    if (over) { restart(); return; }
    G.round++; G.player = 0; G.scores = [null, null]; if (stage) stage.newRound(); handoff();
  });
}

function restart() {
  if (!menu.hidden) setMenu(false);
  stopTimer(); Object.assign(G, { game: G.game + 1, round: 1, player: 0, hp: [MAX_HP, MAX_HP], scores: [null, null], log: [] });
  if (stage) stage.reset(); handoff();
}

// restart needs a confirmation step built into the page (dialogs are not reliable everywhere)
$('restart').addEventListener('click', () => {
  const b = $('restart');
  if (b.dataset.armed) { delete b.dataset.armed; b.textContent = '重新开始'; restart(); return; }
  b.dataset.armed = '1'; b.textContent = '确定？再点一次'; setTimeout(() => { delete b.dataset.armed; b.textContent = '重新开始'; }, 3000);
});
$('animBtn').addEventListener('click', () => {
  const on = $('animBtn').getAttribute('aria-pressed') !== 'true';
  $('animBtn').setAttribute('aria-pressed', String(on)); if (stage) stage.setAnim(on);
});

handoff();
createBattleStage({ stage: $('stage'), canvas: $('gl'), overlay: $('fx') })
  .then((s) => { stage = s; stage.setAnim($('animBtn').getAttribute('aria-pressed') === 'true'); })
  .catch((e) => { $('stage').insertAdjacentHTML('beforeend', `<p class="fail" style="position:absolute;inset:auto 0 0 0;background:#000a">场景没有加载出来（${esc(e.message)}），游戏仍然可以玩。</p>`); });


