// The lively touches in front of the battle and the menus: pixel sparks, the fireball passing over the board, and page turns.
// Everything here is decoration. It never holds a rule, an answer or a click, and lively() turns all of it off.

/** Design units: the stage is 1440 wide whatever its size on screen. */
const WIDE = 1440, DOT = 3;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export const SPARKS = {
  fire: ['#fff3c0', '#ffc65a', '#ff8a2a', '#d8451c'],
  gold: ['#fff3c0', '#ffd98a', '#e6a94a'],
  blue: ['#e8f2ff', '#9cc4ff', '#5a86d8'],
};

/** stage: the element everything is laid over. wanted(): is the player's own animation switch on? */
export function createJuice(stage, { wanted = () => true } = {}) {
  const layer = (name) => {
    const canvas = document.createElement('canvas');
    canvas.className = name; canvas.setAttribute('aria-hidden', 'true');
    canvas.width = WIDE / DOT; canvas.height = Math.round(canvas.width * 941 / 1672);
    stage.append(canvas);
    return canvas.getContext('2d');
  };
  const front = layer('juice'), back = layer('juice juice-back');   // back: under the rune board, so a spell never hides a rune
  const on = (x) => (x.back ? back : front);
  const wipe = () => [front, back].forEach((c) => c.clearRect(0, 0, c.canvas.width, c.canvas.height));
  const calmer = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const lively = () => wanted() && !calmer?.matches;
  const refresh = () => { stage.classList.toggle('lively', lively()); if (!lively()) clear(); };
  calmer?.addEventListener?.('change', refresh);

  let dots = [], shapes = [], ball = null, star = null, running = false, last = 0;
  const wake = () => { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } };
  function frame(now) {
    const ms = Math.min(50, now - last), s = ms / 1000; last = now;
    wipe();
    if (ball) {
      const ctx = front;
      const k = ball.scale / DOT;
      ctx.save(); ctx.translate(ball.x / DOT, ball.y / DOT); ctx.scale(ball.flip ? -k : k, k);
      ctx.drawImage(ball.img, -ball.pivot[0], -ball.pivot[1]); ctx.restore();
    }
    if (star && now < star.until) {                            // four-pointed flash at the moment of impact
      const x = star.x / DOT, y = star.y / DOT, r = star.r / DOT, w = r * 0.2, ctx = on(star);
      ctx.fillStyle = '#fff8dc'; ctx.beginPath();
      [[0, -r], [w, -w], [r, 0], [w, w], [0, r], [-w, w], [-r, 0], [-w, -w]].forEach(([a, b]) => ctx.lineTo(x + a, y + b));
      ctx.fill();
    } else star = null;
    shapes = shapes.filter((q) => { if (q.t < q.ms) return true; q.end(); return false; });
    for (const q of shapes) { q.t += ms; q.draw(on(q), DOT, Math.min(1, q.t / q.ms), q.t * q.rate); }
    dots = dots.filter((d) => d.t < d.ms);
    for (const d of dots) {
      d.t += ms; if (d.t < 0) continue;
      const k = Math.min(1, d.t / d.ms);
      if (d.to) {                                              // flies along a curve and speeds up
        const e = k * k, u = 1 - e;
        d.x = u * u * d.from[0] + 2 * u * e * d.via[0] + e * e * d.to[0]; d.y = u * u * d.from[1] + 2 * u * e * d.via[1] + e * e * d.to[1];
      } else {
        d.vy += d.g * s; d.x += d.vx * s; d.y += d.vy * s;
        if (k > 0.7 && Math.floor(d.t / 50) % 2) continue;     // flickers out
      }
      const ctx = on(d); ctx.fillStyle = d.color; ctx.fillRect(Math.round(d.x / DOT), Math.round(d.y / DOT), d.size, d.size);
    }
    if (dots.length || shapes.length || ball || star) requestAnimationFrame(frame);
    else { running = false; wipe(); }
  }

  /** Sparks thrown out from a point. */
  function burst([x, y], { n = 16, colors = SPARKS.gold, speed = 260, up = 0, g = 420, ms = 520, back = false } = {}) {
    if (!lively()) return;
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), v = speed * rand(0.35, 1);
      dots.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - up, g, t: 0, ms: ms * rand(0.6, 1.2), color: pick(colors), size: pick([2, 2, 3]), back });
    }
    wake();
  }
  /** Sparks that travel from one point to another. */
  function fly(from, to, { n = 22, colors = SPARKS.gold, ms = 430, spread = 60, back = false } = {}) {
    if (!lively()) return;
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), d = rand(0.4, 1) * spread;
      dots.push({ from, via: [from[0] + Math.cos(a) * d, from[1] + Math.sin(a) * d - spread * 0.6], to, t: -i * 10, ms, color: pick(colors), size: pick([2, 3]), back });
    }
    wake();
  }
  /** Something drawn afresh each frame for ms: draw(ctx, dot size, 0..1, time in ms). rate: how much faster than usual it plays.
   *  Resolves when it is over, or when everything is cleared. */
  function show(ms, draw, rate = 1, back = false) {
    if (!lively()) return Promise.resolve();
    return new Promise((end) => { shapes.push({ t: 0, ms: ms / rate, rate, draw, end, back }); wake(); });
  }
  function flashStar([x, y], r, ms, back = false) { if (lively()) { star = { x, y, r, until: performance.now() + ms, back }; wake(); } }
  function clear() { shapes.forEach((q) => q.end()); shapes = []; dots = []; ball = star = null; }

  /** Where the middle of an element is, in design units. */
  function at(el) {
    const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect(), k = WIDE / s.width;
    return [(r.left + r.width / 2 - s.left) * k, (r.top + r.height / 2 - s.top) * k];
  }

  // ---------- turning pages ----------
  // The new page is already there and usable; copies of the old one lie on top of it and turn away.
  const KEEP = ['background', 'color', 'width', 'height', 'min-height', 'padding', 'margin', 'border', 'font', 'display', 'flex-direction', 'align-items', 'justify-content', 'gap', 'text-align', 'text-decoration', 'image-rendering'];
  let turning = null;
  const stop = () => { turning?.remove(); turning = null; };
  /** A copy to look at only: no ids (they stay unique) and the styles that hung on them written in. */
  function copyOf(el) {
    const copy = el.cloneNode(true), from = [el, ...el.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((x, i) => {
      if (!x.id) return;
      const look = getComputedStyle(x); to[i].removeAttribute('id');
      for (const p of KEEP) to[i].style.setProperty(p, look.getPropertyValue(p));
    });
    Object.assign(copy.style, { left: '0', top: '0', right: 'auto', bottom: 'auto' });
    return copy;
  }
  /** What is on the menu now, to turn away from later. null when there is no book, or nothing should move. */
  function snap(view) {
    stop();
    const el = lively() && view.querySelector('.book,.home-panel');
    if (!el) return null;
    return { copy: copyOf(el), rect: el.getBoundingClientRect(), home: el.classList.contains('home-panel'), title: view.querySelector('.book-title')?.textContent };
  }
  function turn(view, old) {
    const book = old && view.querySelector('.book');
    if (!book?.animate) return;
    stop();
    const now = book.getBoundingClientRect(), fresh = copyOf(book);
    const div = (cls, ...kids) => { const d = document.createElement('div'); d.className = cls; d.append(...kids); return d; };
    const sheet = (copy, rect) => {                            // a whole spread, stretched to this book's size
      const s = div(old.home && copy !== fresh ? 'menu-home pt-spread' : 'pt-spread', copy);
      Object.assign(s.style, { width: rect.width + 'px', height: rect.height + 'px', transform: `scale(${now.width / rect.width},${now.height / rect.height})` });
      return s;
    };
    const left = div('pt-half pt-left', sheet(old.copy.cloneNode(true), old.rect));
    const front = div('pt-half pt-right', sheet(old.copy, old.rect)), back = div('pt-half pt-left pt-back', sheet(fresh, now));
    const page = div('pt-page', front, back), shade = div('pt-shade');
    const layer = turning = div('page-turn', left, shade, page);
    layer.setAttribute('aria-hidden', 'true'); layer.inert = true;
    book.append(layer);
    const lift = old.home ? 260 : 0;
    if (lift) {
      const k = 1 / (stage.getBoundingClientRect().width / stage.offsetWidth || 1);
      const small = `translate(${(old.rect.left - now.left) * k}px,${(old.rect.top - now.top) * k}px) scale(${old.rect.width / now.width},${old.rect.height / now.height})`;
      book.animate([{ transform: small, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: lift, easing: 'cubic-bezier(.2,.8,.3,1.1)' });
    }
    shade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, delay: lift, fill: 'both' });
    page.animate([{ transform: 'rotateY(0)' }, { transform: 'rotateY(-180deg)' }], { duration: 420, delay: lift, fill: 'both', easing: 'cubic-bezier(.45,.05,.3,1)' })
      .finished.then(() => { if (turning === layer) stop(); }, () => {});
  }

  refresh();
  return { lively, refresh, burst, fly, show, clear, at, snap, turn,
    /** The fireball, drawn in front of the board while it flies: { img, pivot, x, y, scale, flip }, or null. */
    setBall(b) { ball = b && lively() ? b : null; if (ball) wake(); },
    flashStar,
    /** The same, under the rune board. */
    behind: {
      burst: (at, o) => burst(at, { ...o, back: true }), fly: (a, b, o) => fly(a, b, { ...o, back: true }),
      show: (ms, draw, rate) => show(ms, draw, rate, true), flashStar: (at, r, ms) => flashStar(at, r, ms, true),
    } };
}
