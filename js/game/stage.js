// Battle stage: draws the arena and plays back the event list produced by rules.resolveRound.
// Either mage can cast a fireball, raise a shield, take a hit or fall. Mage 0 is the red mage, mage 1 the blue one.
import { createRenderer } from '../scene/renderer.js';
import { loadSceneData, loadLayer, torchCalls, fx, flickVal, fogOf } from '../shared/scenes.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function createBattleStage({ stage, canvas, overlay }) {
  const { scene, actor } = await loadSceneData();
  [canvas.width, canvas.height] = scene.size; [overlay.width, overlay.height] = scene.size;
  const R = createRenderer(canvas, scene);
  if (!R) throw new Error('这个浏览器不支持 WebGL');
  const [W, H] = scene.size, M = scene.mages, ctx = overlay.getContext('2d');
  const L = Object.fromEntries(scene.layers.map((l) => [l.id, l]));
  const idle = actor.clips.idle, cast = actor.clips.cast;
  const jobs = [];
  for (const l of scene.layers) {
    jobs.push(...loadLayer(R, l));
  }
  const tex = {};
  jobs.push(R.loadTexture(scene.lights.fireBaked).then((t) => { tex.fire = t; }), R.loadTexture(scene.lights.shieldBaked).then((t) => { tex.shield = t; }));
  for (const c of [idle, cast]) {
    jobs.push(R.loadTexture(c.sheet, !!c.pixel).then((t) => { c.tex = t; }));
    if (c.fx) jobs.push(R.loadTexture(c.fx).then((t) => { c.fxTex = t; }));
  }
  await Promise.all(jobs);

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = {
    cur: [0, 0], target: [0, 0], amp: 28, anim: !reduce,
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
  };

  // ---------- screen mapping for the 2D overlay (same parallax as the shader) ----------
  const offPx = () => [S.cur[0] * S.amp, S.cur[1] * S.amp * 0.4];
  const toScreen = ([x, y], d) => {
    const o = offPx();
    return [((x - o[0] * d) - W / 2) * scene.zoom + W / 2, ((y - o[1] * d) - H / 2) * scene.zoom + H / 2];
  };

  // ---------- fireball path ----------
  function ballPose(b) {
    const from = b.who === 0 ? M[0].hand : M[1].hand, to = M[1 - b.who].chest, k = ease(b.k);
    const center = [lerp(from[0], to[0], k), lerp(from[1], to[1], k) - Math.sin(Math.PI * k) * 40];
    const scale = lerp(M[b.who].ball, M[1 - b.who].ball, k);
    const depth = lerp(M[b.who].depth, M[1 - b.who].depth, k);
    const floor = [lerp(M[b.who].floor[0], M[1 - b.who].floor[0], k), lerp(M[b.who].floor[1], M[1 - b.who].floor[1], k)];
    return { center, scale, depth, floor };
  }

  // ---------- one frame ----------
  function draw() {
    const now = performance.now(), calls = [], P = scene.projectile.pivot;
    const pulse = S.anim ? Math.sin(now * 0.0022) : 0;
    const beat = S.anim && Math.floor(now / 620) % 2 === 1;
    const redCasting = S.redCastT0 > 0;
    const pose = S.ball ? ballPose(S.ball) : null;

    const shieldCall = (who) => {
      if (S.shield[who] <= 0.01) return;
      const sh = scene.shield, foot = M[who].foot, s = sh.scale[who];
      calls.push({ tex: L.shield.tex, depth: M[who].depth, pivot: sh.pivot, scale: s,
        shift: [foot[0] - sh.pivot[0], foot[1] - sh.pivot[1]], alpha: S.shield[who] * (1 + 0.07 * pulse + 1.2 * S.shieldHit[who]) });
    };
    const mageAlpha = (who) => 1 - 0.55 * S.ko[who];
    const mageShift = (who) => [S.hit[who] * (who === 0 ? -10 : 8), 10 * S.ko[who]];

    let baked = 0, live = 0, lightAt = M[0].floor, mul = 1;
    if (redCasting && !S.ball) baked = 0.25 + 1.2 * S.charge[0];
    if (pose) { live = 1; lightAt = pose.floor; }
    if (S.charge[1] > 0 && !S.ball) { live = S.charge[1] * 0.8; lightAt = M[1].floor; }
    const fl = S.flashes.find((f) => now - f.t0 < 350);
    if (fl) { live = Math.max(live, 1 - (now - fl.t0) / 350); lightAt = M[fl.who].floor; mul = 3; }
    const light = { fireTex: tex.fire, shieldTex: tex.shield, baked, live,
      shield: S.shield[1] * (1 + 0.15 * pulse + 1.5 * S.shieldHit[1]), mul, at: lightAt, color: scene.lights.fireColor, floorTop: scene.lights.floorTop };
    const rs = { depth: actor.depth, shift: mageShift(0), whiten: S.hit[0], alpha: mageAlpha(0), tint: M[0].tint, look: M[0].look, fog: fogOf(M[0].fog) };
    // layers are drawn far to near in the order data/scene.json lists them; mages slot in between
    for (const l of scene.layers) {
      if (l.id === 'shield' || l.id === 'blueShadow') continue;                       // drawn right after each mage
      if (l.id === 'blue') {
        const bs = L.blue.sprite;
        if (L.blueShadow) calls.push({ tex: L.blueShadow.tex, depth: M[1].depth, shift: [mageShift(1)[0], 0], alpha: 1 - 0.5 * S.ko[1] });
        calls.push({ tex: L.blue.tex, depth: M[1].depth, sprite: bs ? { rect: bs.rect, cols: bs.cols, rows: bs.rows, frame: S.anim ? Math.floor(now / 1000 * (bs.fps || 8)) % bs.frames : 0 } : null, bob: beat && !S.ko[1] ? L.blue.bob : null, shift: mageShift(1), whiten: S.hit[1], alpha: mageAlpha(1), tint: M[1].tint, look: M[1].look, fog: fogOf(M[1].fog) });
        shieldCall(1);
      } else if (l.id === 'redShadow') {
        calls.push({ tex: L.redShadow.tex, depth: M[0].depth, shift: [mageShift(0)[0], 0], alpha: 1 - 0.5 * S.ko[0] });
      } else if (l.actor) {
        if (redCasting) {
          const f = Math.min(cast.frames - 1, Math.floor((now - S.redCastT0) / (1000 / cast.fps)));
          const sprite = { rect: cast.rect, cols: cast.cols, rows: cast.rows, frame: f };
          calls.push({ ...rs, tex: cast.tex, sprite });
          if (cast.fxTex) calls.push({ ...rs, tex: cast.fxTex, sprite, whiten: 0 });
        } else {
          const f = S.anim && !S.ko[0] ? Math.floor(now / 1000 * idle.fps) % idle.frames : 0;
          calls.push({ ...rs, tex: idle.tex, sprite: { rect: idle.rect, cols: idle.cols, rows: idle.rows, frame: f } });
        }
        shieldCall(0);
      } else if (l.projectile) {
        if (pose) calls.push({ tex: L.fire.tex, depth: pose.depth, pivot: P, scale: pose.scale, flip: S.ball.who === 1,
          shift: [pose.center[0] - P[0], pose.center[1] - P[1]], alpha: S.ball.k > 0.95 ? (1 - S.ball.k) * 20 : 1 });
      } else if (l.anim) {
        calls.push(...torchCalls(l, now, S.anim));
      } else {
        calls.push({ tex: l.tex, dep: l.depTex, depth: l.depth, margin: l.margin, add: l.add, light: l.lit ? light : null, fog: fogOf(l.fog),
          alpha: (l.flicker && S.anim ? 1 + l.flicker * flickVal(now) : 1) * (l.firelight ? fx.lightK : 1) });
      }
    }
    R.render({ off: offPx(), time: now / 1000, anim: S.anim, flick: S.anim ? flickVal(now) : 0 }, calls);
    drawOverlay(now);
  }

  function drawOverlay(now) {
    ctx.clearRect(0, 0, W, H);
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
      const col = f.blocked ? '140,200,255' : '255,170,70';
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
    // floating numbers
    S.floaters = S.floaters.filter((f) => now - f.t0 < f.ms);
    for (const f of S.floaters) {
      const k = (now - f.t0) / f.ms, [x, y] = toScreen(f.at, f.depth);
      ctx.globalAlpha = k < 0.15 ? k / 0.15 : k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = `700 ${f.size}px "Crimson Pro", Georgia, serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(10,10,20,.85)'; ctx.strokeText(f.text, x, y - 60 * k);
      ctx.fillStyle = f.color; ctx.fillText(f.text, x, y - 60 * k);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- loop ----------
  function tick() {
    const dx = S.target[0] - S.cur[0], dy = S.target[1] - S.cur[1];
    S.cur[0] += dx * 0.06; S.cur[1] += dy * 0.06;
    draw(); requestAnimationFrame(tick);
  }
  stage.addEventListener('pointermove', (e) => {
    const r = stage.getBoundingClientRect();
    S.target = [clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1), clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1)];
  });
  stage.addEventListener('pointerleave', () => { S.target = [0, 0]; });
  requestAnimationFrame(tick);

  // ---------- animation helpers ----------
  const tween = (ms, fn) => new Promise((res) => {
    const t0 = performance.now();
    (function step(now) { const k = Math.min(1, (now - t0) / ms); fn(k); if (k < 1) requestAnimationFrame(step); else res(); })(t0);
  });
  const float = (who, text, color, size = 46, ms = 1300, dy = 0) =>
    S.floaters.push({ text, color, size: who === 0 ? size : Math.round(size * 0.75), ms, t0: performance.now(), depth: M[who].depth, at: [M[who].head[0], M[who].head[1] - 20 + dy] });
  const flashMage = (who) => tween(320, (k) => { S.hit[who] = k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75; });

  async function castFireball(e, speed) {
    const who = e.who;
    if (who === 0) {
      S.redCastT0 = performance.now();
      const relMs = cast.beats.release * 1000 / cast.fps, a = cast.beats.chargeFrom * 1000 / cast.fps, b = cast.beats.chargeTo * 1000 / cast.fps;
      await tween(relMs / speed, (k) => { const t = k * relMs; S.charge[0] = clamp((t - a) / (b - a), 0, 1); });
    } else {
      await tween(650 / speed, (k) => { S.charge[1] = k; });
    }
    S.charge[who] = 0; S.ball = { who, k: 0 };
    await tween(460 / speed, (k) => { S.ball.k = k; });
    S.ball = null;
    const t = e.target;
    S.flashes.push({ who: t, t0: performance.now(), blocked: e.blocked > 0 && e.dealt === 0 });
    if (e.blocked > 0) tween(400, (k) => { S.shieldHit[t] = 1 - k; });
    if (e.dealt > 0) { float(t, '-' + e.dealt, '#ffd27a', 58); flashMage(t); }
    if (e.blocked > 0) float(t, '挡 ' + e.blocked, '#9fd0ff', 34, 1300, 46);
    if (e.reflected > 0) { await wait(250 / speed); float(who, '反伤 -' + e.reflected, '#9fd0ff', 40); flashMage(who); }
    if (who === 0) setTimeout(() => { S.redCastT0 = 0; }, Math.max(0, (cast.frames - cast.beats.release) * 1000 / cast.fps - 460) / speed);
  }

  /** Play one round's events. onHp(hp) is called whenever health changes. */
  async function play(events, { onHp = () => {}, speed = 1 } = {}) {
    for (const e of events) {
      if (e.t === 'shield') {
        float(e.who, '冰盾 +' + e.defense, '#9fd0ff', 40);
        await tween(500 / speed, (k) => { S.shield[e.who] = k; });
      } else if (e.t === 'lightning') {
        const pts = Array.from({ length: 9 }, (_, i) => [(Math.random() - 0.5) * 120, (i + 1) / 9]);
        S.bolts.push({ who: e.who, t0: performance.now(), pts });
        float(e.who, '先攻 ' + e.initiative, '#e9f3ff', 40);
        await wait(650 / speed);
      } else if (e.t === 'cast') {
        await castFireball(e, speed); onHp(e.hp); await wait(650 / speed);
      } else if (e.t === 'fizzle') {
        float(e.who, '无法出手', '#c9c9d6', 38); await wait(800 / speed);
      } else if (e.t === 'ko') {
        float(e.who, 'K.O.', '#ff8a7a', 70, 1600);
        await tween(600 / speed, (k) => { S.ko[e.who] = k; });
      }
    }
    if (S.redCastT0) await wait(900 / speed);
  }

  /** Start of a new round: shields last one round only. */
  function newRound() { S.shield = [0, 0]; S.shieldHit = [0, 0]; S.charge = [0, 0]; S.ball = null; S.redCastT0 = 0; }
  function reset() { newRound(); S.ko = [0, 0]; S.hit = [0, 0]; S.floaters = []; S.bolts = []; S.flashes = []; }
  return { play, newRound, reset, setAnim(v) { S.anim = v; } };
}
