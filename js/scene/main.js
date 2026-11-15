import { motion, saveMotion, motionOffset, stepMotion } from '../shared/motion.js';
// Scene preview: loads the scene + actor data, builds the draw list each frame.
import { createRenderer } from './renderer.js';
import { mountHud } from './hud.js';
import { mountRuneUi } from '../rune/ui.js';
import { generateBoard } from '../rune/board.js';
import { createSfx } from '../shared/sfx.js';
import { SOUNDS, SFX_GROUPS, TUNE_RANGE } from '../shared/sfxSounds.js';

const sfx = createSfx();   // the same sounds as the battle page; tuning made here is used there too
import { loadCustomClip, clearCustomClip } from '../shared/store.js';
import { mountFullscreen } from '../shared/fullscreen.js';
import { loadSceneData, mountScenePicker, currentSceneId } from '../shared/scenes.js';
import { fx, sceneFx, saveFx, clearFx, saveFps, clearFps, flickVal } from '../shared/fx.js';
import { loadSceneTextures, torchCalls, layerCall, mageLook, spriteOf, loopFrame, pointerTarget } from '../shared/sceneDraw.js';
import { $, clamp, lerp, sstep, esc } from '../shared/util.js';

async function boot() {
  // Bind immediately: choices made while images load remain authoritative.
  const startup = { sway: true, anim: true };
  let requestDraw = () => {};
  for (const [id, key] of [['sway', 'sway'], ['animBtn', 'anim']]) {
    const button = $(id);
    button.setAttribute('aria-pressed', String(startup[key]));
    button.addEventListener('click', () => {
      startup[key] = !startup[key];
      button.setAttribute('aria-pressed', String(startup[key]));
      startup.lastInput = 0;
      requestDraw();
    });
  }
  mountScenePicker($('scenePick'));
  mountFullscreen($('fsbox'), $('fsBtn'));
  const { scene, actor } = await loadSceneData();
  const stage = $('stage'), canvas = $('gl');
  [canvas.width, canvas.height] = scene.size;
  const R = createRenderer(canvas, scene);
  if (!R) { stage.innerHTML = '<p class="fail">这个浏览器不支持 WebGL，无法显示预览。</p>'; return; }
  const [W] = scene.size;

  // ---------- load everything ----------
  const layers = scene.layers.map((l) => ({ ...l, on: true }));
  const fireLayer = layers.find((l) => l.projectile), shieldLayer = layers.find((l) => l.shield);
  const custom = loadCustomClip();
  const L = scene.lights;
  let tex;
  try {
    [tex] = await Promise.all([
      loadSceneTextures(R, scene, layers, actor),
      custom ? R.loadTexture(custom.dataUrl, true).then((t) => { custom.tex = t; }).catch(() => { custom.failed = true; }) : null,
    ]);
  } catch (e) {
    stage.innerHTML = '<p class="fail">图层没有加载出来（' + esc(e.message) + '）。请刷新页面再试。</p>'; return;
  }

  // ---------- state ----------
  const S = Object.assign(startup, { cur: [0, 0], target: [0, 0], lastInput: 0,
    fireT: 0, charge: 0, casting: false, released: false, castE: 0, flashT0: 0, flash: 0,
    useCustom: !!(custom && custom.tex), customScale: custom ? (custom.scale || 7) : 7 });
  const P = scene.projectile, idle = actor.clips.idle, cast = actor.clips.cast;
  const frameMs = 1000 / cast.fps;

  function customRect() {
    const s = S.customScale, [ax, ay] = custom.anchor;
    return [actor.foot[0] - ax * s, actor.foot[1] - ay * s, custom.frameW * s, custom.frameH * s];
  }

  // ---------- draw list ----------
  // Floor light for this frame: baked fire glow while charging, a live glow following the fireball, shield glow.
  function floorLight(now, castVis, pulse) {
    const fOn = fireLayer && fireLayer.on && castVis ? 1 : 0, lt = S.flash > 0 ? 1 : S.fireT;
    const chargeMul = S.casting && !S.released ? 1.4 * S.charge : 1 + 0.5 * S.charge + (S.anim ? 0.06 * Math.sin(now * 0.013) : 0);
    return { fireTex: tex.fire, shieldTex: tex.shield,
      baked: fOn * (1 - sstep(0, 0.12, S.fireT)) * chargeMul,
      live: Math.max(fOn * sstep(0, 0.12, S.fireT) * (1 - sstep(0.93, 1, S.fireT)), S.flash),
      shield: shieldLayer && shieldLayer.on ? 1 + 0.15 * pulse + 1.5 * S.flash : 0,
      mul: 1 + 2.5 * S.flash, at: [lerp(L.fireFrom[0], L.fireTo[0], lt), lerp(L.fireFrom[1], L.fireTo[1], lt)],
      color: L.fireColor, floorTop: L.floorTop };
  }
  function actorCalls(now, castVis) {
    const look = mageLook(scene, 0), depth = actor.depth;
    if (!castVis && S.useCustom) {
      return [{ tex: custom.tex, depth, ...look, sprite: { rect: customRect(), cols: custom.cols, rows: custom.rows, frame: loopFrame(custom, now, S.anim, custom.fps) } }];
    }
    if (!castVis) return [{ tex: idle.tex, depth, ...look, sprite: spriteOf(idle, loopFrame(idle, now, S.anim)) }];
    const sprite = spriteOf(cast, S.casting ? Math.min(cast.frames - 1, Math.floor(S.castE / frameMs)) : cast.holdFrame);
    const out = [{ tex: cast.tex, depth, sprite, ...look }];
    if (S.casting && cast.fxTex) out.push({ tex: cast.fxTex, depth, sprite });
    return out;
  }
  function draw() {
    const now = performance.now();
    S.flash = S.flashT0 ? Math.exp(-(now - S.flashT0) / 170) : 0;
    if (S.flash < 0.01) { S.flash = 0; S.flashT0 = 0; }
    const castVis = S.casting || S.fireT > 0.001;
    const fireVis = S.casting ? S.released : S.fireT > 0.001;
    const pulse = S.anim ? Math.sin(now * 0.0022) : 0;
    const light = floorLight(now, castVis, pulse);
    const calls = [];
    for (const l of layers) {
      if (!l.on) continue;
      if (l.actor) { calls.push(...actorCalls(now, castVis)); continue; }
      if (l.anim) { calls.push(...torchCalls(l, now, S.anim)); continue; }
      const c = layerCall(scene, l, now, S.anim, light);
      if (l.pulse) { c.alpha = 1 + l.pulse * pulse + 0.9 * S.flash; c.burst = { amount: S.flash, at: P.impactAt }; }
      if (l.projectile) {
        c.depth = lerp(P.depthFrom, P.depthTo, S.fireT);
        c.shift = [S.fireT * P.travel[0], S.fireT * P.travel[1]];
        c.alpha = (fireVis ? 1 : 0) * (1 - sstep(0.93, 1, S.fireT)) * (1 + 0.6 * S.charge);
      }
      calls.push(c);
    }
    R.render({ off: S.cur, time: now / 1000, anim: S.anim, flick: S.anim ? flickVal(now) : 0 }, calls);
  }

  function tick(t) {
    const automatic = S.sway && t - S.lastInput > 1800;
    const target = automatic ? [Math.sin(t / 1700) * 0.9, Math.sin(t / 2600) * 0.6] : S.target;
    const offset = motionOffset(target, automatic);
    const moved = Math.abs(offset[0] - S.cur[0]) + Math.abs(offset[1] - S.cur[1]) > 0.0005;
    if (moved) stepMotion(S.cur, offset, 0.08);
    if (moved || S.anim) draw();
    requestAnimationFrame(tick);
  }

  // ---------- cast sequence, driven by the clip's beats ----------
  function castSpell() {
    if (S.casting) return;
    S.casting = true; S.released = false;
    const t0 = performance.now(), B = cast.beats, REL = B.release * frameMs, END = cast.frames * frameMs + 250;
    let hit = false;
    (function step(now) {
      const e = now - t0; S.castE = e;
      if (e < REL) { S.fireT = 0; S.charge = clamp((e / frameMs - B.chargeFrom) / (B.chargeTo - B.chargeFrom), 0, 1); }
      else {
        if (!S.released) sfx.play('fireCast');
        S.released = true; const k = Math.min(1, (e - REL) / P.flightMs);
        S.charge = 1 - k; S.fireT = k * k * 0.3 + k * 0.7;
        if (k >= 1 && !hit) { hit = true; S.flashT0 = now; sfx.play('fireHit', { power: 14 }); }
      }
      $('fireT').value = Math.round(S.fireT * 100); draw();
      if (e < END) requestAnimationFrame(step);
      else { S.fireT = 0; S.charge = 0; S.casting = false; S.released = false; $('fireT').value = 0; draw(); }
    })(t0);
  }

  // ---------- controls ----------
  function point(e) {
    S.target = pointerTarget(stage, e);
    S.lastInput = performance.now(); $('hint').classList.add('gone');
  }
  stage.addEventListener('pointermove', point); stage.addEventListener('pointerdown', point);
  $('center').addEventListener('click', () => { S.sway = false; $('sway').setAttribute('aria-pressed', 'false'); S.target = [0, 0]; });
  for (const [id, name] of [['amp', 'manual'], ['autoAmp', 'auto']]) {
    const input = $(id), out = $(id + 'Out');
    input.value = motion[name]; out.textContent = motion[name] + ' px';
    input.addEventListener('input', () => {
      saveMotion(name, +input.value); out.textContent = motion[name] + ' px';
    });
  }
  $('fireT').addEventListener('input', () => { if (!S.casting) { S.fireT = +$('fireT').value / 100; draw(); } });
  $('cast').addEventListener('click', castSpell);

  // custom sheet sent over from the converter
  const box = $('customBox');
  if (custom && custom.tex) {
    box.hidden = false;
    $('customName').textContent = `${custom.name}（${custom.frames} 帧，${custom.frameW}×${custom.frameH}，${custom.fps} 帧/秒）`;
    $('customScale').value = S.customScale; $('customScaleOut').textContent = S.customScale + '×';
    $('customScale').addEventListener('input', () => { S.customScale = +$('customScale').value; $('customScaleOut').textContent = S.customScale + '×'; draw(); });
    $('customUse').checked = true;
    $('customUse').addEventListener('change', () => { S.useCustom = $('customUse').checked; draw(); });
    $('customClear').addEventListener('click', () => { clearCustomClip(); S.useCustom = false; box.hidden = true; draw(); });
  }

  // layer table
  const rows = $('rows');
  for (const l of layers) {
    const tr = document.createElement('tr');
    const depth = l.actor ? actor.depth.toFixed(2) : l.depthMap ? '0.09 – 1.00（深度图）' : l.projectile ? `${P.depthFrom} → ${P.depthTo}` : l.depth.toFixed(2);
    const w = Math.round((l.actor ? actor.depth : l.depthMap ? 0.5 : l.projectile ? P.depthFrom : l.depth) * 90) + 2;
    const file = l.actor ? [...new Set(Object.values(actor.clips).map((c) => c.sheet.split('/').pop()))].join(' + ') : (l.file || l.anim.sheet).split('/').pop();
    tr.innerHTML = `<td><input type="checkbox" id="on-${l.id}" checked aria-label="显示 ${l.name}"></td><td>${l.name}</td>` +
      `<td class="file">${file}</td><td class="num"><span class="bar" style="width:${w}px"></span>${depth}</td>`;
    tr.querySelector('input').addEventListener('change', (e) => { l.on = e.target.checked; draw(); });
    rows.appendChild(tr);
  }
  const hudRow = document.createElement('tr');
  hudRow.innerHTML = '<td><input type="checkbox" id="on-hud" checked aria-label="显示界面"></td><td>界面（固定，文字可改）</td><td class="file">网页元素 + icons/*.png</td><td class="num">不移动</td>';
  hudRow.querySelector('input').addEventListener('change', (e) => { $('hud').hidden = !e.target.checked; });
  rows.appendChild(hudRow);

  // animation speed sliders, one per animated layer
  const animLayers = layers.filter((l) => l.anim);
  if (animLayers.length) {
    $('animBox').hidden = false;
    const inputs = animLayers.filter((l) => l.anim.frames > 1).map((l) => {   // a single still sprite has no speed to set
      const lab = document.createElement('label'); lab.className = 'ctl';
      lab.innerHTML = `${l.name}<input type="range" min="1" max="24" step="1" value="${l.anim.fps}" aria-label="${l.name} 帧率"><output class="num">${l.anim.fps} 帧/秒</output>`;
      const input = lab.querySelector('input'), out = lab.querySelector('output');
      const set = (v) => { l.anim.fps = v; input.value = v; out.textContent = v + ' 帧/秒'; saveFps(currentSceneId(), l.id, v); };
      input.addEventListener('input', () => {
        const v = +input.value;
        if ($('fpsLink').checked) inputs.forEach((x) => x.set(v)); else set(v);
        draw();
      });
      $('fpsRows').appendChild(lab);
      return { set, reset: () => { set(l.anim.defaultFps); } };
    });
    const fxSliders = [['lightK', '火光强度', 0, 2, 0.05], ['fogK', '雾的浓度', 0, 2, 0.05], ['flickSpeed', '闪烁速度', 0.2, 3, 0.05]].map(([key, label, lo, hi, step]) => {
      const lab = document.createElement('label'); lab.className = 'ctl';
      lab.innerHTML = `${label}<input type="range" min="${lo}" max="${hi}" step="${step}" value="${fx[key]}" aria-label="${label}"><output class="num">${fx[key].toFixed(2)}×</output>`;
      const input = lab.querySelector('input'), out = lab.querySelector('output');
      input.addEventListener('input', () => { saveFx(currentSceneId(), key, +input.value); out.textContent = (+input.value).toFixed(2) + '×'; draw(); });
      $('fpsRows').appendChild(lab);
      return () => { input.value = sceneFx[key]; out.textContent = sceneFx[key].toFixed(2) + '×'; };
    });
    if (!inputs.length) $('fpsLink').closest('label').hidden = true;
    $('fpsReset').addEventListener('click', () => { inputs.forEach((x) => x.reset()); clearFps(currentSceneId()); clearFx(currentSceneId()); fxSliders.forEach((r) => r()); draw(); });
  }

  requestDraw = draw;
  wireHud(mountHud($('hud')));
  wireRunes();
  wireSfx();
  draw(); requestAnimationFrame(tick);
}

boot().catch((e) => { $('stage').innerHTML = '<p class="fail">加载失败：' + esc(e.message) + '</p>'; });

// The preview page binds the HUD to the form under the scene.
function wireHud(hud) {
  const int = (id, lo, hi) => Math.max(lo, Math.min(hi, parseInt($(id).value, 10) || lo));
  const sync = () => {
    ['A', 'B'].forEach((p, i) => { hud.setHp(i, int('hp' + p, 0, 100)); hud.setName(i, $('name' + p).value); });
    hud.setRound('ROUND ' + int('roundN', 1, 99));
  };
  ['nameA', 'hpA', 'nameB', 'hpB', 'roundN'].forEach((id) => $(id).addEventListener('input', sync));
  sync();
}

// A look-only rune board, drawn by the same UI as the battle page, so the preview shows what a match looks like.
function wireRunes() {
  const ui = mountRuneUi($('runeLayer'), { canAct: () => false, onType() {}, onConstellationDone() {} });
  let seed = 1;
  const show = () => {
    const view = $('boardView').value, board = generateBoard(seed, 3);
    if (view === 'off') { ui.show(false); ui.setClock('', null); ui.setBadges({ players: [{}, {}] }); return; }
    const recall = view === 'recall';
    // Recall: about a third of the runes already claimed (both sides), the rest face-down.
    const runes = board.runes.map((r, i) => {
      const claimedBy = recall && i % 3 === 0 ? (i % 2 ? 'player1' : 'player2') : null;
      return recall && !claimedBy ? { ...r, value: undefined, claimedBy } : { ...r, claimedBy };
    });
    ui.render({ phase: recall ? 'RECALLING' : 'MEMORIZING', board: { runes }, challenge: null });
    ui.show(true);
    ui.setClock(recall ? '回忆' : '记忆', recall ? 9 : 12, false);
    ui.setBadges(recall ? { players: [{ shield: 6, spade: 1.6 }, { shield: 3 }] } : { players: [{}, {}] });
  };
  $('boardView').addEventListener('change', show);
  $('newBoard').addEventListener('click', () => { seed++; show(); });
  show();
}



// ---------- sound effects: listen, tune, reset ----------
const TUNE_NAMES = { pitch: '音高', length: '长短', volume: '音量' };
/** A short tour of one round, to hear the sounds together at game pace. [ms, sound, options] */
const DEMO = [[0, 'countdown'], [1000, 'countdown'], [2000, 'countdown'], [3000, 'go'], [3300, 'memorize'], [5200, 'recall'],
  [6000, 'claim', { kind: 'word' }], [6200, 'fireCast'], [6650, 'fireHit', { power: 14 }], [7300, 'claim', { kind: 'number', foe: true }],
  [7500, 'shieldUp'], [8200, 'claim', { kind: 'poker' }], [8400, 'heal'], [9000, 'wrong'], [9700, 'claim', { kind: 'poker', foe: true }],
  [9900, 'club'], [10300, 'sealed'], ...[0, 1, 2, 3, 4, 5].map((i) => [10900 + i * 280, 'star', { i }]), [12700, 'unsealed'],
  [13300, 'claim', { kind: 'poker' }], [13500, 'spade'], [14200, 'claim', { kind: 'word' }], [14400, 'fireCast'], [14850, 'fireHit', { power: 30 }],
  [15400, 'tick'], [16400, 'tick'], [17400, 'tick'], [17900, 'claim', { kind: 'poker' }], [18100, 'diamond'], [18800, 'shieldBlock'],
  [19400, 'ko'], [20400, 'win']];

function wireSfx() {
  const box = $('sfxBox'); if (!box) return;
  const opts = {};                                             // current option values per sound, for the listen buttons
  const control = (name, o) => {
    opts[name][o.key] = o.choices ? o.choices[0][0] : o.flag ? false : o.value;
    if (o.choices) return `<label class="ctl">${esc(o.label)}<select data-opt="${name}:${o.key}" style="width:auto">${o.choices.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></label>`;
    if (o.flag) return `<label class="c"><input type="checkbox" data-opt="${name}:${o.key}">${esc(o.label)}</label>`;
    return `<label class="ctl">${esc(o.label)}<input type="range" data-opt="${name}:${o.key}" min="${o.min}" max="${o.max}" step="${o.step}" value="${o.value}"><output>${o.value}</output></label>`;
  };
  const row = (name) => {
    const s = SOUNDS[name]; opts[name] = {};
    const sliders = Object.keys(TUNE_NAMES).map((k) => { const [lo, hi, st] = TUNE_RANGE[k];
      return `<label class="ctl">${TUNE_NAMES[k]}<input type="range" data-tune="${name}:${k}" min="${lo}" max="${hi}" step="${st}"><output></output></label>`; }).join('');
    return `<div class="sfx-row" data-name="${name}">
      <button type="button" data-play="${name}">▶ ${esc(s.label)}</button>${(s.options || []).map((o) => control(name, o)).join('')}
      <span class="sfx-changed small" hidden>已调整</span>
      <details><summary>调整</summary><div class="row">${sliders}<button type="button" data-reset="${name}">重置这个音效</button></div></details></div>`;
  };
  box.querySelector('.sfx-list').innerHTML = SFX_GROUPS.map(([g, title]) =>
    `<h3>${esc(title)}</h3>${Object.keys(SOUNDS).filter((n) => SOUNDS[n].group === g).map(row).join('')}`).join('');

  const fmt = (v) => '×' + Number(v).toFixed(2);
  const paint = () => {
    box.querySelectorAll('[data-tune]').forEach((r) => { const [n, k] = r.dataset.tune.split(':'); r.value = sfx.tune.get(n)[k]; r.nextElementSibling.textContent = fmt(r.value); });
    box.querySelectorAll('.sfx-row').forEach((r) => { r.querySelector('.sfx-changed').hidden = !sfx.tune.isChanged(r.dataset.name); });
    const st = sfx.state;
    $('sfxOn').setAttribute('aria-pressed', String(st.on)); $('sfxOn').textContent = st.on ? '音效：开' : '音效：关';
    $('sfxVol').value = Math.round(st.volume * 100);
    $('sfxResetAll').disabled = !st.tuned.length; $('sfxTunedCount').textContent = st.tuned.length ? `已调整 ${st.tuned.length} 个音效` : '全部是默认值';
  };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.play) sfx.play(b.dataset.play, opts[b.dataset.play], { test: true });
    if (b.dataset.reset) { sfx.tune.reset(b.dataset.reset); sfx.play(b.dataset.reset, opts[b.dataset.reset], { test: true }); }
  });
  box.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.opt) {
      const [n, k] = t.dataset.opt.split(':');
      opts[n][k] = t.type === 'checkbox' ? t.checked : t.type === 'range' ? Number(t.value) : t.value;
      if (t.type === 'range') t.nextElementSibling.textContent = t.value;
    }
    if (t.dataset.tune) { const [n, k] = t.dataset.tune.split(':'); sfx.tune.set(n, k, t.value); }
  });
  // Hear a slider's result when you let go of it (not on every step while dragging).
  box.addEventListener('change', (e) => {
    const t = e.target, key = t.dataset.tune || (t.dataset.opt && t.type !== 'checkbox' ? t.dataset.opt : null);
    if (key) { const n = key.split(':')[0]; sfx.play(n, opts[n], { test: true }); }
  });

  $('sfxOn').addEventListener('click', () => sfx.toggle());
  $('sfxVol').addEventListener('input', (e) => sfx.setVolume(e.target.value / 100));
  // Reset all: a second click within 3 s confirms (no browser dialog).
  let armed = 0;
  $('sfxResetAll').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (Date.now() - armed > 3000) { armed = Date.now(); b.textContent = '再点一次确认'; setTimeout(() => { b.textContent = '全部重置'; }, 3000); return; }
    armed = 0; b.textContent = '全部重置'; sfx.tune.resetAll();
  });
  $('sfxCopy').addEventListener('click', async () => {
    const text = sfx.tune.exportText(), out = $('sfxExport');
    out.value = text; out.hidden = false; out.select();
    try { await navigator.clipboard.writeText(text); $('sfxCopy').textContent = '已复制'; } catch { $('sfxCopy').textContent = '已选中，请按 Ctrl+C 复制'; }
    setTimeout(() => { $('sfxCopy').textContent = '复制数值'; }, 2500);
  });
  let timers = [];
  $('sfxDemo').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (timers.length) { timers.forEach(clearTimeout); timers = []; b.textContent = '连续播放一回合'; return; }
    timers = DEMO.map(([ms, n, o]) => setTimeout(() => sfx.play(n, o || {}, { test: true }), ms));
    timers.push(setTimeout(() => { timers = []; b.textContent = '连续播放一回合'; }, DEMO.at(-1)[0] + 1500));
    b.textContent = '停止';
  });
  sfx.onChange(paint);
}
