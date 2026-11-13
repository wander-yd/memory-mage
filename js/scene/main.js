// Scene preview: loads the scene + actor data, builds the draw list each frame.
import { createRenderer } from './renderer.js';
import { mountHud } from './hud.js';
import { loadCustomClip, clearCustomClip } from '../shared/store.js';
import { mountFullscreen } from '../shared/fullscreen.js';
import { loadSceneData, mountScenePicker, loadLayer, torchCalls, saveFps, clearFps, fx, saveFx, clearFx, flickVal, fogOf, sceneFx } from '../shared/scenes.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

async function boot() {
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
  const byId = Object.fromEntries(layers.map((l) => [l.id, l]));
  const custom = loadCustomClip();
  const jobs = [];
  for (const l of layers) {
    jobs.push(...loadLayer(R, l));
  }
  const L = scene.lights, tex = {};
  jobs.push(R.loadTexture(L.fireBaked).then((t) => { tex.fire = t; }), R.loadTexture(L.shieldBaked).then((t) => { tex.shield = t; }));
  for (const [name, clip] of Object.entries(actor.clips)) {
    jobs.push(R.loadTexture(clip.sheet, !!clip.pixel).then((t) => { clip.tex = t; }));
    if (clip.fx) jobs.push(R.loadTexture(clip.fx).then((t) => { clip.fxTex = t; }));
    clip.name = name;
  }
  if (custom) jobs.push(R.loadTexture(custom.dataUrl, true).then((t) => { custom.tex = t; }).catch(() => { custom.failed = true; }));
  try { await Promise.all(jobs); } catch (e) {
    stage.innerHTML = '<p class="fail">图层没有加载出来（' + e.message + '）。请刷新页面再试。</p>'; return;
  }

  // ---------- state ----------
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = { amp: 36, cur: [0, 0], target: [0, 0], sway: !reduce, anim: !reduce, lastInput: 0,
    fireT: 0, charge: 0, casting: false, released: false, castE: 0, flashT0: 0, flash: 0,
    useCustom: !!(custom && custom.tex), customScale: custom ? (custom.scale || 7) : 7 };
  const P = scene.projectile, idle = actor.clips.idle, cast = actor.clips.cast;
  const frameMs = 1000 / cast.fps;

  function customRect() {
    const s = S.customScale, [ax, ay] = custom.anchor;
    return [actor.foot[0] - ax * s, actor.foot[1] - ay * s, custom.frameW * s, custom.frameH * s];
  }

  // ---------- draw list ----------
  function draw() {
    const now = performance.now();
    S.flash = S.flashT0 ? Math.exp(-(now - S.flashT0) / 170) : 0;
    if (S.flash < 0.01) { S.flash = 0; S.flashT0 = 0; }
    const castVis = S.casting || S.fireT > 0.001;
    const fireVis = S.casting ? S.released : S.fireT > 0.001;
    const pulse = S.anim ? Math.sin(now * 0.0022) : 0;
    const calls = [];
    for (const l of layers) {
      if (!l.on) continue;
      if (l.actor) {
        if (!castVis && S.useCustom) {
          const n = custom.frames, f = S.anim ? Math.floor(now / 1000 * custom.fps) % n : 0;
          calls.push({ tex: custom.tex, depth: actor.depth, tint: scene.mages[0].tint, look: scene.mages[0].look, fog: fogOf(scene.mages[0].fog), sprite: { rect: customRect(), cols: custom.cols, rows: custom.rows, frame: f } });
        } else if (!castVis) {
          const f = S.anim ? Math.floor(now / 1000 * idle.fps) % idle.frames : 0;
          calls.push({ tex: idle.tex, depth: actor.depth, tint: scene.mages[0].tint, look: scene.mages[0].look, fog: fogOf(scene.mages[0].fog), sprite: { rect: idle.rect, cols: idle.cols, rows: idle.rows, frame: f } });
        } else {
          const f = S.casting ? Math.min(cast.frames - 1, Math.floor(S.castE / frameMs)) : cast.holdFrame;
          const sprite = { rect: cast.rect, cols: cast.cols, rows: cast.rows, frame: f };
          calls.push({ tex: cast.tex, depth: actor.depth, sprite, tint: scene.mages[0].tint, look: scene.mages[0].look, look: scene.mages[0].look, fog: fogOf(scene.mages[0].fog) });
          if (S.casting && cast.fxTex) calls.push({ tex: cast.fxTex, depth: actor.depth, sprite });
        }
        continue;
      }
      if (l.anim) { calls.push(...torchCalls(l, now, S.anim)); continue; }
      const c = { tex: l.tex, dep: l.depTex, depth: l.depth, margin: l.margin, add: l.add };
      if (l.sprite) c.sprite = { rect: l.sprite.rect, cols: l.sprite.cols, rows: l.sprite.rows, frame: S.anim ? Math.floor(now / 1000 * (l.sprite.fps || 8)) % l.sprite.frames : 0 };
      if (l.flicker && S.anim) c.alpha = 1 + l.flicker * flickVal(now);
      if (l.firelight) c.alpha = (c.alpha ?? 1) * fx.lightK;
      if (l.mage != null && scene.mages[l.mage].tint && !l.shadow) { c.tint = scene.mages[l.mage].tint; c.look = scene.mages[l.mage].look; }
      c.fog = fogOf(l.mage != null ? scene.mages[l.mage].fog : l.fog);
      if (l.bob && S.anim && Math.floor(now / l.bob.ms) % 2 === 1) c.bob = l.bob;
      if (l.pulse) { c.alpha = 1 + l.pulse * pulse + 0.9 * S.flash; c.burst = { amount: S.flash, at: P.impactAt }; }
      if (l.projectile) {
        c.depth = lerp(P.depthFrom, P.depthTo, S.fireT);
        c.shift = [S.fireT * P.travel[0], S.fireT * P.travel[1]];
        c.alpha = (fireVis ? 1 : 0) * (1 - sstep(0.93, 1, S.fireT)) * (1 + 0.6 * S.charge);
      }
      if (l.lit) {
        const fOn = byId.fire.on && castVis ? 1 : 0, lt = S.flash > 0 ? 1 : S.fireT;
        const chargeMul = S.casting && !S.released ? 1.4 * S.charge : 1 + 0.5 * S.charge + (S.anim ? 0.06 * Math.sin(now * 0.013) : 0);
        c.light = { fireTex: tex.fire, shieldTex: tex.shield,
          baked: fOn * (1 - sstep(0, 0.12, S.fireT)) * chargeMul,
          live: Math.max(fOn * sstep(0, 0.12, S.fireT) * (1 - sstep(0.93, 1, S.fireT)), S.flash),
          shield: byId.shield.on ? 1 + 0.15 * pulse + 1.5 * S.flash : 0,
          mul: 1 + 2.5 * S.flash, at: [lerp(L.fireFrom[0], L.fireTo[0], lt), lerp(L.fireFrom[1], L.fireTo[1], lt)],
          color: L.fireColor, floorTop: L.floorTop };
      }
      calls.push(c);
    }
    R.render({ off: [S.cur[0] * S.amp, S.cur[1] * S.amp * 0.4], time: now / 1000, anim: S.anim, flick: S.anim ? flickVal(now) : 0 }, calls);
  }

  function tick(t) {
    if (S.sway && t - S.lastInput > 1800) { S.target = [Math.sin(t / 1700) * 0.9, Math.sin(t / 2600) * 0.6]; }
    const dx = S.target[0] - S.cur[0], dy = S.target[1] - S.cur[1], moved = Math.abs(dx) + Math.abs(dy) > 0.0005;
    if (moved) { S.cur[0] += dx * 0.08; S.cur[1] += dy * 0.08; }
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
        S.released = true; const k = Math.min(1, (e - REL) / P.flightMs);
        S.charge = 1 - k; S.fireT = k * k * 0.3 + k * 0.7;
        if (k >= 1 && !hit) { hit = true; S.flashT0 = now; }
      }
      $('fireT').value = Math.round(S.fireT * 100); draw();
      if (e < END) requestAnimationFrame(step);
      else { S.fireT = 0; S.charge = 0; S.casting = false; S.released = false; $('fireT').value = 0; draw(); }
    })(t0);
  }

  // ---------- controls ----------
  function point(e) {
    const r = stage.getBoundingClientRect();
    S.target = [clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1), clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1)];
    S.lastInput = performance.now(); $('hint').classList.add('gone');
  }
  stage.addEventListener('pointermove', point); stage.addEventListener('pointerdown', point);
  const press = (id, key) => { const b = $(id); b.setAttribute('aria-pressed', String(S[key]));
    b.addEventListener('click', () => { S[key] = !S[key]; b.setAttribute('aria-pressed', String(S[key])); S.lastInput = 0; draw(); }); };
  press('sway', 'sway'); press('animBtn', 'anim');
  $('center').addEventListener('click', () => { S.sway = false; $('sway').setAttribute('aria-pressed', 'false'); S.target = [0, 0]; });
  $('amp').addEventListener('input', () => { S.amp = +$('amp').value; $('ampOut').textContent = S.amp + ' px'; draw(); });
  S.amp = +$('amp').value; $('ampOut').textContent = S.amp + ' px';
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
      const set = (v) => { l.anim.fps = v; input.value = v; out.textContent = v + ' 帧/秒'; saveFps(l.id, v); };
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
      input.addEventListener('input', () => { saveFx(key, +input.value); out.textContent = (+input.value).toFixed(2) + '×'; draw(); });
      $('fpsRows').appendChild(lab);
      return () => { input.value = sceneFx[key]; out.textContent = sceneFx[key].toFixed(2) + '×'; };
    });
    if (!inputs.length) $('fpsLink').closest('label').hidden = true;
    $('fpsReset').addEventListener('click', () => { inputs.forEach((x) => x.reset()); clearFps(); clearFx(); fxSliders.forEach((r) => r()); draw(); });
  }

  wireHud(mountHud($('hud')));
  draw(); requestAnimationFrame(tick);
}

boot().catch((e) => { document.getElementById('stage').innerHTML = '<p class="fail">加载失败：' + e.message + '</p>'; });

// The preview page binds the HUD to the form under the scene.
function wireHud(hud) {
  const $ = (id) => document.getElementById(id);
  const int = (id, lo, hi) => Math.max(lo, Math.min(hi, parseInt($(id).value, 10) || lo));
  const sync = () => {
    ['A', 'B'].forEach((p, i) => { hud.setHp(i, int('hp' + p, 0, 100)); hud.setName(i, $('name' + p).value); });
    hud.setRound('ROUND ' + int('roundN', 1, 99)); hud.setBudget(int('budgetN', 1, 999));
  };
  ['nameA', 'hpA', 'nameB', 'hpB', 'roundN', 'budgetN'].forEach((id) => $(id).addEventListener('input', sync));
  hud.cards.forEach((c) => c.addEventListener('click', () => {
    const was = c.getAttribute('aria-pressed') === 'true';
    hud.cards.forEach((o) => o.setAttribute('aria-pressed', 'false'));
    c.setAttribute('aria-pressed', String(!was));
    $('picked').textContent = was ? '技能卡可以直接在画面里点选。还没有选技能。' : '已选技能：' + c.dataset.spell + '。再点一次取消。';
  }));
  sync();
}
