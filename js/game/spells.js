// What each opponent's spell looks like, and what the mages do around a hit. Decoration only: damage, shields and health come from
// the combat events, and the stage falls back to the plain fireball when nothing should move (see lively() in juice.js).
import { SPARKS } from './juice.js';

const GREEN = ['#eaffd8', '#9bf08a', '#3fae5a'], VIOLET = ['#f3e6ff', '#c3a6ff', '#7a4fe0'];
const STAR = ['#fffbe0', '#ffe68a', '#ffc24a'], STORM = ['#ffffff', '#ffe66a', '#b58cff'];
const HEART = ['.x.x.', 'xxxxx', 'xxxxx', '.xxx.', '..x..'];
const TURN = Math.PI * 2;
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
const add = (p, x, y) => [p[0] + x, p[1] + y];

/** The clips in the moves_*.png sheets: row, number of frames, frames a second. */
export const MOVES = { cols: 8, rows: 7, idle: [0, 8, 8], cast: [1, 7, 8.3], hurt: [2, 4, 9], guard: [3, 4, 9], pray: [4, 4, 7], win: [5, 5, 8], fall: [6, 5, 7] };
/** Which cell to draw. act: { clip, t0, fps, from, hold } or null (idle). done: a clip that has run out, so the mage goes back to idle. */
export function moveFrame(act, now) {
  const [row, count, fps] = MOVES[act?.clip || 'idle'], n = Math.max(0, Math.floor((now - (act?.t0 || 0)) / 1000 * (act?.fps || fps)));
  if (!act) return { cell: row * MOVES.cols + n % count, done: false };
  const i = (act.from || 0) + n;
  return { cell: row * MOVES.cols + Math.min(i, count - 1), done: i >= count && !act.hold };
}

/** Which form a boss shows: 2 from half health down, and it stays there until its health is full again (a new match). */
export const bossForm = (form, hp, max) => (hp == null || hp >= max ? 1 : hp > 0 && hp <= max / 2 ? 2 : form);

// ---------- drawing with square pixels ----------
export function dot(c, D, [x, y], size, color) { c.fillStyle = color; c.fillRect(Math.round(x / D - size / 2), Math.round(y / D - size / 2), size, size); }
function line(c, D, a, b, size, color) {
  const n = Math.max(1, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
  for (let i = 0; i <= n; i++) dot(c, D, mix(a, b, i / n), size, color);
}
function ring(c, D, [x, y], r, color, size = 2, flat = 1) {
  const n = Math.max(12, Math.floor(r / 2));
  for (let i = 0; i < n; i++) dot(c, D, [x + Math.cos(i / n * TURN) * r, y + Math.sin(i / n * TURN) * r * flat], size, color);
}
function heart(c, D, [x, y], color) {
  c.fillStyle = color;
  HEART.forEach((row, j) => [...row].forEach((v, i) => { if (v === 'x') c.fillRect(Math.round(x / D) + i * 2 - 5, Math.round(y / D) + j * 2 - 5, 2, 2); }));
}
function twinkle(c, D, [x, y], t, scale = 1) {
  const r = (12 + 6 * Math.sin(t / 110)) * scale;
  line(c, D, [x - r, y], [x + r, y], 2, STAR[1]); line(c, D, [x, y - r], [x, y + r], 2, STAR[1]); dot(c, D, [x, y], 4, STAR[0]);
}
const orb = (light, dark, r0, r1) => (c, D, p, q, k) => { const r = r0 + (r1 - r0) * k; dot(c, D, p, Math.round(r), dark); dot(c, D, p, Math.round(r * 0.6), light); };
function shard(c, D, p, q, k) {
  const a = Math.atan2(p[1] - q[1], p[0] - q[0]), v = [Math.cos(a) * (26 + 26 * k), Math.sin(a) * (26 + 26 * k)];
  line(c, D, add(p, -v[0], -v[1]), p, 4 + Math.floor(3 * k), SPARKS.blue[2]); line(c, D, add(p, -v[0] * 0.6, -v[1] * 0.6), add(p, v[0] * 0.4, v[1] * 0.4), 2 + Math.floor(2 * k), SPARKS.blue[0]);
}

/** Something thrown along a curve, leaving a trail. Resolves when it arrives. */
function toss(x, a, b, ms, { arc = 60, colors, draw, trail = 2 }) {
  const via = add(mix(a, b, 0.5), 0, -arc), at = (k) => mix(mix(a, via, k), mix(via, b, k), k);
  return x.show(ms, (c, D, k) => {
    const e = k * k * (1.6 - 0.6 * k), p = at(e);
    draw(c, D, p, at(Math.max(0, e - 0.05)), k); x.juice.burst(p, { n: trail, colors, speed: 60, g: -40, ms: 380 });
  });
}

// ---------- one spell per opponent ----------
// Everything is drawn under the rune board (juice.behind): the opponent casts while you are still reading and typing.
// x: { juice, show(ms, draw), wait(ms), gone(), from, hand, to, head, foot, hit() (a small hit before the real one), act(clip), freeze(ms) }
// fly() ends at the moment of impact; the stage then lands the damage. after() runs only when the target really lost health.
export const SPELLS = {
  fire: {
    colors: SPARKS.fire,
    fly: (x) => toss(x, x.from, x.to, 420, { arc: 210, colors: SPARKS.fire, trail: 5, draw(c, D, p, q, k) {
      const r = 12 + 22 * k; dot(c, D, p, Math.round(r), SPARKS.fire[3]); dot(c, D, p, Math.round(r * 0.75), SPARKS.fire[2]); dot(c, D, p, Math.round(r * 0.4), SPARKS.fire[0]);
    } }),
    after: (x) => x.show(1000, (c, D, k, t) => {                 // the floor keeps burning for a moment
      for (let i = 0; i < 9; i++) {
        const h = (34 + 22 * Math.sin(t / 60 + i * 2)) * (1 - k), left = x.foot[0] - 136 + i * 34;
        for (let y = 0; y < h; y += 9) dot(c, D, [left + Math.sin(t / 80 + y) * 4, x.foot[1] - y], y < h * 0.4 ? 5 : 3, SPARKS.fire[Math.min(3, 1 + Math.floor(y / h * 3))]);
      }
    }),
  },
  ice: {
    colors: SPARKS.blue, light: [0.35, 0.6, 1],
    async fly(x) {
      let last;
      for (let i = 0; i < 5 && !x.gone(); i++) {
        const b = i === 4 ? x.to : add(x.to, -36 + i * 37 % 80, -60 + i * 53 % 120);
        last = toss(x, add(x.from, 0, (i % 3 - 1) * 24), b, 240, { arc: 20 + i * 8, colors: SPARKS.blue, trail: 1, draw: shard });
        if (i < 4) { last.then(() => x.hit()); await x.wait(75); }
      }
      await last;
    },
    async after(x) {
      await x.wait(160); if (x.gone()) return;
      x.freeze(600);
      await x.show(600, (c, D) => {
        for (let i = 0; i < 7; i++) {
          const a = add(x.foot, -160 + i * 50, 4), h = 30 + i * 29 % 50, lean = (i - 3) * 5;
          line(c, D, a, add(a, lean, -h), 5, SPARKS.blue[2]); line(c, D, add(a, 3, 0), add(a, 3 + lean, -h * 0.8), 2, SPARKS.blue[0]);
        }
      });
      if (!x.gone()) x.juice.burst(x.to, { n: 44, colors: SPARKS.blue, speed: 460, up: 60 });
    },
  },
  healer: {
    colors: GREEN, light: [0.4, 1, 0.5],
    fly: (x) => toss(x, x.from, x.to, 380, { arc: -90, colors: GREEN, trail: 4, draw: orb(GREEN[0], GREEN[2], 7, 18) }),
  },
  thunder: {
    colors: STORM, pose: 'guard', light: [0.75, 0.6, 1],
    async fly(x) {
      x.show(900, (c, D, k) => {                                 // the sky darkens
        c.fillStyle = `rgba(10,8,32,${0.6 * Math.min(1, k * 6, (1 - k) * 4)})`; c.fillRect(0, 0, c.canvas.width, c.canvas.height);
      });
      for (let i = 0; i < 3; i++) { x.juice.burst(x.hand, { n: 5, colors: STORM, speed: 150 }); await x.wait(80); if (x.gone()) return; }
      strike(x, 12); x.hit(); await x.wait(210); if (x.gone()) return;
      strike(x, -9);
    },
  },
  star: {
    colors: STAR, pose: 'pray', light: [1, 0.85, 0.45],
    async fly(x) {
      const P = [[-163, -270], [-63, -320], [37, -260], [137, -300], [180, -225]].map(([a, b]) => add(x.to, a, b)), fallen = new Set();
      x.show(1000, (c, D, k, t) => {
        const on = Math.min(P.length, 1 + Math.floor(t / 70));
        for (let i = 0; i < on; i++) {
          if (i && !fallen.has(i) && !fallen.has(i - 1)) line(c, D, P[i - 1], P[i], 1, VIOLET[1]);
          if (!fallen.has(i)) twinkle(c, D, P[i], t + i * 110);
        }
      });
      await x.wait(430);
      let last;
      for (let i = 0; i < 5 && !x.gone(); i++) {
        fallen.add(i);
        last = toss(x, P[i], i === 4 ? x.to : add(x.to, -60 + i * 47 % 130, -40 + i * 31 % 90), 210, { arc: 0, colors: STAR, trail: 3, draw(c, D, p, q) { twinkle(c, D, p, 0, 1.4); line(c, D, q, p, 3, STAR[2]); } });
        if (i < 4) { last.then(() => x.hit()); await x.wait(80); }
      }
      await last;
    },
  },
  archmage: {
    colors: VIOLET, pose: 'guard', light: [0.7, 0.55, 1],
    async fly(x) {
      const mid = add(x.hand, 70, 50), three = [SPARKS.fire[2], SPARKS.blue[1], GREEN[1]];
      x.show(1150, (c, D, k, t) => {                             // a circle opens behind the mage and three lights join at the staff
        const r = 108 * Math.min(1, k * 6) * (k > 0.9 ? (1 - k) * 10 : 1), on = (a, q) => [mid[0] + Math.cos(a) * q, mid[1] + Math.sin(a) * q];
        ring(c, D, mid, r, VIOLET[1]); ring(c, D, mid, r * 0.82, VIOLET[2], 1);
        for (let i = 0; i < 6; i++) { const a = t / 900 + i * TURN / 6; line(c, D, on(a, r * 0.8), on(a + TURN / 3, r * 0.8), 1, VIOLET[1]); dot(c, D, on(-a, r), 5, VIOLET[0]); }
        if (t < 450) three.forEach((color, i) => { const a = t / 160 + i * TURN / 3, q = 80 * (1 - t / 450); dot(c, D, [x.from[0] + Math.cos(a) * q, x.from[1] + Math.sin(a) * q], 8, color); });
      });
      await x.wait(450); if (x.gone()) return;
      x.act('cast', { from: 3, fps: 7 }); x.juice.burst(x.from, { n: 28, colors: VIOLET, speed: 330 });
      x.show(560, (c, D, k) => {
        const e = Math.min(1, k * 6), w = k > 0.8 ? (1 - k) * 5 : 1;
        for (let i = 0; i <= 60 * e; i++) {
          const u = i / 60, p = mix(x.from, x.to, u);
          three.forEach((color, j) => dot(c, D, add(p, 0, Math.sin(u * 14 - k * 14 + j * TURN / 3) * 20 * w), 3 + Math.floor(u * 3), color));
          dot(c, D, p, Math.max(1, Math.floor((3 + u * 6) * w)), '#ffffff');
        }
      });
      await x.wait(100); x.hit(); await x.wait(140); x.hit(); await x.wait(140);
    },
  },
};

function strike(x, lean) {
  const end = add(x.to, 0, -60), P = Array.from({ length: 12 }, (_, i) => [x.to[0] + (i < 11 ? (Math.random() - 0.5) * 110 * (1 - i / 12) : 0) + (11 - i) * lean, i / 11 * end[1]]);
  const fork = P.slice(3, 6).map(([a, b], i) => [a + (i + 1) * 46, b + i * 34]);
  x.show(280, (c, D, k, t) => {
    if (k > 0.5 && Math.floor(t / 40) % 2) return;
    for (let i = 0; i < 11; i++) { line(c, D, P[i], P[i + 1], k < 0.4 ? 6 : 3, STORM[2]); line(c, D, P[i], P[i + 1], k < 0.4 ? 3 : 1, STORM[0]); }
    line(c, D, P[3], fork[0], 2, STORM[1]); line(c, D, fork[0], fork[1], 2, STORM[1]); line(c, D, fork[1], fork[2], 1, STORM[1]);
  });
}

// ---------- shield and healing, for either mage ----------
/** A ring spreads over the floor where the staff strikes it. */
export const shieldRing = (juice, foot, size, ms) => juice.show(ms, (c, D, k) => ring(c, D, foot, (60 + 280 * k) * size, SPARKS.blue[k < 0.6 ? 0 : 2], 2, 0.2));
/** The shield ripples where a spell is stopped. */
export const blockRing = (juice, at, size) => juice.show(480, (c, D, k) => { ring(c, D, at, (20 + 150 * k) * size, SPARKS.blue[0]); ring(c, D, at, (8 + 90 * k) * size, SPARKS.blue[1]); });
/** Green light winds up around the mage while hearts fly in. */
export function healing(juice, { chest, foot }, size) {
  const tall = foot[1] - chest[1] + 200 * size;
  juice.show(1100, (c, D, k, t) => {
    for (let j = 0; j < 3; j++) for (let i = 0; i < 9; i++) {
      const a = t / 170 + j * TURN / 3 - i * 0.17;
      dot(c, D, [chest[0] + Math.cos(a) * (180 - 60 * k) * size, foot[1] - k * tall + Math.sin(a) * 26 * size - (i * 3 - j * 14) * size], 3 - Math.floor(i / 4), GREEN[Math.min(2, Math.floor(i / 3))]);
    }
  });
  for (let i = 0; i < 4; i++) {
    const a = add(chest, (-210 + i * 140) * size, (-300 + (i % 2) * 70) * size), via = add(a, 0, 160 * size);
    juice.show(700 + i * 110, (c, D, k, t) => { const q = Math.max(0, (t - i * 110) / 700), e = Math.min(1, q * q); if (t > i * 110) heart(c, D, mix(mix(a, via, e), mix(via, chest, e), e), '#ff8494'); });
  }
}
export { GREEN };
