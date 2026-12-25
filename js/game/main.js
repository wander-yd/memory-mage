import { t, mountLanguageSettings, translateElements, onLanguageChange } from '../shared/i18n.js';
// Rune battle page: lobby, networking, and feeding authoritative state to the UI and the stage.
// Rules live in js/rune/*, drawing in stage.js and js/rune/ui.js. The Host runs the match; the Guest only sends intents.
import { createMatch } from '../rune/match.js';
import { newClient, reduce } from '../rune/client.js';
import { hostRoom, joinRoom, parseInvite, withHeartbeat, makeClock, steadyInterval } from '../rune/net.js';
import { mountRuneUi } from '../rune/ui.js';
import { createBattleStage } from './stage.js';
import { createJuice, SPARKS } from './juice.js';
import { bossForm } from './spells.js';
import { mountScenePicker } from '../shared/scenes.js';
import { mountFullscreen } from '../shared/fullscreen.js';
import { createBgm } from '../shared/bgm.js';
import { createSfx } from '../shared/sfx.js';
import { mountHud } from '../scene/hud.js';
import { VITALS, TIMING, SUDDEN_DEATH, PERSONAS, CAMPAIGN, FREE_DIFFICULTY } from '../rune/config.js';
import { createBot } from '../rune/bot.js';
import { createPractice } from '../rune/practice.js';
import { lossAdvice } from '../rune/advice.js';
import { readJson, writeJson, removeKey, readText, writeText } from '../shared/storage.js';
import { ENDLESS } from '../rune/config.js';
import { waveSkill, foeHpFor, isBossWave, newRun, scoreClaim, scoreDamage, scoreMiss, clearWave, cleanRecords, addRun, cleanSave, saveOf } from '../rune/endless.js';
import { $, esc } from '../shared/util.js';
import { mountDevTools } from '../shared/devtools.js';

mountLanguageSettings();
mountScenePicker($('scenePick'));
mountFullscreen($('fsbox'), $('fsBtn'), { key: false, also: $('menuFs') });   // F is a letter players type here

// ---------- background music (starts on the first click or key press; settings are remembered) ----------
const bgm = createBgm({ src: 'assets/audio/pixel-clash.mp3', volume: 0.4 });
const musicButtons = [$('musicBtn'), $('menuMusic')];
bgm.onChange((s) => {
  const v = $('musicVol');
  for (const b of musicButtons) {
    b.setAttribute('aria-pressed', String(s.on));
    b.textContent = t(s.failed ? 'musicFailed' : s.on ? 'music' : 'musicOff');
    b.disabled = s.failed;
  }
  if (document.activeElement !== v) v.value = Math.round(s.volume * 100);
});
musicButtons.forEach((b) => b.addEventListener('click', () => {
  // If this very click is what just started the music, don't also switch it off.
  if (bgm.state.on && Date.now() - bgm.state.unlockedAt < 400) return;
  bgm.toggle();
}));
$('musicVol').addEventListener('input', (e) => { bgm.setVolume(e.target.value / 100); if (+e.target.value > 0 && !bgm.state.on) bgm.setOn(true); });

// ---------- sound effects (own switch and volume; per-sound tuning comes from the preview page) ----------
const sfx = createSfx();
sfx.onChange((s) => {
  const b = $('sfxBtn'), v = $('sfxVol');
  b.setAttribute('aria-pressed', String(s.on)); b.textContent = t(s.on ? 'sfx' : 'sfxOff');
  if (document.activeElement !== v) v.value = Math.round(s.volume * 100);
});
onLanguageChange(() => {
  musicButtons.forEach((b) => { b.textContent = t(bgm.state.failed ? 'musicFailed' : bgm.state.on ? 'music' : 'musicOff'); });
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
let refreshView = null;
function setMenu(open) {
  if (open) focusBeforeMenu = document.activeElement;
  setPaused(open); refreshMenuInfo();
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
$('menuPractice').addEventListener('click', () => { setMenu(false); startPractice(); });
/** On the home screen the one corner button opens the settings; music and full screen are in there too. */
function setAtHome(on) {
  $('stage').classList.toggle('at-home', on);
  for (const [el, home, game] of [[menuButton, 'home.settings', 'menu'], [$('menuTitle'), 'home.settings', 'gameMenu'], [$('menuClose'), 'home.close', 'resume']]) {
    const key = on ? home : game;
    el.setAttribute('data-i18n', key); el.textContent = t(key);
  }
}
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
  refreshView = null;
  menuAt = null; setAtHome(false);                 // a menu screen sets this again right after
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
  lobbyReady: null,            // [host, guest] on the ready screen before the first game
  solo: null,                  // single player: { mode: 'campaign' | 'free', level, persona, skill, recorded }
  practice: null,              // the new-player practice (js/rune/practice.js), when it is what's being played
  tally: null,                 // what you did this match, for the advice after a loss
  bot: null };
let stage = null, stageFailure = null;
/** Sparks, page turns and the like. Off with the scene animation switch, and for anyone whose device asks for less motion. */
const juice = createJuice($('stage'), { wanted: () => $('animBtn').getAttribute('aria-pressed') !== 'false' });
const staffOf = (who) => stage?.handAt?.(who) || [[495, 324], [1042, 158]][who];
function refreshStageFailure() {
  const label = $('stage').querySelector('.fail');
  if (label && stageFailure) label.textContent = t('scene.failed', { error: stageFailure.message });
}
const hud = mountHud($('hud'));
/** Game time. It stands still while a single-player match is paused, so the match, the bot and every deadline stop together.
 *  Online play never pauses: both sides share the Host's clock. */
const pause = { since: null, total: 0 };
const nowMs = () => (pause.since ?? Date.now()) - pause.total;
const inMatch = () => !!G.role && !['WAITING', 'MATCH_END'].includes(G.client.phase);
function setPaused(on) {
  if (on && G.solo && inMatch()) pause.since ??= Date.now();
  else if (!on && pause.since != null) { pause.total += Date.now() - pause.since; pause.since = null; }
  $('stage').classList.toggle('paused', pause.since != null);      // the board is hidden, so pausing is not extra time to memorize
}
/** A deadline as local wall-clock time (the Guest converts from the Host's clock). */
const localTime = (t) => (G.clock ? G.clock.toLocal(t) : t);

const ui = mountRuneUi($('runeLayer'), {
  canAct: () => G.client.phase === 'RECALLING' && !G.client.challenge && menu.hidden,
  isMenuOpen: () => !menu.hidden,
  now: () => nowMs(),
  lively: () => juice.lively(),
  onKey: (cell) => juice.burst(juice.at(cell), { n: 3, speed: 110, ms: 260 }),
  onClaimed: (cell, who) => {                                  // the rune's power goes to whoever took it
    const from = juice.at(cell), colors = who === 0 ? SPARKS.fire : SPARKS.blue;
    juice.burst(from, { n: 20, colors, speed: 320 }); juice.fly(from, staffOf(who), { colors });
  },
  onType: submitClaim,
  onNoCell: () => ui.toast(t('claim.noCell'), 'bad'),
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
  if (G.practice) { hud.setName(0, t('hud.youRed')); hud.setName(1, PERSONAS.fire.name); return; }
  if (G.solo) { hud.setName(0, t('hud.youRed')); hud.setName(1, PERSONAS[G.solo.persona].name); return; }
  hud.setName(0, you === 0 ? t('hud.youRed') : t('hud.foeRed')); hud.setName(1, you === 1 ? t('hud.youBlue') : t('hud.foeBlue'));
}
/** The opponent in the scene is the one on the menu pages. The boss changes at half health. */
let foeShown = null, foeForm = 1;
const foeArt = (id) => ({ still: `assets/sprites/terrace/still_${id}.png`, sheet: `assets/sprites/terrace/moves_${id}.png` });
function syncFoe(hp, max) {
  const foe = G.solo ? G.solo.persona : G.practice ? 'fire' : null;      // a friend is the scene's own blue mage
  if (!stage) return;
  const form = foe === 'archmage' ? bossForm(foe === foeShown ? foeForm : 1, hp, max) : 1;
  if (foe !== foeShown || form < foeForm) stage.setFoe(foe ? { ...foeArt(foe), spell: foe, next: foe === 'archmage' ? foeArt('archmage2') : null } : {});
  if (form === 2 && (foe !== foeShown || foeForm === 1)) stage.secondForm();
  foeShown = foe; foeForm = form;
}
/** HP, Shield and buff chips follow the animations: they change when a spell lands, never before.
 *  G.shown holds that on-screen state while animations are queued; once they finish it is dropped and the real state shows. */
const shownPlayers = () => G.shown || G.client.combat?.players || null;
function syncHud() {
  const p = shownPlayers();
  const maxOf = (i) => G.client.combat?.players[i]?.maxHp ?? VITALS.maxHp;   // a boss can have more than the usual 100
  [0, 1].forEach((i) => hud.setHp(i, p ? p[i].hp : maxOf(i), maxOf(i)));
  hud.setRound(G.practice ? t('practice') : G.client.round ? (G.client.sudden ? t("sudden") : t('round.number', { round: G.client.round })) : t('round.number', { round: 1 }));
  names(); syncFoe(p?.[1].hp, maxOf(1)); stage?.setYou?.(G.you);
  ui.setBadges({ players: p || [{}, {}] }, G.you);              // no match: no leftover shield or seal chips
  if (stage && p) stage.setShields(p.map((x) => x.shield));
}
const onImpact = (e) => {
  impactSound(e);
  if (!e.after) return;
  const before = shownPlayers();
  if (juice.lively()) e.after.forEach((p, i) => { if (before && p.hp < before[i].hp) hud.jolt(i); });
  G.shown = e.after; syncHud();
};

// ---------- claims ----------
function submitClaim(coordinate, answer) {
  const claimId = `${G.you}-${++G.claimSeq}-${Math.random().toString(36).slice(2, 6)}`;
  G.pending.set(claimId, coordinate);
  const msg = { who: G.you, roundId: G.client.roundId, claimId, coordinate, answer: String(answer).slice(0, 40) };
  if (G.role === 'host') G.match.claim(msg, nowMs());
  else {
    G.link.send({ t: 'CLAIM_ATTEMPT', ...msg });
    setTimeout(() => { if (G.pending.has(claimId)) { G.pending.delete(claimId); ui.toast(t("claim.noResponse"), 'bad'); } }, 5000);
  }
}
const rejectionReasons = () => ({ wrong: t("claim.wrong"), taken: t("claim.taken"), blocked: t("claim.blocked"), 'too-early': t("claim.early"), 'stale-round': '', phase: '', empty: t("claim.empty"), partial: '', locked: '' });
function onRejected(msg) {
  const coord = G.pending.get(msg.claimId); G.pending.delete(msg.claimId);
  if (coord) ui.claimResult(coord, false, msg.reason);
  if (msg.reason === 'wrong') sfx.play('wrong');
  if (msg.reason === 'wrong' && G.solo?.mode === 'endless') scoreMiss(G.solo.run);
  if (msg.reason === 'wrong' && G.tally) G.tally.misses++;
  if (rejectionReasons()[msg.reason]) ui.toast(rejectionReasons()[msg.reason], 'bad');
}

// ---------- applying authoritative messages (Host and Guest alike) ----------
function handle(msg) {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'RESET') { resetLocal(); return; }
  if (msg.type === 'LOBBY') { G.lobbyReady = [!!msg.ready?.[0], !!msg.ready?.[1]]; readyScreen(); return; }
  if (msg.type === 'CLAIM_REJECTED') { onRejected(msg); return; }     // private reply: never part of the shared sequence
  const before = G.client;
  const { client, events } = reduce(G.client, msg);
  G.client = client;
  // A claim's result arrives just before its animation: keep showing the old numbers until the spell lands.
  if (msg.type === 'CLAIM_ACCEPTED' && !G.shown && before.combat) G.shown = before.combat.players;
  if (msg.type === 'CLAIM_ACCEPTED' && msg.who === G.you) {
    const coord = G.pending.get(msg.claimId); G.pending.delete(msg.claimId);
    if (coord) ui.claimResult(coord, true); ui.toast(t("claim.success"), 'good');
    if (G.tally) { G.tally.claims++; if (msg.runeType === 'word') G.tally.words++; }
  }
  if (msg.type === 'CLAIM_ACCEPTED' && !G.practice) hintRune(msg);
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
  if (before.phase !== client.phase && !G.practice) {
    if (client.phase === 'MEMORIZING') ui.toast(t("phase.memorizeTip"));
    // One message at a time: the first recall explains how to claim, later ones just say go.
    if (client.phase === 'RECALLING') {
      if (client.sudden) ui.toast(t("sudden.tip", { count: SUDDEN_DEATH.winCount, seconds: SUDDEN_DEATH.idleSeconds }));
      else if (!hintOnce('recall', () => t("hint.recall"))) ui.toast(t("phase.recallTip"));
    }
  }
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
  stage?.setCalm(boardInPlay());   // no idle sway while the player is reading or typing on the board; the pointer still moves the view
  $('surrender').disabled = !G.role || ['WAITING', 'MATCH_END'].includes(c.phase);
  if (c.phase !== 'COUNTDOWN') ui.setCountdown(null);                 // don't wait for the next clock tick
  ui.showConstellation(c.challenge && c.phase === 'RECALLING' ? c.challenge : null);
  $('stage').classList.toggle('in-menu', c.phase === 'WAITING');   // no health bars or round number before a match starts
  syncHud(); renderPanel();
}

function renderPanel() {
  if (G.practice) { renderPractice(); return; }
  const c = G.client, key = `${c.phase}:${c.roundId}:${c.endReason}:${c.winner}`;
  if (key === G.panelKey) return;
  G.panelKey = key;
  gameUi.classList.toggle('late', c.phase === 'MATCH_END' && G.fxBusy > 0);   // the last spell lands before the result unrolls
  if (c.phase === 'COUNTDOWN') showScreen('', 'idle');
  else if (c.phase === 'READY') showScreen(`<div class="stack center"><div class="eyebrow">${t("round.number", { round: c.round })}${c.sudden ? t("sudden.suffix") : ''}</div><h2 class="title">${c.sudden ? t("sudden.ready", { count: SUDDEN_DEATH.winCount }) : t("phase.ready")}</h2></div>`, 'bar');
  else if (c.phase === 'MEMORIZING' || c.phase === 'RECALLING') showScreen('', 'idle');
  else if (c.phase === 'ROUND_END') {
    const s = c.summary || { claimed: [0, 0], unclaimed: 0, reason: '' }, me = G.you;
    showScreen(`<div class="stack center"><div class="eyebrow">${t("round.ended", { round: c.round })} · ${s.reason === 'cleared' ? t("round.cleared") : t("round.timeUp")}</div>
      <h2 class="title">${t("round.claimSummary", { mine: s.claimed[me], theirs: s.claimed[1-me], unclaimed: s.unclaimed })}</h2></div>`, 'bar');
  } else if (c.phase === 'MATCH_END' && G.solo?.mode === 'endless') {
    endlessEnd(c);
  } else if (c.phase === 'MATCH_END') {
    const why = { disconnect: t("end.disconnect"), 'host-lost': t("end.hostLost"), 'ready-timeout': t("end.readyTimeout") }[c.endReason];
    const whyMore = (c.endReason === 'disconnect' || c.endReason === 'host-lost') && c.endDetail ? `<p class="muted small">${t("end.reason", { reason: esc(formatLinkDetail(c.endDetail)) })}</p>` : '';
    const count = (o) => c.board ? c.board.runes.filter((r) => r.claimedBy === o).length : 0;
    const mine = count(G.you === 0 ? 'player1' : 'player2'), theirs = count(G.you === 0 ? 'player2' : 'player1');
    const sd = { 'sudden-count': t("sudden.countResult", { winner: c.winner === G.you ? t("you") : t("opponent"), count: SUDDEN_DEATH.winCount, mine, theirs }),
      'sudden-idle': t("sudden.idleResult", { seconds: SUDDEN_DEATH.idleSeconds, mine, theirs, tie: mine === theirs ? t("end.hpTiebreak") : "" }) }[c.endReason];
    const won = c.winner === G.you, note = sd || (c.endReason === 'surrender' && c.endBy !== G.you ? t("end.foeSurrender") : '');
    const title = why ? t("end.title") : c.endReason === 'surrender' ? (c.endBy === G.you ? t("end.surrender") : t("end.win")) : won ? t("end.win") : c.winner == null ? t("end.draw") : t("end.lose");
    const p = c.combat?.players, me = G.you;
    const stats = p ? `<p class="muted">${t("end.stats", { rounds: c.round, hp: p[me].hp, foeHp: p[1-me].hp })}</p>` : '';
    showScreen(`<div class="go"><div class="go-text" id="goText"><h2 class="title ${why ? '' : won ? 'win' : 'lose'}">${title}</h2>${why ? `<p class="muted">${why}</p>${whyMore}` : (note ? `<p class="muted">${note}</p>` : '') + stats + adviceLine(won, c)}</div>
      <div class="row go-actions">${G.solo && soloNext(won) ? `<button type="button" class="primary" id="nextLevel">${t("level.nextButton")}</button>` : ''}${G.role === 'host' && !why ? `<button type="button" ${G.solo && soloNext(won) ? '' : 'class="primary"'} id="rematch">${t("rematch")}</button>` : ''}${G.role === 'guest' && !why ? `<span class="muted" id="waitRematch">${t("room.waitRematch")}</span>` : ''}
      <button type="button" id="toLobby">${t("menu.return")}</button></div></div>`, 'gameover');
    $('rematch')?.addEventListener('click', beginMatch); $('toLobby').addEventListener('click', () => leave());
    showPeerGone(c);
    $('nextLevel')?.addEventListener('click', () => startCampaign(G.solo.level + 1));
    if (G.solo) recordSolo(won, c);
  }
}

/** The other player is gone, so there is nobody to rematch: say so instead of offering or awaiting one.
 *  The Host's room stays open, and the same code lets the friend back in. */
function showPeerGone(c) {
  if (!G.link?.closed) return;
  $('rematch')?.remove(); $('waitRematch')?.remove();
  const text = G.role === 'host' ? t('room.stillOpen', { code: G.room?.code }) : c.endReason === 'host-lost' ? '' : t('room.hostLeft');
  if (text) $('goText').insertAdjacentHTML('beforeend', `<p class="muted" role="status">${esc(text)}</p>`);
}
/** The link closed on the result screen: draw it again. */
function refreshResult() { G.panelKey = ''; renderPanel(); }

/** After a lost single-player match: one thing to try next time. */
function adviceLine(won, c) {
  if (!G.solo || !G.tally || won || c.winner == null || c.endReason === 'surrender') return '';
  const a = lossAdvice(G.tally, c.round);
  return `<p class="advice">${{ few: t("advice.few", { n: a.n }), misses: t("advice.misses"), words: t("advice.words"), combo: t("advice.combo") }[a.id]}</p>`;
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
  if (c.phase === 'MEMORIZING') ui.setClock(t("phase.memorize"), left, left <= 3);
  else if (c.phase === 'RECALLING' && c.sudden) {
    const n = (o) => (c.board ? c.board.runes.filter((r) => r.claimedBy === o).length : 0), me = G.you === 0 ? 'player1' : 'player2';
    ui.setClock(t("sudden.clock", { seal: c.challenge ? t("sealed.prefix") : "", mine: n(me), theirs: n(me === "player1" ? "player2" : "player1") }), left <= 5 ? left : '∞', left <= 5);
  } else if (c.phase === 'RECALLING') ui.setClock(c.challenge ? t("phase.sealed") : t("phase.recall"), left, left <= 5);
  else if (c.phase === 'ROUND_END') ui.setClock(t("round.next"), left, false);
  else ui.setClock('', null);
}

// ---------- disconnect diagnostics ----------
// Track whether this page has been in the background, so a dropped match can say why it probably happened.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) G.hiddenSince = nowMs();
  else { if (G.hiddenSince && nowMs() - G.hiddenSince > 60000) G.hiddenLong = true; G.hiddenSince = null; }
});
function linkLostDetail(reason) {
  return { reason: String(reason || ''), seconds: Math.round((G.link?.timeoutMs || 20000) / 1000),
    hidden: document.hidden, hiddenLong: G.hiddenLong, peerVis: G.peerVis };
}
/** Diagnostics travel as data, so each peer renders them in its own language. Accept older peers' text too. */
function formatLinkDetail(detail) {
  if (typeof detail === 'string') return detail;
  const { reason, seconds, hidden, hiddenLong, peerVis } = detail || {};
  const what = reason === 'timeout' ? t('link.timeout', { seconds })
    : reason === 'closed' ? t('link.closed') : reason === 'send-failed' ? t('link.sendFailed')
    : String(reason || '').startsWith('error') ? t('link.error', { reason }) : t('link.ended', { reason: reason || t('unknown') });
  const mine = t(hidden ? 'link.youHidden' : hiddenLong ? 'link.youPreviouslyHidden' : 'link.youVisible');
  return t('link.details', { what, mine, peer: t(peerVis === 'hidden' ? 'link.hidden' : 'link.visible') });
}

// ---------- menus ----------
// Home, the three single-player screens (campaign, endless, free) and the two-player screen.
// lobby(message, to) shows one of them; `to` = { screen: 'home' | 'solo' | 'duo', tab, level }. Leaving a match reloads the page,
// so where to come back to is kept in sessionStorage across that reload.
const BACK_KEY = 'mmage.menu.back';
let lobbyMessage = '';
const messageText = value => typeof value === 'function' ? value() : value;
const LOCK_ICON = '<svg class="lock" viewBox="0 0 8 10" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M2 0h4v1h1v3h1v6H0V4h1V1h1zM2 2v2h4V2H5V1H3v1z"/></svg>';
const CHECK_ICON = '<svg class="check" viewBox="0 0 10 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M8 0h2v2H9v1H8v1H7v1H6v1H5v1H4v1H3V7H2V6H1V5H0V3h2v1h1v1h1V4h1V3h1V2h1V1h1z"/></svg>';
/** One drawing per opponent: the same mage in that opponent's colours. */
const mageArt = (persona) => `assets/ui/book/mage-${persona}.png`;
let menuAt = null;                                  // the menu screen on show (null while playing or on a lesson card)
const freePick = { persona: 'fire', diff: 1 };
const levelTag = (i) => (i === CAMPAIGN.length - 1 ? 'BOSS' : t("level.number", { n: i + 1 }));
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
  if (to.screen === 'solo') soloScreen(to.tab, message, to.level);
  else if (to.screen === 'duo') duoScreen(message);
  else homeScreen(message);
}
let relabelling = false;                            // a language change redraws the same page: nothing to turn
/** A menu page: a heading, an open book with a left and a right page, and one line under it. How it looks is up to css/ui-*.css. */
function bookScreen({ title, left, right, note = '', back = t('back'), backId = 'menuBack', keyboard = false }) {
  const old = juice.snap(view);
  showScreen(`<div class="book-screen">
    <div class="book-head"><button type="button" class="tag" id="${backId}">${back}</button><h2 class="book-title">${title}</h2></div>
    <div class="book"><section class="leaf">${left}</section><section class="leaf">${right}</section></div>
    <div class="book-notes">${keyboard ? `<p class="menu-keyboard">${t('menu.keyboard')}</p>` : ''}<p id="bookNote" role="status">${esc(messageText(note))}</p></div></div>`, 'menu');
  if (old && old.title !== title && !relabelling) queueMicrotask(() => juice.turn(view, old));   // once the caller has filled the pages in
  setAtHome(true);
}
/** One mage on a page: picture (or a list of them), name, whatever goes under it, and the button at the bottom.
 *  With an id, the picture and name can be changed later: `${id}Art`, `${id}Name`. */
function mageLeaf({ art, name, text = '', middle = '', foot = '', cls = '', id = '' }) {
  const pictures = [].concat(art).map((src) => `<img${id ? ` id="${id}Art"` : ''} src="${src}" alt="">`).join('');
  return `<div class="mage-leaf ${cls}"><div class="mages">${pictures}</div><div class="mage-text"><b${id ? ` id="${id}Name"` : ''}>${name}</b>${text}</div>${middle}<div class="mage-foot">${foot}</div></div>`;
}
function mountBack() { $('menuBack').addEventListener('click', () => lobby('', { screen: 'home' })); }

/** The home screen's four modes. Each has a name, one line about it, and what choosing it does. How they look is up to css/ui-*.css. */
function homeModes() {
  const prog = soloProgress(), all = prog.cleared >= CAMPAIGN.length, next = Math.min(prog.cleared, CAMPAIGN.length - 1);
  const save = cleanSave(readJson(ENDLESS_SAVE, null));
  const fresh = !prog.cleared && !readText(PRACTICE_KEY);      // first visit: the campaign starts with the practice
  return [
    { id: 'goCampaign', icon: 'assets/icons/fireball.png', name: t(all ? 'menu.campaignComplete' : prog.cleared ? 'menu.continueCampaign' : 'menu.startCampaign'),
      note: all ? t('menu.replayLevels') : fresh ? t('menu.practiceFirst') : `${levelTag(next)} · ${PERSONAS[CAMPAIGN[next].persona].name}`,
      levels: prog.cleared > 0 && !all,
      go: () => (all ? soloScreen('campaign') : fresh ? startPractice() : startCampaign(next)) },
    { id: 'goEndless', icon: 'assets/icons/lightning.png', name: t('mode.endless'),
      note: save ? t('endless.inProgress', { wave: save.wave }) : t('home.endless'), go: () => soloScreen('endless') },
    { id: 'goFree', icon: 'assets/icons/shield.png', name: t('mode.free'), locked: !freeUnlocked(),
      note: freeUnlocked() ? t('home.free') : t('free.unlock', { count: CAMPAIGN.length }), go: () => soloScreen('free') },
    { id: 'goDuo', icon: 'assets/sprites/terrace/blue_front.png', name: t('mode.multi'), note: t('menu.playFriend'), go: () => duoScreen() },
  ];
}
function homeScreen(message = '', shown = 'goCampaign') {
  const modes = homeModes(), first = modes.find((m) => m.id === shown) || modes[0];
  showScreen(`<div class="menu-home">
    <h1 class="home-title">Memory Mage</h1>
    <div class="home-notes"><p class="menu-keyboard">${t("menu.keyboard")}</p>${message ? `<p class="menu-msg" role="status">${esc(messageText(message))}</p>` : ''}</div>
    <div class="home-panel">
      <div class="home-modes">${modes.map((m) => `<button type="button" id="${m.id}" class="home-mode${m.locked ? ' locked' : ''}" ${m.locked ? 'aria-disabled="true"' : ''} aria-describedby="homeNote">${m.locked ? LOCK_ICON : ''}<span>${esc(m.name)}</span></button>`).join('')}</div>
      <div class="home-page"><img id="homeIcon" alt=""><div class="home-text"><b id="homeName" aria-hidden="true">${esc(first.name)}</b><p id="homeNote">${esc(first.note)}</p></div>
        <div class="home-go"><button type="button" id="homeGo"></button><button type="button" id="homeLevels">${t('home.levels')}</button></div></div>
    </div></div>`, 'menu');
  menuAt = 'home'; setAtHome(true);
  let current = null;
  /** Pointing at a mode shows it on the page; clicking it plays it, so nobody needs a second click. */
  const show = (m) => {
    current = m;
    modes.forEach((x) => $(x.id).classList.toggle('on', x === m));
    $('homeIcon').src = m.icon; $('homeName').textContent = m.name; $('homeNote').textContent = m.note;
    $('homeGo').textContent = t(m.locked ? 'home.locked' : 'start'); $('homeGo').disabled = !!m.locked;
    $('homeLevels').hidden = !m.levels;
  };
  for (const m of modes) {
    const b = $(m.id);
    b.addEventListener('pointerenter', () => show(m));
    b.addEventListener('focus', () => show(m));
    b.addEventListener('click', () => { if (m.locked) show(m); else m.go(); });
  }
  $('homeGo').addEventListener('click', () => { if (!current.locked) current.go(); });
  $('homeLevels').addEventListener('click', () => soloScreen('campaign'));
  show(first);
  refreshView = () => homeScreen(message, current.id);
  $(current.id).focus({ preventScroll: true });
}

function soloScreen(tab, message = '', level) {
  if (tab === 'endless') endlessScreen(message);
  else if (tab !== 'free') campaignScreen(level, message);
  else if (freeUnlocked()) freeScreen(message);
  else homeScreen(message, 'goFree');                 // it says there how to unlock it
}

function duoScreen(message = '') {
  lobbyMessage = message;
  bookScreen({ title: t('mode.multi'), note: message, keyboard: true,
    left: mageLeaf({ art: mageArt('red'), name: t('room.create'), text: `<p>${t('room.hostHelp')}</p>`,
      middle: isLocalhost ? `<label class="net-mode">${t('room.method')} <select id="netMode"><option value="peer">${t('room.peer')}</option><option value="local">${t('room.local')}</option></select></label>` : '',
      foot: `<button type="button" class="tag big" id="mkRoom">${t('room.create')}</button>` }),
    right: mageLeaf({ art: mageArt('blue'), name: t('room.joinTitle'), text: `<p>${t('room.joinHelp')}</p>`,
      middle: `<input id="roomCode" class="code-slots" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="${t('room.code')}">`,
      foot: `<button type="button" class="tag big" id="joinRoom">${t('room.join')}</button>` }) });
  menuAt = 'duo';
  refreshView = () => duoScreen(lobbyMessage);
  mountBack();
  $('mkRoom').addEventListener('click', createRoom);
  $('joinRoom').addEventListener('click', joinByCode);
  $('roomCode').addEventListener('input', (e) => { if (!e.isComposing) e.target.value = parseInvite(e.target.value); });   // a pasted link or message works too
  $('roomCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCode(); });
  $('mkRoom').focus({ preventScroll: true });
}
// Esc on the single-player or two-player screen goes back to the home screen (the game menu handles its own Esc first).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !menu.hidden || (menuAt !== 'solo' && menuAt !== 'duo')) return;
  e.preventDefault(); lobby('', { screen: 'home' });
});
const lobbyMsg = (text) => { lobbyMessage = text; const m = $('bookNote'); if (m) m.textContent = messageText(text); };
const lobbyBusy = (b) => ['mkRoom', 'joinRoom', 'roomCode', 'netMode'].forEach((id) => { const x = $(id); if (x) x.disabled = b; });
const netMode = () => $('netMode')?.value || 'peer';

const inviteLink = () => `${location.origin}${location.pathname}?room=${G.room.code}`;
/** Keep the room in the Guest's address while connected, so a refresh joins again. Leaving clears it. */
function setRoomParam(code) {
  try {
    const url = new URL(location.href);
    if ((url.searchParams.get('room') || null) === code) return;
    if (code) url.searchParams.set('room', code); else url.searchParams.delete('room');
    history.replaceState(null, '', url);
  } catch { /* the address is only a convenience */ }
}
let attempt = 0;                                    // leaving the screen while connecting (Back, Esc) makes the result stale
function renderRoomWaiting(mode, note = '') {
  bookScreen({ title: t('room.created'), back: t('cancel'), backId: 'cancelRoom',
    note: G.roomLost ? t('room.reconnecting') : messageText(note) || (mode === 'local' ? t('room.localHelp') : ''),
    left: mageLeaf({ art: mageArt('red'), name: t('you'), text: `<p>${t('room.shareLink')}</p>`,
      middle: `<div class="code-slots" id="codeShow">${G.room.code}</div>`,
      foot: `<button type="button" class="tag big" id="copyLink">${t('room.copyLink')}</button>` }),
    right: mageLeaf({ art: mageArt('blue'), cls: 'absent', name: t('room.friend'), text: `<p>${t('room.friendWaiting')}</p>`,
      foot: `<button type="button" class="plain" id="copyCode">${t('room.copy')}</button>` }) });
  $('copyLink').addEventListener('click', (e) => copyText(e.currentTarget, inviteLink()));
  $('copyCode').addEventListener('click', (e) => copyText(e.currentTarget, G.room.code));
  $('cancelRoom').addEventListener('click', () => lobby('', { screen: 'duo' }));
  refreshView = () => renderRoomWaiting(mode, note);
}
/** Copy, and say on the button itself whether it worked. If not, the text appears below, to copy by hand. */
async function copyText(button, text) {
  const label = button.textContent;
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; $('bookNote').textContent = text; }
  button.textContent = t(ok ? 'room.copied' : 'room.copyFailed'); button.disabled = true;
  setTimeout(() => { button.textContent = label; button.disabled = false; }, 1500);
}
async function createRoom() {
  const mode = netMode(), mine = ++attempt; lobbyBusy(true); lobbyMsg(() => t("room.creating"));
  try {
    const room = await hostRoom(mode);
    if (mine !== attempt) { room.close(); return; }
    G.room = room; G.roomLost = false; G.role = 'host'; G.you = 0;
    renderRoomWaiting(mode);
    room.onStatus((ok) => { G.roomLost = !ok; if ($('codeShow')) refreshView?.(); });
    room.onLink((link) => { G.link = withHeartbeat(link, { extra: () => ({ hn: nowMs() }) }); attachGuest(mode); });
  } catch (err) { if (mine === attempt) lobby(() => err.message, { screen: 'duo' }); }
}
async function joinByCode() {
  const code = parseInvite($('roomCode').value), mode = netMode();
  if (code.length !== 5) { lobbyMsg(() => t("room.invalid")); return; }
  const mine = ++attempt;
  lobbyBusy(true); lobbyMsg(() => t("room.connecting"));
  try {
    const raw = await joinRoom(code, mode);
    if (mine !== attempt) { raw.close(); return; }
    const link = G.link = withHeartbeat(raw); setRoomParam(code); G.role = 'guest'; G.you = 1; G.clock = makeClock(); G.client = newClient();
    link.onMessage((m, isPing) => {
      if (G.link !== link) return;
      if (m?.type === 'ROOM_FULL') { lobby(() => t('room.full'), { screen: 'duo' }); return; }
      G.clock.observe(m.hn); if (isPing) G.peerVis = m.vis || 'visible'; else handle(m);
    });
    link.onClose((reason) => {
      if (G.link !== link) return;                                 // we left on purpose
      if (G.client.phase === 'MATCH_END') { refreshResult(); return; }
      if (G.client.phase === 'WAITING') { lobby(() => t('room.hostLeft'), { screen: 'duo' }); return; }
      G.client = { ...G.client, phase: 'MATCH_END', endReason: 'host-lost', endDetail: linkLostDetail(reason), challenge: null }; render();
    });
    lobbyMsg(() => t('room.waitHost'));
  } catch (err) {
    if (mine !== attempt) return;
    lobby(() => err.message, { screen: 'duo' }); $('roomCode').value = code;       // keep it, to fix a typo or try again
  }
}
/** Opened from an invite link: straight to connecting. */
function joinFromLink(code) { lobby('', { screen: 'duo' }); $('roomCode').value = code; joinByCode(); }

// ---------- single player ----------
const SOLO_KEY = 'mmage.solo.v1';

/** { cleared: how many campaign levels are beaten, in order; best: { [level]: { hp, rounds } } } */
const soloProgress = () => { const p = readJson(SOLO_KEY, null); return { cleared: p?.cleared | 0, best: p?.best || {} }; };
const freeUnlocked = () => soloProgress().cleared >= CAMPAIGN.length;
/** Is there a next campaign level to offer on the result screen? */
const soloNext = (won) => G.solo?.mode === 'campaign' && won && G.solo.level + 1 < CAMPAIGN.length;

/** The campaign: every level on the left, and on the right who waits there and how to beat them. Nothing runs until Start. */
function campaignScreen(level, message = '') {
  const prog = soloProgress(), last = CAMPAIGN.length - 1;
  const open = (i) => i <= prog.cleared, done = (i) => i < prog.cleared;
  const rows = CAMPAIGN.map((lv, i) => `<button type="button" id="lvl${i}" class="lvl${open(i) ? '' : ' locked'}">
      <img src="${mageArt(lv.persona)}" alt=""><span><small>${levelTag(i)}</small>${esc(PERSONAS[lv.persona].name)}</span>${done(i) ? CHECK_ICON : open(i) ? '' : LOCK_ICON}</button>`).join('');
  bookScreen({ title: t('mode.campaign'), note: message, left: `<div class="levels">${rows}</div>`,
    right: mageLeaf({ id: 'lvl', art: mageArt(CAMPAIGN[0].persona), name: '', text: '<div id="lvlText"></div>', foot: '<button type="button" class="tag big" id="lessonGo"></button>' }) });
  menuAt = 'solo';
  let current = 0;
  const show = (i, turn = true) => {
    const old = turn && i !== current ? juice.snap(view) : null;
    current = i;
    const lv = CAMPAIGN[i], best = prog.best[i], ready = open(i);
    CAMPAIGN.forEach((_, n) => { $('lvl' + n).classList.toggle('on', n === i); $('lvl' + n).setAttribute('aria-pressed', String(n === i)); });
    $('lvlArt').src = mageArt(lv.persona); $('lvlArt').classList.toggle('locked', !ready);
    $('lvlName').textContent = PERSONAS[lv.persona].name;
    $('lvlText').innerHTML = ready ? `${lv.lesson.title ? `<em>${esc(lv.lesson.title)}</em>` : ''}${lv.lesson.lines.map((x) => `<p>${esc(x)}</p>`).join('')}${best ? `<em>${t('level.best', { hp: best.hp, rounds: best.rounds })}</em>` : ''}` : `<p>${t('level.locked')}</p>`;
    $('lessonGo').textContent = t(!ready ? 'home.locked' : done(i) ? 'level.again' : 'start'); $('lessonGo').disabled = !ready;
    if (old) juice.turn(view, old);
  };
  CAMPAIGN.forEach((_, i) => $('lvl' + i).addEventListener('click', () => show(i)));
  $('lessonGo').addEventListener('click', () => { const lv = CAMPAIGN[current]; startSolo({ mode: 'campaign', level: current, persona: lv.persona, skill: lv, hp: lv.hp }); });
  mountBack();
  show(level ?? Math.min(prog.cleared, last), false);
  refreshView = () => campaignScreen(current, message);
  $('lessonGo').focus({ preventScroll: true });
}
/** The campaign, opened at one level. */
const startCampaign = (level) => lobby('', { screen: 'solo', tab: 'campaign', level });

function freeScreen(message = '') {
  const ids = Object.keys(PERSONAS);
  bookScreen({ title: t('mode.free'), note: message,
    left: `<div class="picks" role="group" aria-label="${t('opponent')}">${ids.map((id) => `<button type="button" class="pick" id="pick-${id}"><img src="${mageArt(id)}" alt=""><span>${esc(PERSONAS[id].name)}</span></button>`).join('')}</div>`,
    right: mageLeaf({ id: 'pick', art: mageArt(freePick.persona), name: '', text: '<p id="pickText"></p>',
      middle: `<div class="seg" role="group" aria-label="${t('difficulty')}">${FREE_DIFFICULTY.map((d, i) => `<button type="button" id="diff${i}">${d.name}</button>`).join('')}</div>`,
      foot: `<button type="button" class="tag big" id="freeGo">${t('start')}</button>` }) });
  menuAt = 'solo';
  const show = () => {
    const P = PERSONAS[freePick.persona];
    ids.forEach((id) => { $('pick-' + id).classList.toggle('on', id === freePick.persona); $('pick-' + id).setAttribute('aria-pressed', String(id === freePick.persona)); });
    FREE_DIFFICULTY.forEach((_, i) => $('diff' + i).setAttribute('aria-pressed', String(i === freePick.diff)));
    $('pickArt').src = mageArt(freePick.persona); $('pickName').textContent = P.name; $('pickText').textContent = P.blurb;
  };
  ids.forEach((id) => $('pick-' + id).addEventListener('click', () => {
    const old = id !== freePick.persona ? juice.snap(view) : null;
    freePick.persona = id; show(); if (old) juice.turn(view, old);
  }));
  FREE_DIFFICULTY.forEach((_, i) => $('diff' + i).addEventListener('click', () => { freePick.diff = i; show(); }));
  $('freeGo').addEventListener('click', () => {
    const d = FREE_DIFFICULTY[freePick.diff];
    startSolo({ mode: 'free', level: d.level, persona: freePick.persona, skill: CAMPAIGN[d.level], hp: VITALS.startHp });
  });
  mountBack(); show();
  refreshView = () => freeScreen(message);
  $('freeGo').focus({ preventScroll: true });
}
/** First-time help: each hint shows once per browser, then never again. */
const HINT_KEY = 'mmage.hints.v1';
function hintOnce(id, text) {
  const seen = readJson(HINT_KEY, {});
  if (seen[id]) return false;
  seen[id] = 1; writeJson(HINT_KEY, seen); ui.hint(text, HINT_MS); hintUntil = Date.now() + HINT_MS;
  return true;
}
const HINT_MS = 5000;
let hintUntil = 0;
const runeHints = { number: () => t("first.number"), D: () => t("first.D"), H: () => t("first.H"), S: () => t("first.S"), C: () => t("first.C") };
/** What a rune does, said the first time anyone claims one. Waits its turn: never replaces a hint that is still up. */
function hintRune({ runeType, value }) {
  const kind = runeType === 'poker' ? value.slice(-1) : runeType;
  if (runeHints[kind] && Date.now() >= hintUntil) hintOnce(`rune.${kind}`, runeHints[kind]);
}

// ---------- practice: learn by doing, before level 1 ----------
const PRACTICE_KEY = 'mmage.practice.v1';                // set once the practice was finished or skipped
function startPractice() {
  stopSession();
  G.role = 'host'; G.you = 0; resetLocal();
  const practice = createPractice({ emit: handle });
  G.practice = G.match = practice;
  practice.start();
  G.stopTick = steadyInterval(100, () => { if (G.match === practice) practice.tick(nowMs()); });
}
function endPractice(next) {
  writeText(PRACTICE_KEY, '1');
  stopSession(); resetLocal(); ui.setTarget(null); ui.show(false);
  if (next === 'level') startCampaign(0); else lobby('', { screen: 'home' });
}
function renderPractice() {
  const s = G.practice.progress(), phase = G.client.phase, look = phase === 'MEMORIZING';
  const key = `practice:${s.id}:${phase}:${s.done}`;
  if (key === G.panelKey || phase === 'WAITING') return;
  G.panelKey = key;
  ui.setTarget(phase === 'RECALLING' && !s.waiting ? s.target : null);
  if (phase === 'MATCH_END') {
    writeText(PRACTICE_KEY, '1');
    showScreen(`<div class="go"><div class="go-text"><h2 class="title win">${t("practice.done")}</h2></div>
      <div class="row go-actions"><button type="button" class="primary" id="practiceGo">${t("practice.start")}</button><button type="button" id="practiceHome">${t("menu.return")}</button></div></div>`, 'gameover');
    $('practiceGo').addEventListener('click', () => endPractice('level'));
    $('practiceHome').addEventListener('click', () => endPractice('home'));
    $('practiceGo').focus({ preventScroll: true });
    return;
  }
  const say = look ? { first: t("practice.first.look"), pick: t("practice.pick.look"), shield: t("practice.shield.look"), finish: t("practice.finish.look") }
    : { first: t("practice.first.type"), pick: t("practice.pick.type", { done: s.done, goal: s.goal }), shield: t("practice.shield.type"), finish: t("practice.finish.type") };
  showScreen(`<div class="practice"><h2 class="title">${say[s.id]}</h2><div class="row">
    ${look ? `<button type="button" class="primary" id="practiceReady">${t("practice.ready")}</button>` : `<button type="button" id="practiceLook">${t("practice.again")}</button>`}
    <button type="button" id="practiceSkip">${t("practice.skip")}</button></div></div>`, 'bar');
  $('practiceReady')?.addEventListener('click', () => G.practice?.hide());
  $('practiceLook')?.addEventListener('click', () => G.practice?.look());
  $('practiceSkip').addEventListener('click', () => endPractice('level'));
  if (look) $('practiceReady').focus({ preventScroll: true });
}
function refreshMenuInfo() {
  const solo = G.solo, playing = !!G.role && G.client.phase !== 'WAITING';
  $('menuPractice').hidden = playing;
  $('menuInfo').hidden = !playing || !!G.practice;              // nothing to say, restart or leave before a match
  $('restart').hidden = $('surrender').hidden = !playing || !!G.practice;
  $('leave').hidden = !playing;
  $('leave').textContent = t(solo || G.practice ? 'leave.solo' : 'leave');
  if (!solo) { $('menuInfo').textContent = t('menu.multiInfo'); return; }
  const modeName = { campaign: t("mode.campaign"), free: t("mode.free"), endless: t("endless.modeWave", { wave: solo.run?.wave }) }[solo.mode];
  $('menuInfo').textContent = t("menu.soloInfo", { mode: modeName, name: PERSONAS[solo.persona].name, warning: solo.mode === "endless" ? t("endless.leaveWarning") : "" });
}
function startSolo(solo) {
  stopSession();
  G.role = 'host'; G.you = 0; G.solo = solo;
  refreshMenuInfo();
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
const endlessLabel = () => t("endless.waveLabel", { wave: G.solo.run.wave, boss: isBossWave(G.solo.run.wave) ? " · BOSS" : "" });
let endlessNote = '';
/** A run saved when a wave started was left mid-wave (refresh, closed tab, leave): it ends there, at its score so far. */
function settleAbandonedRun() {
  const save = cleanSave(readJson(ENDLESS_SAVE, null));
  if (!save?.inWave) return;
  const { records } = addRun(readJson(ENDLESS_REC, null), { score: save.score, wave: save.wave });
  writeJson(ENDLESS_REC, records); removeKey(ENDLESS_SAVE);
  endlessNote = () => t("endless.abandoned", { wave: save.wave, score: fmtScore(save.score) });
}
function endlessScreen(message = '') {
  settleAbandonedRun();
  const rec = cleanRecords(readJson(ENDLESS_REC, null)), save = cleanSave(readJson(ENDLESS_SAVE, null));
  const recent = rec.recent.map((r) => `<li><small>${esc(String(r.date || '').slice(5))}</small><span>${fmtScore(r.score)}</span><small>${t('wave.number', { wave: r.wave })}</small></li>`).join('');
  bookScreen({ title: t('mode.endless'), note: endlessNote || message,
    left: rec.best ? `<div class="scores"><span>${t('endless.best')}</span><b>${fmtScore(rec.best.score)}</b><span>${t('endless.reached', { wave: rec.best.wave })}</span>
      <h3>${t('endless.recent')}</h3><ol>${recent}</ol></div>` : `<p class="empty-leaf">${t('endless.noRecord')}</p>`,
    right: mageLeaf({ art: ['healer', 'archmage', 'thunder'].map(mageArt), cls: 'group', name: t('endless.goal'),
      text: `<p>${t('endless.rules', { heal: ENDLESS.healBetween, bossEvery: ENDLESS.bossEvery })}</p>`,
      middle: save ? `<em>${t('endless.saved', { wave: save.wave, hp: save.hp, score: fmtScore(save.score) })}</em>` : '',
      foot: `${save ? `<button type="button" class="tag big" id="endlessResume">${t('endless.resume')}</button>` : ''}<button type="button" class="${save ? 'plain' : 'tag big'}" id="endlessNew">${t('endless.new')}</button>` }) });
  menuAt = 'solo';
  refreshView = () => endlessScreen(message);
  mountBack(); mountEndless();
  $(save ? 'endlessResume' : 'endlessNew').focus({ preventScroll: true });
}
function mountEndless() {
  $('endlessResume')?.addEventListener('click', () => { const save = cleanSave(readJson(ENDLESS_SAVE, null)); if (save) waveScreen(save); });
  $('endlessNew')?.addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (cleanSave(readJson(ENDLESS_SAVE, null)) && !b.dataset.armed) {      // a run in progress: confirm before dropping it
      b.dataset.armed = '1'; b.textContent = t("endless.confirmAbandon");
      setTimeout(() => { const live = $('endlessNew'); if (live) { delete live.dataset.armed; live.textContent = t('endless.new'); } }, 3000); return;
    }
    removeKey(ENDLESS_SAVE); endlessNote = ''; waveScreen(newRun());
  });
}
/** Between waves (and before the first): what the last wave scored, then who is next. */
function waveScreen(run, result = null, refreshOnly = false) {
  if (!refreshOnly) { stopSession(); G.client = newClient(); G.panelKey = ''; render(); ui.show(false); ui.setClock('', null); }
  const P = PERSONAS[run.persona], boss = isBossWave(run.wave), foeHp = foeHpFor(run.wave);
  const part = (label, v) => (v ? `<li><span>${label}</span><span>+${fmtScore(v)}</span></li>` : '');
  const done = result ? `<h3>${t('endless.cleared', { wave: result.wave })}${result.boss ? ' · BOSS ×' + ENDLESS.score.bossMultiplier : ''}</h3>
    <ol>${part(t("score.claim"), result.parts.claims)}${part(t("score.combo"), result.parts.combo)}${part(t("score.damage"), result.parts.damage)}${part(t("score.clearWave", { wave: result.wave }), result.parts.clear)}${part(t("score.hpLeft"), result.parts.health)}</ol>` : `<h3>${t('endless.goal')}</h3><p>${t('endless.rules', { heal: ENDLESS.healBetween, bossEvery: ENDLESS.bossEvery })}</p>`;
  bookScreen({ title: t('mode.endless'), backId: 'waveBack',
    note: !result ? '' : result.healed > 0 ? t('endless.healed', { hp: result.healed }) : t('endless.fullHp'),
    left: `<div class="scores"><span>${t('score.totalLabel')}</span><b>${fmtScore(run.score)}</b><span>${t('endless.yourHp', { hp: run.hp, maxHp: ENDLESS.playerHp })}</span>${done}</div>`,
    right: mageLeaf({ art: mageArt(run.persona), name: esc(P.name),
      text: `<em>${t('wave.number', { wave: run.wave })}${boss ? ' · BOSS' : ''} · ${t('lesson.hp', { hp: foeHp })}</em><p>${esc(P.blurb)}</p>`,
      foot: `<button type="button" class="tag big" id="waveGo">${t('endless.startWave', { wave: run.wave })}</button>` }) });
  $('waveGo').addEventListener('click', () => startWave(run));
  $('waveBack').addEventListener('click', () => { writeJson(ENDLESS_SAVE, saveOf(run, false)); lobby('', { screen: 'solo', tab: 'endless' }); });
  refreshView = () => waveScreen(run, result, true);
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
    showScreen(`<div class="go"><div class="go-text"><div class="eyebrow">${t("endless.cleared", { wave: solo.result.wave })}</div><h2 class="title win">${t("score.gained", { score: fmtScore(solo.result.gained) })} · ${t("score.total", { score: fmtScore(run.score) })}</h2></div>
      <div class="row go-actions"><button type="button" class="primary" id="waveNext">${t("endless.next")}</button></div></div>`, 'gameover');
    $('waveNext').addEventListener('click', () => waveScreen(run, solo.result));
    return;
  }
  const f = solo.final, how = c.endReason === 'surrender' ? t("end.surrender") : c.winner == null ? t("end.draw") : t("end.defeated");
  showScreen(`<div class="go"><div class="go-text"><div class="eyebrow">${t("endless.over", { how, wave: run.wave })}</div>
    <h2 class="title ${f.newBest ? 'win' : ''}">${t("score.points", { score: fmtScore(run.score) })}${f.newBest ? t("endless.recordTag") : ''}</h2>
    <p class="muted">${f.newBest ? t("endless.yourBest") : t("endless.bestText", { score: fmtScore(f.best.score), wave: f.best.wave })}</p></div>
    <div class="row go-actions"><button type="button" class="primary" id="endlessAgain">${t("endless.again")}</button><button type="button" id="toLobby">${t("menu.return")}</button></div></div>`, 'gameover');
  $('endlessAgain').addEventListener('click', () => { endlessNote = ''; waveScreen(newRun()); });
  $('toLobby').addEventListener('click', () => leave());
}

// ---------- host session ----------
// Before the first game both players confirm on this screen, which also teaches the basics: no clock runs until then.
// The Host owns the state ({ type: 'LOBBY', ready }); the Guest only says { t: 'LOBBY_READY' }.
function readyScreen() {
  const mine = G.lobbyReady[G.you], theirs = G.lobbyReady[1 - G.you];
  const status = (on, yes, no) => `<em class="${on ? 'yes' : ''}">${t(on ? yes : no)}</em>`;
  bookScreen({ title: t('ready.connected'), back: t('ready.leave'), backId: 'toLobby',
    left: mageLeaf({ art: mageArt(G.you === 0 ? 'red' : 'blue'), name: t(G.you === 0 ? 'ready.youRed' : 'ready.youBlue'),
      text: `<p>${t('ready.rule1', { memorize: TIMING.memorizeSeconds })}</p><p>${t('ready.rule2')}</p>`,
      foot: mine ? status(true, 'ready.done') : `<button type="button" class="tag big" id="readyGo">${t('ready.go')}</button>` }),
    right: mageLeaf({ art: mageArt(G.you === 0 ? 'blue' : 'red'), name: t('room.friend'), text: `<p>${t('ready.rule3')}</p>`,
      foot: status(theirs, 'ready.foeReady', 'ready.foeWaiting') }) });
  refreshView = readyScreen;
  $('readyGo')?.addEventListener('click', () => {
    if (G.role === 'host') lobbyReady(0);
    else { G.link.send({ t: 'LOBBY_READY' }); G.lobbyReady[1] = true; readyScreen(); }
  });
  $('toLobby').addEventListener('click', () => leave());
  if (!mine) $('readyGo').focus({ preventScroll: true });
}
/** Host only: mark a player ready, tell the Guest, and start once both are. */
function lobbyReady(who) {
  if (G.match || !G.lobbyReady || G.lobbyReady[who]) return;
  G.lobbyReady[who] = true;
  if (G.lobbyReady[0] && G.lobbyReady[1]) { G.lobbyReady = null; beginMatch(); return; }
  G.link.send({ type: 'LOBBY', ready: G.lobbyReady }); readyScreen();
}
function attachGuest(mode) {
  const link = G.link;
  G.stopTick?.(); G.stopTick = null; G.match = null;             // a friend coming back after an ended match starts afresh
  link.onMessage((m, isPing) => {
    if (isPing) { G.peerVis = m.vis || 'visible'; return; }
    if (m.t === 'LOBBY_READY') { lobbyReady(1); return; }
    if (!G.match) return;
    // The Guest only ever sends intentions. Everything is validated here; nothing it says about results is trusted.
    if (m.t === 'CLAIM_ATTEMPT' && typeof m.claimId === 'string' && typeof m.coordinate === 'string' && typeof m.answer === 'string' && m.claimId.length < 40) {
      G.match.claim({ who: 1, roundId: m.roundId, claimId: m.claimId, coordinate: m.coordinate.slice(0, 3), answer: m.answer.slice(0, 40) }, nowMs());
    } else if (m.t === 'READY') G.match.ready(1, m.roundId, nowMs());
    else if (m.t === 'CONSTELLATION_DONE') G.match.constellationDone({ who: 1, roundId: m.roundId, challengeId: String(m.challengeId) }, nowMs());
    else if (m.t === 'REQUEST_SNAPSHOT') G.match.resync(1);
    else if (m.t === 'SURRENDER') G.match.surrender(1);
  });
  link.onClose((reason) => {
    if (G.link !== link) return;                                 // we left on purpose
    if (!G.match) renderRoomWaiting(mode, () => t('room.guestLeft'));
    else if (G.client.phase === 'MATCH_END') refreshResult();
    else G.match.disconnect(1, linkLostDetail(reason));
  });
  setTimeout(() => {                                             // give the Guest a moment to attach its handlers
    if (link.closed || G.link !== link) return;
    resetLocal(); G.lobbyReady = [false, false];
    link.send({ type: 'LOBBY', ready: G.lobbyReady }); readyScreen();
  }, 300);
}
/** Start a fresh match (first game, or a rematch). Both clients are reset first so sequence numbers start over. */
function beginMatch() {
  if (G.link?.closed) return;                                    // nobody there to play with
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
    G.tally = { claims: 0, words: 0, misses: 0 };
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
  setPaused(false);
  G.stopTick?.(); G.stopTick = null; attempt++; setRoomParam(null);
  const { link, room } = G;
  G.link = G.room = null;                                        // first, so our own close is not taken for the other player leaving
  try { link?.close(); } catch { /* already closed */ }
  try { room?.close(); } catch { /* already closed */ }
  Object.assign(G, { role: null, you: 0, match: null, link: null, room: null, clock: null, readyFor: 0, solo: null, bot: null, practice: null, tally: null, lobbyReady: null });
  refreshMenuInfo(); ui.setScore(null);
}
/** Leave the match: reload the page (a clean slate) and come back to the menu it was started from. */
function leave(to = originOf()) {
  try { sessionStorage.setItem(BACK_KEY, JSON.stringify(to)); } catch { /* storage blocked: home screen it is */ }
  stopSession(); location.reload();
}
window.addEventListener('beforeunload', () => {
  const link = G.link; G.link = null;                            // first, so closing does not redraw this page (or drop ?room=)
  try { link?.close(); } catch { /* leaving anyway */ }
});
setInterval(tickClock, 100);

$('leave').addEventListener('click', () => leave());
$('surrender').addEventListener('click', () => {           // two clicks, like restart, so it is never an accident
  const b = $('surrender');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = t("surrender.confirm"); setTimeout(() => { delete b.dataset.armed; b.textContent = t("surrender"); }, 3000); return; }
  delete b.dataset.armed; b.textContent = t("surrender"); setMenu(false);
  if (G.role === 'host') G.match?.surrender(0); else G.link?.send({ t: 'SURRENDER' });
});
$('restart').addEventListener('click', () => {
  const b = $('restart');
  if (G.role !== 'host' || !G.match) { ui.toast(t("restart.hostOnly")); setMenu(false); return; }
  if (G.solo?.mode === 'endless') { ui.toast(t("restart.endlessBlocked")); setMenu(false); return; }
  if (b.dataset.armed) { delete b.dataset.armed; b.textContent = t("restart"); setMenu(false); beginMatch(); return; }
  b.dataset.armed = '1'; b.textContent = t("restart.confirm"); setTimeout(() => { delete b.dataset.armed; b.textContent = t("restart"); }, 3000);
});
$('animBtn').addEventListener('click', () => {
  const on = $('animBtn').getAttribute('aria-pressed') !== 'true';
  $('animBtn').setAttribute('aria-pressed', String(on)); ui.setStill(!on); if (stage) stage.setAnim(on); juice.refresh();
});

onLanguageChange(() => {
  const focusId = document.activeElement?.id;
  const values = ['roomCode', 'netMode'].map(id => ({ id, value: $(id)?.value, disabled: $(id)?.disabled }));
  const disabled = ['mkRoom', 'joinRoom', 'menuBack'].map(id => ({ id, value: $(id)?.disabled }));
  const armedNew = $('endlessNew')?.dataset.armed;
  const scrollTop = view.scrollTop;
  const refresh = refreshView;
  if (refresh) { relabelling = true; refresh(); relabelling = false; }
  else if (G.client.phase !== 'WAITING') { G.panelKey = ''; renderPanel(); }
  for (const saved of values) { const el = $(saved.id); if (el && saved.value !== undefined) { el.value = saved.value; el.disabled = saved.disabled; } }
  for (const saved of disabled) { const el = $(saved.id); if (el && saved.value !== undefined) el.disabled = saved.value; }
  view.scrollTop = scrollTop;
  if (!menu.hidden) menu.querySelector('[data-language-picker]')?.focus({ preventScroll: true });
  else if (focusId) $(focusId)?.focus({ preventScroll: true });
  else view.querySelector('[data-language-picker]')?.focus({ preventScroll: true });
  refreshMenuInfo(); refreshStageFailure();
  $('surrender').textContent = t($('surrender').dataset.armed ? 'surrender.confirm' : 'surrender');
  $('restart').textContent = t($('restart').dataset.armed ? 'restart.confirm' : 'restart');
  const next = $('endlessNew');
  if (next && armedNew) next.dataset.armed = armedNew;
  if (next?.dataset.armed) next.textContent = t('endless.confirmAbandon');
  syncHud(); tickClock();
  if (G.solo?.mode === 'endless') ui.setScore(endlessLabel(), G.solo.run.score);
});

if (params.get('room')) joinFromLink(parseInvite(params.get('room'))); else lobby();
/** Test stand-in for the WebGL stage (localhost ?fakestage): each combat event takes 600ms, then lands. */
function fakeStage() {
  let chain = Promise.resolve();
  return { queueRune(e, onImpact) { chain = chain.then(() => new Promise((r) => setTimeout(() => { onImpact(e); r(); }, 600))); return chain; },
    setShields() {}, setAnim() {}, setCalm() {}, setFoe() {}, secondForm() {}, reset() { chain = Promise.resolve(); } };
}
if (isLocalhost && params.has('fakestage')) stage = fakeStage();
else createBattleStage({ stage: $('stage'), canvas: $('gl'), overlay: $('fx'), juice })
  .then((s) => { stage = s; stage.setAnim($('animBtn').getAttribute('aria-pressed') === 'true'); stage.setCalm(boardInPlay()); stage.setSound?.((n) => sfx.play(n)); syncHud(); })
  .catch((e) => { stageFailure = e; $('stage').insertAdjacentHTML('beforeend', '<p class="fail" style="position:absolute;inset:auto 0 0 0;background:#000a"></p>'); refreshStageFailure(); });

// Test hook, only on localhost: lets automated checks read state and the answers the Host already holds.
if (isLocalhost && params.has('debug')) window.__rune = { G, sfx, answers: () => (G.match ? G.match.state.board.runes.map((r) => ({ ...r })) : []) };

