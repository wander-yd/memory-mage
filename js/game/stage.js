import { t as tr, localizedError } from '../shared/i18n.js';
import { motionOffset, stepMotion } from '../shared/motion.js';
// Battle stage: draws the arena and plays back the event list produced by rules.resolveRound.
// Either mage can cast a fireball, raise a shield, take a hit or fall. Mage 0 is the red mage, mage 1 the blue one.
import { createRenderer } from '../scene/renderer.js';
import { loadSceneData } from '../shared/scenes.js';
import { flickVal } from '../shared/fx.js';
import { loadSceneTextures, torchCalls, layerCall, mageLook, spriteOf, loopFrame, pointerTarget } from '../shared/sceneDraw.js';
import { clamp, lerp, ease, wait } from '../shared/util.js';
import { SPARKS } from './juice.js';
import { SPELLS, MOVES, GREEN, moveFrame, shieldRing, blockRing, healing } from './spells.js';

const RAGE = ['#ffd0c0', '#ff3b3b', '#7a1024'];               // the boss's second form
const DUST = ['#8a7a94', '#5a4c68', '#40344a'];

export async function createBattleStage({ stage, canvas, overlay, juice = null }) {
  const { scene, actor } = await loadSceneData();
  [canvas.width, canvas.height] = scene.size; [overlay.width, overlay.height] = scene.size;
  const R = createRenderer(canvas, scene);
  if (!R) throw localizedError("scene.noWebGL");
  const [W, H] = scene.size, M = scene.mages, ctx = overlay.getContext('2d');
  const idle = actor.clips.idle, cast = actor.clips.cast;
  const lively = () => S.anim && !!juice?.lively();            // shaking, sparks and the like; never needed to follow the fight
  const redStill = cast.cols * cast.rows === 1;                // one drawing for the whole spell: nothing to wait for
  const UNIT = 1440 / scene.size[0];                           // scene pixels → juice units
  const near = (who) => (who === 0 ? juice.behind : juice);     // the red mage stands behind the rune board
  const front = (p, d) => toScreen(p, d).map((v) => v * UNIT);
  const shieldLayer = scene.layers.find((l) => l.shield), fireLayer = scene.layers.find((l) => l.projectile);
  const tex = await loadSceneTextures(R, scene, scene.layers, actor);

  const foeLayer = scene.layers.find((l) => l.mage === 1 && l.sprite), foeTex = foeLayer?.tex;   // only the sprite scene can recolour its opponent
  let foeAsk = 0, second = null, wantSecond = false;           // second: the boss's other form, ready before it is needed
  // The mages' moves: one sheet each, fetched after the scene is up. Until then, and whenever nothing should move, the still sprites do.
  const moves = [actor.moves, foeLayer?.moves], movesTex = [null, null];
  const loadMoves = (who, url) => R.loadTexture(url, true).catch(() => null);
  moves.forEach((m, who) => { if (m) loadMoves(who, m.sheet).then((t) => { movesTex[who] ??= t; }); });
  let spell = null;                                            // how the opponent casts; null = the fireball

  const S = {
    cur: [0, 0], target: [0, 0], anim: true, lastInput: performance.now(),
    calm: false,               // rune board on screen: no idle sway, the camera only follows the pointer
    shield: [0, 0],            // 0..1 visibility of each mage's shield
    shieldHit: [0, 0],         // flash when a shield blocks
    hit: [0, 0],               // white flash on a mage
    ko: [0, 0],                // 0..1 fall
    redCastT0: 0,              // red mage cast clip start (0 = idle)
    charge: [0, 0],            // glow at the casting hand
    ball: null,                // { who, k } fireball in flight
    floaters: [],              // floating text
    bolts: [],                 // lightning strikes
    flashes: [],               // impact bursts
    sparks: [],                // healing particles
    push: [[0, 0], [0, 0]],    // each mage's recoil, in scene pixels
    act: [null, null],         // the clip each mage is playing (see spells.js); null = idle
    frozen: [false, false],    // held in ice for a moment
    shake: 0,                  // 1..0 after a hit
    embers: [], nextEmber: 0,  // from the fires, behind the board
  };

  // ---------- screen mapping for the 2D overlay (same parallax as the shader) ----------
  const jolt = (now) => (S.shake > 0 ? [Math.sin(now * 0.09) * 26 * S.shake, Math.cos(now * 0.13) * 16 * S.shake] : [0, 0]);
  let offNow = [0, 0];                                        // set once a frame, so every layer shakes together
  const offPx = () => offNow;
  const toScreen = ([x, y], d) => {
    const o = offPx();
    return [((x - o[0] * d) - W / 2) * scene.zoom + W / 2, ((y - o[1] * d) - H / 2) * scene.zoom + H / 2];
  };

  // ---------- moves ----------
  const moving = (who) => !!movesTex[who] && lively();
  /** Play a clip once, then go back to idle. hold: stay on its last frame. */
  function act(who, clip, { fps, from = 0, hold = false } = {}) { if (moves[who]) S.act[who] = { clip, t0: performance.now(), fps, from, hold }; }
  /** The mage's own sprite replaced by the frame it is on now. */
  function moved(call, who, now) {
    const { cell, done } = moveFrame(S.act[who], now);
    if (done) S.act[who] = null;
    Object.assign(call, { tex: movesTex[who], sprite: { rect: moves[who].rect, cols: MOVES.cols, rows: MOVES.rows, frame: cell }, bob: null });
    if (S.frozen[who]) Object.assign(call, { tint: [0.85, 1.35, 2], look: { ...call.look, sat: 0 }, whiten: Math.max(0.12, call.whiten || 0) });
    return call;
  }

  // ---------- fireball path ----------
  function ballPose(b) {
    const from = b.from || M[b.who].hand, to = M[1 - b.who].chest, k = ease(b.k);
    const center = [lerp(from[0], to[0], k), lerp(from[1], to[1], k) - Math.sin(Math.PI * k) * 40];
    const scale = lerp(M[b.who].ball, M[1 - b.who].ball, k);
    const depth = lerp(M[b.who].depth, M[1 - b.who].depth, k);
    const floor = [lerp(M[b.who].floor[0], M[1 - b.who].floor[0], k), lerp(M[b.who].floor[1], M[1 - b.who].floor[1], k)];
    return { center, scale, depth, floor };
  }

  // ---------- one frame ----------
  function draw() {
    const now = performance.now(), calls = [], P = scene.projectile.pivot, j = jolt(now);
    offNow = [S.cur[0] + j[0], S.cur[1] + j[1]];
    const pulse = S.anim ? Math.sin(now * 0.0022) : 0;
    const redCasting = S.redCastT0 > 0;
    const pose = S.ball ? ballPose(S.ball) : null;

    const shieldCall = (who) => {
      if (!shieldLayer || S.shield[who] <= 0.01) return;
      const sh = scene.shield, foot = M[who].foot, s = sh.scale[who];
      calls.push({ tex: shieldLayer.tex, depth: M[who].depth, pivot: sh.pivot, scale: s,
        shift: [foot[0] - sh.pivot[0], foot[1] - sh.pivot[1]], alpha: S.shield[who] * (1 + 0.07 * pulse + 1.2 * S.shieldHit[who]) });
    };
    const lies = (who) => moving(who) && S.act[who]?.clip === 'fall';   // on the ground instead of faded
    const mageAlpha = (who) => (lies(who) ? 1 : 1 - (S.gone === who ? 1 : 0.55) * S.ko[who]);
    const mageShift = (who) => [S.hit[who] * (who === 0 ? -10 : 8) + S.push[who][0], (lies(who) ? 0 : 10 * S.ko[who]) + S.push[who][1]];

    let baked = 0, live = 0, lightAt = M[0].floor, mul = 1;
    if (redCasting && !S.ball) baked = 0.25 + 1.2 * S.charge[0];
    if (pose) { live = 1; lightAt = pose.floor; }
    if (S.charge[1] > 0 && !S.ball) { live = S.charge[1] * 0.8; lightAt = M[1].floor; }
    const fl = S.flashes.find((f) => now - f.t0 < 350);
    if (fl) { live = Math.max(live, 1 - (now - fl.t0) / 350); lightAt = M[fl.who].floor; mul = 3; }
    const light = { fireTex: tex.fire, shieldTex: tex.shield, baked, live,
      shield: S.shield[1] * (1 + 0.15 * pulse + 1.5 * S.shieldHit[1]), mul, at: lightAt, color: fl?.light || scene.lights.fireColor, floorTop: scene.lights.floorTop };
    const rs = { depth: actor.depth, shift: mageShift(0), whiten: S.hit[0], alpha: mageAlpha(0), ...mageLook(scene, 0) };
    // Layers are drawn far to near in the order the scene JSON lists them. Each mage's shield is drawn
    // right after that mage, so the shield layer's own slot is skipped. Mage layers follow their mage:
    // they sit at the mage's depth and move, flash and fade with it.
    for (const l of scene.layers) {
      if (l.shield) continue;
      if (l.actor) {
        if (redCasting) {
          const sprite = spriteOf(cast, Math.min(cast.frames - 1, Math.floor((now - S.redCastT0) / (1000 / cast.fps))));
          calls.push({ ...rs, tex: cast.tex, sprite });
          if (cast.fxTex) calls.push({ ...rs, tex: cast.fxTex, sprite, whiten: 0 });
        } else {
          const c = { ...rs, tex: idle.tex, sprite: spriteOf(idle, loopFrame(idle, now, S.anim && !S.ko[0])) };
          calls.push(moving(0) ? moved(c, 0, now) : c);
        }
        shieldCall(0);
      } else if (l.projectile) {
        if (pose && !(ballImg && lively())) calls.push({ tex: fireLayer.tex, depth: pose.depth, pivot: P, scale: pose.scale, flip: S.ball.who === 1,
          shift: [pose.center[0] - P[0], pose.center[1] - P[1]], alpha: S.ball.k > 0.95 ? (1 - S.ball.k) * 20 : 1 });
      } else if (l.anim) {
        calls.push(...torchCalls(l, now, S.anim));
      } else if (l.mage != null) {
        const who = l.mage, c = layerCall(scene, l, now, S.anim, light);
        if (l.shadow) { c.shift = [mageShift(who)[0], 0]; c.alpha = 1 - (lies(who) ? 0.3 : S.gone === who ? 1 : 0.5) * S.ko[who]; calls.push(c); continue; }
        Object.assign(c, { shift: mageShift(who), whiten: S.hit[who], alpha: mageAlpha(who) });
        if (S.ko[who]) delete c.bob;                                                   // a fallen mage stops bobbing
        calls.push(l === foeLayer && moving(who) ? moved(c, who, now) : c);
        if (who === 1) shieldCall(1);
      } else {
        calls.push(layerCall(scene, l, now, S.anim, light));
      }
    }
    R.render({ off: offPx(), time: now / 1000, anim: S.anim, flick: S.anim ? flickVal(now) : 0 }, calls);
    if (pose && lively() && ballImg) {
      const [x, y] = front(pose.center, pose.depth), scale = pose.scale * scene.zoom * UNIT;
      juice.setBall({ img: ballImg, pivot: P, x, y, scale, flip: S.ball.who === 1 });
      juice.burst([x, y], { n: 2, colors: SPARKS.fire, speed: 60, g: -60, ms: 380 });
    } else juice?.setBall(null);
    drawOverlay(now);
  }
  let ballImg = null;                                         // while lively the ball is drawn by juice, in front of the board
  if (juice && fireLayer?.file) { const i = new Image(); i.onload = () => { ballImg = i; }; i.src = fireLayer.file; }

  /** Embers rise from the fires, and the jewels on the staffs glow. */
  function drawAmbient(now) {
    if (!lively()) { S.embers.length = 0; return; }
    if (now > S.nextEmber) {
      S.nextEmber = now + 170;
      for (const l of scene.layers) {
        if (!l.anim || (S.calm && l.depth < 0.2)) continue;    // the far fire is behind the board
        const [x, y, w, h] = l.anim.rect;
        S.embers.push({ at: [x + w * (0.35 + Math.random() * 0.3), y + h * 0.4], depth: l.depth, t0: now, ms: 900 + Math.random() * 700, dx: (Math.random() - 0.4) * w * 0.5, rise: h * (0.6 + Math.random() * 0.6), size: w > 100 ? 6 : 4, color: SPARKS.fire[1 + Math.floor(Math.random() * 3)] });
      }
    }
    S.embers = S.embers.filter((p) => now - p.t0 < p.ms);
    for (const p of S.embers) {
      const k = (now - p.t0) / p.ms, [x, y] = toScreen(p.at, p.depth);
      ctx.globalAlpha = 1 - k * k; ctx.fillStyle = p.color; ctx.fillRect(Math.round(x + p.dx * k), Math.round(y - p.rise * k), p.size, p.size);
    }
    ctx.globalAlpha = 1;
    [[0, '255,90,74', 60], [1, '125,184,255', 36]].forEach(([who, rgb, r]) => {
      if (S.ko[who] || S.act[who]) return;                     // the staff is somewhere else while the mage moves
      const [x, y] = toScreen(M[who].hand, M[who].depth), g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${rgb},${0.3 + 0.18 * Math.sin(now * 0.003 + who * 2)})`); g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }

  function drawOverlay(now) {
    ctx.clearRect(0, 0, W, H);
    drawAmbient(now);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    // hand glow while charging
    S.charge.forEach((c, who) => {
      if (c <= 0.01) return;
      const [x, y] = toScreen(M[who].hand, M[who].depth), r = (who === 0 ? 70 : 40) * (0.6 + c);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,220,150,${0.9 * c})`); g.addColorStop(0.4, `rgba(255,140,40,${0.5 * c})`); g.addColorStop(1, 'rgba(255,80,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    });
    // red mage's shield has no baked floor glow: draw a soft one
    if (S.shield[0] > 0.01) {
      const [x, y] = toScreen(M[0].foot, M[0].depth);
      ctx.save(); ctx.translate(x, y); ctx.scale(1, 0.18);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 330);
      g.addColorStop(0, `rgba(90,160,255,${0.35 * S.shield[0]})`); g.addColorStop(1, 'rgba(90,160,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 330, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    // impact bursts
    S.flashes = S.flashes.filter((f) => now - f.t0 < 500);
    for (const f of S.flashes) {
      const k = (now - f.t0) / 500, [x, y] = toScreen(M[f.who].chest, M[f.who].depth), r = (f.who === 0 ? 220 : 120) * (0.5 + k);
      const col = f.blocked ? '140,200,255' : f.light ? f.light.map((v) => Math.round(v * 255)).join() : '255,170,70';
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,250,235,${1 - k})`); g.addColorStop(0.35, `rgba(${col},${0.8 * (1 - k)})`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // lightning
    S.bolts = S.bolts.filter((b) => now - b.t0 < 450);
    for (const b of S.bolts) {
      const k = (now - b.t0) / 450, [x, y] = toScreen(M[b.who].head, M[b.who].depth);
      ctx.strokeStyle = `rgba(200,230,255,${1 - k})`; ctx.lineWidth = b.who === 0 ? 7 : 4; ctx.shadowColor = 'rgba(160,210,255,1)'; ctx.shadowBlur = 24;
      ctx.beginPath(); ctx.moveTo(b.pts[0][0] + x, 0);
      b.pts.forEach(([dx, fy]) => ctx.lineTo(x + dx * (1 - fy), y * fy));
      ctx.stroke(); ctx.shadowBlur = 0;
      if (k < 0.3) { ctx.fillStyle = `rgba(190,220,255,${0.25 * (1 - k / 0.3)})`; ctx.fillRect(0, 0, W, H); }
    }
    ctx.restore();
    // healing sparks
    S.sparks = S.sparks.filter((p) => now - p.t0 < p.ms);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const p of S.sparks) {
      const k = (now - p.t0) / p.ms, [x, y] = toScreen(p.at, p.depth);
      ctx.fillStyle = `rgba(140,255,170,${0.9 * (1 - k)})`; ctx.beginPath();
      ctx.arc(x + p.dx * k, y - p.rise * k, p.r * (1 - 0.5 * k), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // floating numbers
    S.floaters = S.floaters.filter((f) => now - f.t0 < f.ms);
    const face = S.floaters.length ? getComputedStyle(stage).getPropertyValue('--pixel') : '';   // the look's own font, if it has one
    for (const f of S.floaters) {
      const k = (now - f.t0) / f.ms, [x, y] = toScreen(f.at, f.depth);
      ctx.globalAlpha = k < 0.15 ? k / 0.15 : k > 0.7 ? (1 - k) / 0.3 : 1;
      const pop = !f.pop ? 1 : k < 0.12 ? lerp(1.9, 0.9, k / 0.12) : k < 0.2 ? lerp(0.9, 1, (k - 0.12) / 0.08) : 1;   // a hit lands big, then settles
      if (f.pop && k < 0.15) ctx.globalAlpha = 1;
      ctx.font = `${face ? 400 : 700} ${Math.round(f.size * pop)}px ${face || '"Crimson Pro", Georgia, serif'}`; ctx.textAlign = 'center';
      const text = typeof f.text === 'function' ? f.text() : f.text;
      ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(10,10,20,.85)'; ctx.strokeText(text, x, y - 60 * k);
      ctx.fillStyle = f.color; ctx.fillText(text, x, y - 60 * k);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- loop ----------
  function tick(t) {
    const automatic = !S.calm && t - S.lastInput > 1800;
    const target = automatic ? [Math.sin(t / 1700) * 0.9, Math.sin(t / 2600) * 0.6] : S.target;
    stepMotion(S.cur, motionOffset(target, automatic), 0.06);
    draw(); requestAnimationFrame(tick);
  }
  const point = (e) => { S.target = pointerTarget(stage, e); S.lastInput = performance.now(); };
  stage.addEventListener('pointermove', point);
  stage.addEventListener('pointerdown', point);
  stage.addEventListener('pointerleave', () => { S.target = [0, 0]; });
  requestAnimationFrame(tick);

  // ---------- animation helpers ----------
  // reset()/newRound() bump the epoch; anything started before then stops touching the state.
  let epoch = 0;
  const tween = (ms, fn) => new Promise((res) => {
    const t0 = performance.now(), my = epoch;
    (function step(now) {                                        // a frame's time can be a little before t0, so k starts at 0
      if (my !== epoch) { res(); return; }
      const k = Math.max(0, Math.min(1, (now - t0) / ms)); fn(k); if (k < 1) requestAnimationFrame(step); else res();
    })(t0);
  });
  const float = (who, text, color, size = 46, ms = 1300, dy = 0) =>
    S.floaters.push({ text, color, size: who === 0 ? size : Math.round(size * 0.75), ms, t0: performance.now(), depth: M[who].depth, at: [M[who].head[0], M[who].head[1] - 20 + dy] });
  /** Move a mage through [x, y] offsets and back. */
  const shove = (who, ms, points) => tween(ms, (k) => {
    const all = [[0, 0], ...points, [0, 0]], i = Math.min(all.length - 2, Math.floor(k * (all.length - 1))), t = k * (all.length - 1) - i;
    S.push[who] = k >= 1 ? [0, 0] : [lerp(all[i][0], all[i + 1][0], t), lerp(all[i][1], all[i + 1][1], t)];
  });
  const flashMage = (who) => { const top = who === S.you && lively() ? 0.55 : 1; return tween(320, (k) => { S.hit[who] = top * (k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75); }); };   // gentler on your own, which is large

  async function castFireball(e, speed) {
    const who = e.who, my = epoch, gone = () => my !== epoch, side = who === 0 ? 1 : -1, big = who === 0 ? 1 : 0.5;
    const own = who === 1 && spell && lively() ? SPELLS[spell] : null, colors = own?.colors || SPARKS.fire;
    const tip = moving(who) ? [M[who].hand[0] + moves[who].tip[0], M[who].hand[1] + moves[who].tip[1]] : M[who].hand;   // where the staff is when the spell leaves it
    if (lively()) {
      const hand = front(M[who].hand, M[who].depth);           // sparks gather at the staff
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, r = 120 * big; juice.fly([hand[0] + Math.cos(a) * r, hand[1] + Math.sin(a) * r], hand, { n: 1, colors, ms: 300, spread: 20 }); }
      if (moving(who)) act(who, own?.pose || 'cast', { fps: 8.3 * speed, hold: !!own?.pose });   // the staff swings forward as the spell leaves
      else shove(who, 700 / speed, [[-14 * side * big, 3], [22 * side * big, -5]]);
    }
    if (own) await wait(own.pose ? 200 / speed : 360 / speed);
    else if (who === 0 && redStill) {
      await tween(360 / speed, (k) => { S.charge[0] = k; });
    } else if (who === 0) {
      S.redCastT0 = performance.now();
      const relMs = cast.beats.release * 1000 / cast.fps, a = cast.beats.chargeFrom * 1000 / cast.fps, b = cast.beats.chargeTo * 1000 / cast.fps;
      await tween(relMs / speed, (k) => { const t = k * relMs; S.charge[0] = clamp((t - a) / (b - a), 0, 1); });
    } else {
      await tween((redStill ? 360 : 650) / speed, (k) => { S.charge[1] = k; });
    }
    if (gone()) return;
    const t = e.target, size = t === 0 ? 1 : 0.6, chest = front(M[t].chest, M[t].depth), soft = e.dealt === 0;
    S.charge[who] = 0; sound('fireCast');
    const x = own && {
      juice: juice.behind, gone, from: front(tip, M[who].depth), hand: front(M[who].hand, M[who].depth), to: chest, foot: front(M[t].foot, M[t].depth),
      show: (ms, draw) => (gone() ? Promise.resolve() : juice.behind.show(ms, draw, speed)), wait: (ms) => wait(ms / speed),
      act: (clip, how) => act(who, clip, how),
      freeze(ms) { act(t, 'hurt', { from: 1, fps: 0.01, hold: true }); S.frozen[t] = true; wait(ms / speed).then(() => { if (!gone() && S.frozen[t]) { S.frozen[t] = false; if (S.act[t]?.clip === 'hurt') S.act[t] = null; } }); },
      hit() {                                                  // the small hits of a spell that lands in several pieces
        if (gone() || !lively()) return;
        near(t).flashStar(chest, 90 * size, 60); near(t).burst(chest, { n: 14, colors: soft ? SPARKS.blue : colors, speed: 420 * size, up: 60 });
        tween(140, (k) => { S.shake = 0.35 * (1 - k); }); if (!soft) act(t, 'hurt', { fps: 12 });
      },
    };
    if (own) {
      await own.fly(x);
    } else {
      S.ball = { who, k: 0, from: tip };
      await tween((redStill ? 320 : 460) / speed, (k) => { S.ball.k = k; });
    }
    if (gone()) return;
    S.ball = null; if (own?.pose) S.act[who] = null;
    if (lively()) {                                            // hold the moment of impact, then let it go
      near(t).flashStar(chest, 190 * size, 80); if (!soft) { S.hit[t] = t === S.you ? 0.55 : 1; act(t, 'hurt'); }
      await wait(75 / speed); if (gone()) return;
      near(t).burst(chest, { n: 44, colors: soft ? SPARKS.blue : colors, speed: 760 * size, up: 90 });
      tween(260, (k) => { S.shake = (soft ? 0.4 : 1) * (1 - k); });
      if (!soft) { shove(t, 420, [[34 * side * size, 0], [26 * side * size, 0]]); own?.after?.(x); }
      if (e.blocked > 0) blockRing(near(t), [chest[0] - side * 190 * size, chest[1]], size);
    }
    S.flashes.push({ who: t, t0: performance.now(), blocked: e.blocked > 0 && e.dealt === 0, light: own?.light });
    if (e.blocked > 0) tween(400, (k) => { S.shieldHit[t] = 1 - k; });
    if (e.dealt > 0) { float(t, '-' + e.dealt, '#ffe08a', lively() ? 96 : 58); S.floaters.at(-1).pop = lively(); flashMage(t); }
    if (e.blocked > 0) float(t, () => tr("fx.blocked") + e.blocked, '#9fd0ff', 34, 1300, 46);
    if (e.reflected > 0) { await wait(250 / speed); if (gone()) return; float(who, () => tr("fx.reflected") + e.reflected, '#9fd0ff', 40); flashMage(who); }
    if (who === 0 && !redStill) setTimeout(() => { if (!gone()) S.redCastT0 = 0; }, Math.max(0, (cast.frames - cast.beats.release) * 1000 / cast.fps - 460) / speed);
  }

  /** Play one round's events. onHp(hp) is called whenever health changes. Stops early if reset() is called. */
  async function play(events, { onHp = () => {}, speed = 1 } = {}) {
    const my = epoch;
    for (const e of events) {
      if (my !== epoch) return;
      if (e.t === 'shield') {
        float(e.who, () => tr("fx.shield") + e.defense, '#9fd0ff', 40);
        await tween(500 / speed, (k) => { S.shield[e.who] = k; });
      } else if (e.t === 'lightning') {
        const pts = Array.from({ length: 9 }, (_, i) => [(Math.random() - 0.5) * 120, (i + 1) / 9]);
        S.bolts.push({ who: e.who, t0: performance.now(), pts });
        float(e.who, () => tr("fx.initiative") + e.initiative, '#e9f3ff', 40);
        await wait(650 / speed);
      } else if (e.t === 'cast') {
        await castFireball(e, speed); if (my !== epoch) return; onHp(e.hp); await wait(650 / speed);
      } else if (e.t === 'fizzle') {
        float(e.who, () => tr("fx.noAction"), '#c9c9d6', 38); await wait(800 / speed);
      } else if (e.t === 'ko') {
        float(e.who, 'K.O.', '#ff8a7a', 70, 1600);
        await tween(600 / speed, (k) => { S.ko[e.who] = k; });
      }
    }
    if (my === epoch && S.redCastT0) await wait(900 / speed);
  }

  // ---------- rune battle: one authoritative combat event at a time ----------
  const shieldTo = (who, k) => { const from = S.shield[who]; return tween(400, (t) => { S.shield[who] = lerp(from, k, t); }); };
  const sparkle = (who) => {
    const now = performance.now();
    for (let i = 0; i < 16; i++) S.sparks.push({ at: [M[who].chest[0] + (Math.random() - 0.5) * 60, M[who].chest[1] + 30], depth: M[who].depth,
      t0: now + Math.random() * 250, ms: 900 + Math.random() * 400, dx: (Math.random() - 0.5) * 50, rise: 70 + Math.random() * 90, r: 3 + Math.random() * 4 });
  };
  async function runeEvent(e, speed, onImpact) {
    const my = epoch;
    if (e.t === 'attack') {
      if (e.damage <= 0) { float(e.who, () => tr("fx.noEffect"), '#c9c9d6', 38); onImpact(e); await wait(500 / speed); return; }
      await castFireball(e, speed); if (my !== epoch) return;
      onImpact(e); shieldTo(e.target, e.shield[e.target] > 0 ? 1 : 0); await wait(350 / speed);
    } else if (e.t === 'shield') {
      float(e.who, () => tr("fx.shield") + e.gain, '#9fd0ff', 40); onImpact(e);
      if (moving(e.who)) {                                     // lift the staff, bring it down, and the shield comes up
        act(e.who, 'guard', { fps: 10 * speed }); await wait(200 / speed); if (my !== epoch) return;
        const size = e.who === 0 ? 1 : 0.5, foot = front(M[e.who].foot, M[e.who].depth), staff = front(M[e.who].hand, M[e.who].depth)[0];
        near(e.who).burst([staff, foot[1]], { n: 26, colors: SPARKS.blue, speed: 360 * size, up: 120 }); shieldRing(near(e.who), foot, size, 420);
      }
      await shieldTo(e.who, 1);
    } else if (e.t === 'spade') {
      float(e.who, () => tr("fx.spade") + e.mult.toFixed(1), '#c3a6ff', 40); act(e.who, 'pray', { fps: 8 }); onImpact(e); await wait(500 / speed);
    } else if (e.t === 'heal') {
      float(e.who, '+' + e.amount, '#7fe08a', 46); onImpact(e);
      if (moving(e.who)) {
        const size = e.who === 0 ? 1 : 0.45, at = (k) => front(M[e.who][k], M[e.who].depth), chest = at('chest');
        act(e.who, 'pray', { fps: 5 }); healing(near(e.who), { chest, foot: at('foot') }, size);
        wait(700).then(() => { if (my === epoch) near(e.who).burst(chest, { n: 24, colors: GREEN, speed: 300 * size, g: -120, ms: 800 }); });
      } else sparkle(e.who);
      await wait(600 / speed);
    } else if (e.t === 'club') {
      float(e.target, () => tr("fx.sealed"), '#ff9de0', 40); act(1 - e.target, 'cast'); act(e.target, 'hurt'); flashMage(e.target); onImpact(e); await wait(500 / speed);
    } else if (e.t === 'ko') {
      if (lively()) { float(e.who, 'K.O.', '#ffe08a', 150, 1500, 110); S.floaters.at(-1).pop = true; } else float(e.who, 'K.O.', '#ff8a7a', 70, 1600);
      onImpact(e); await fall(e.who, speed);
    }
  }
  /** The loser fades. When lively, they drop to the ground and the winner jumps for joy; a mage without moves breaks up into sparks,
   *  except your own: you never see yourself vanish. */
  async function fall(who, speed) {
    if (moving(who)) {
      const my = epoch, foot = front(M[who].foot, M[who].depth), size = who === 0 ? 1 : 0.5;
      flashMage(who); act(who, 'fall', { hold: true }); S.ko[who] = 0.01;
      await wait(560 / speed); if (my !== epoch) return;
      tween(200, (k) => { S.shake = 0.5 * (1 - k); }); juice.burst(foot, { n: 26, colors: DUST, speed: 300 * size, up: 30 });
      setTimeout(() => { if (my === epoch) cheer(1 - who); }, 200);
      await tween(700 / speed, (k) => {                         // what is left of their magic rises
        S.ko[who] = Math.max(0.01, k); if (Math.random() < 0.4) juice.burst([foot[0] + (Math.random() - 0.5) * 120 * size, foot[1] - 60 * size], { n: 2, colors: who === 0 ? SPARKS.gold : SPARKS.blue, speed: 40, g: -170, ms: 1100 });
      });
      return;
    }
    if (lively() && who !== S.you) {
      S.gone = who; tween(260, (k) => { S.shake = 0.7 * (1 - k); }); flashMage(who);
      const [x, top] = front(M[who].head, M[who].depth), foot = front(M[who].foot, M[who].depth)[1], r = who === 0 ? 110 : 50;
      const colors = who === 0 ? SPARKS.fire : [...SPARKS.blue, SPARKS.gold[1]];
      await tween(700 / speed, (k) => { S.ko[who] = k; juice.burst([x + (Math.random() - 0.5) * r * 2, lerp(top, foot, k)], { n: 3, colors, speed: 80, g: -190, ms: 900 }); });
      return;
    }
    await tween(600 / speed, (k) => { S.ko[who] = k; });
  }
  async function cheer(who) {
    const my = epoch, tip = front(M[who].hand, M[who].depth), size = who === 0 ? 1 : 0.5;
    for (let i = 0; i < 2 && moving(who) && !S.ko[who]; i++) {
      act(who, 'win'); await wait(260); if (my !== epoch) return;
      juice.burst([tip[0], tip[1] - 70 * size], { n: 24, colors: SPARKS.gold, speed: 380 * size, up: 160 }); await wait(380); if (my !== epoch) return;
    }
  }
  let runeChain = Promise.resolve(), backlog = 0;
  /** Queue an event so claims that arrive close together play one after another. A long queue plays faster. */
  function queueRune(e, onImpact = () => {}) {
    backlog++; const my = epoch;
    runeChain = runeChain.then(async () => {
      try { if (my === epoch) await runeEvent(e, backlog > 2 ? 2.4 : 1, onImpact); } finally { backlog--; }
    });
    return runeChain;
  }
  /** Match the shield bubbles to the real Shield values (after a snapshot, or a new match). */
  function setShields(values) { values.forEach((v, who) => { if ((S.shield[who] > 0.5) !== (v > 0)) shieldTo(who, v > 0 ? 1 : 0); }); }

  /** Start of a new round: shields last one round only. */
  function newRound() { epoch++; S.shield = [0, 0]; S.shieldHit = [0, 0]; S.charge = [0, 0]; S.ball = null; S.redCastT0 = 0; S.push = [[0, 0], [0, 0]]; S.shake = 0; S.act = [null, null]; S.frozen = [false, false]; }
  function reset() { newRound(); juice?.clear(); S.ko = [0, 0]; S.hit = [0, 0]; S.floaters = []; S.bolts = []; S.flashes = []; S.sparks = []; S.gone = null; runeChain = Promise.resolve(); backlog = 0; }
  let sound = () => {};
  /** Swap the opponent's pictures for the second form, inside a flash when things may move. */
  function change() {
    const swap = () => { foeLayer.tex = second.tex; if (second.sheetTex) movesTex[1] = second.sheetTex; };
    if (!lively()) { swap(); return; }
    const mine = foeAsk, my = epoch, at = front(M[1].chest, M[1].depth);
    juice.behind.burst(at, { n: 40, colors: RAGE, speed: 420, up: 80, ms: 900 }); tween(420, (k) => { S.shake = 0.7 * (1 - k); });
    tween(420, (k) => { S.hit[1] = k < 0.35 ? k / 0.35 : 1 - (k - 0.35) / 0.65; });
    setTimeout(() => { if (mine === foeAsk) swap(); if (my !== epoch) S.hit[1] = 0; }, 150);
  }
  return { play, newRound, reset, queueRune, setShields, setAnim(v) { S.anim = v; }, setCalm(v) { S.calm = !!v; },
    /** Dress the opponent: still = another drawing of the same size, sheet = its moves, spell = a name in SPELLS,
     *  next = { still, sheet } it changes into later (see secondForm). Nothing given = the scene's own mage, who throws fireballs. */
    setFoe({ still = null, sheet = null, spell: name = null, next = null } = {}) {
      spell = name; second = null; wantSecond = false;
      if (!foeLayer) return;
      const mine = ++foeAsk, own = foeLayer.moves?.sheet;
      if (own) loadMoves(1, sheet || own).then((t) => { if (mine === foeAsk && !wantSecond) movesTex[1] = t; });
      if (!still) foeLayer.tex = foeTex;
      else R.loadTexture(still, true).then((t) => { if (mine === foeAsk && !wantSecond) foeLayer.tex = t; }).catch(() => {});   // keep the current colours
      if (next) Promise.all([R.loadTexture(next.still, true), loadMoves(1, next.sheet)]).then(([tex, sheetTex]) => {
        if (mine !== foeAsk) return;
        second = { tex, sheetTex }; if (wantSecond) change();
      }).catch(() => {});
    },
    /** The opponent changes into the form given as next. Looks only. */
    secondForm() { if (wantSecond || !foeLayer) return; wantSecond = true; if (second) change(); },
    /** Which mage is this player's own (0 red, 1 blue). */
    setYou(who) { S.you = who; },
    /** Where a mage's staff is on screen, in juice units. */
    handAt: (who) => front(M[who].hand, M[who].depth),
    /** fn(name) plays a sound effect; the stage calls it when a fireball leaves the hand. */
    setSound(fn) { sound = fn; } };
}



