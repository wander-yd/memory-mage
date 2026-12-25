import { t, onLanguageChange, translateElements } from '../shared/i18n.js';
// In-game rune UI: the floating 7×7 board, hover-and-type input, clock, toasts, buff chips and the constellation puzzle.
// Pure DOM, no frameworks. Nothing here knows about networking: main.js feeds it state and handles what it reports.
import { GRID, WRONG_LOCK_MS } from './config.js';
import { allCoordinates } from './board.js';
import { makeConstellation, createProgress, FIELD, MIN_GAP } from './constellation.js';

const SUIT = { H: '♥', D: '♦', S: '♠', C: '♣' };
const NET_GIVE_UP = 20;
const TYPE_NAME = { get word() { return t("rune.word"); }, get number() { return t("rune.number"); }, get poker() { return t("rune.card"); } };
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

/** What a rune looks like face-up. Poker cards show a suit symbol; you still type the suit's first letter (7H). */
function face(r) {
  if (r.type !== 'poker') return { text: r.value.toUpperCase(), html: null };
  const rank = r.value.slice(0, -1), suit = r.value.slice(-1);
  return { text: rank + SUIT[suit], html: `${rank}<i class="s${suit}">${SUIT[suit]}</i>` };
}
/** Text size by answer length. A look can use --len (the length) to set its own. */
const fontFor = (n) => (n <= 4 ? 27 : n <= 5 ? 23 : n <= 6 ? 20 : n <= 7 ? 17 : n <= 8 ? 15 : 13);   // capitals are wide

export function mountRuneUi(root, { canAct, onType, onConstellationDone, onStar = () => {}, onNoCell = () => {}, isMenuOpen = () => false, now = () => Date.now(),
  lively = () => false, onKey = () => {}, onClaimed = () => {} }) {
  const cols = GRID.cols, rows = Array.from({ length: GRID.rows }, (_, i) => i + 1);
  root.innerHTML = `
    <div class="rune-edge" aria-hidden="true"></div>
    <div class="rune-clock" aria-live="off"><span class="lab"></span><span class="t"></span></div>
    <div class="rune-badges a"></div><div class="rune-badges b"></div>
    <div class="rune-score" hidden><span class="lab"></span><b></b><i class="gain"></i></div>
    <div class="rune-board" role="group" data-i18n-aria="rune.board" aria-label="${t("rune.board")}">
      <div class="axis cols" aria-hidden="true">${cols.map((c) => `<span>${c}</span>`).join('')}</div>
      <div class="axis rows" aria-hidden="true">${rows.map((r) => `<span>${r}</span>`).join('')}</div>
      <div class="cells"></div>
    </div>
    <div class="rune-toast" role="status" aria-live="polite"></div>
    <div class="rune-hint" role="status" aria-live="polite" hidden></div>
    <div class="rune-tip" aria-hidden="true" hidden data-i18n="rune.cardTip">${t("rune.cardTip")}</div>
    <div class="rune-count" hidden aria-live="assertive"><b></b><span data-i18n="phase.starting">${t("phase.starting")}</span></div>
    <div class="rune-net" hidden role="status"></div>
    <div class="constellation" hidden role="dialog" data-i18n-aria="seal.name" aria-label="${t("seal.name")}"><div class="ct"></div><svg viewBox="0 0 ${FIELD.w} ${FIELD.h}" preserveAspectRatio="xMidYMid meet"></svg></div>`;
  const $ = (s) => root.querySelector(s);
  const grid = $('.cells'), clock = $('.rune-clock'), toastEl = $('.rune-toast'), cs = $('.constellation'), svg = cs.querySelector('svg');
  const cells = new Map();
  let repaintSeal = () => {}, hintText = null;
  onLanguageChange(() => {
    translateElements(root);
    for (const coordinate of cells.keys()) paintCell(coordinate);
    repaintSeal();
    if (typeof hintText === 'function') $('.rune-hint').textContent = hintText();
    toastEl.replaceChildren();
  });
  translateElements(root);
  // Occupied cells are laid out by coordinate (column letter, row number); each one floats on its own slow cycle.
  for (const r of rows) for (const c of cols) {
    const coord = c + r, cell = el(`<div class="cell" data-c="${coord}" data-state="empty">
      <div class="rune"><span class="txt"></span></div></div>`);
    const rune = cell.querySelector('.rune');
    rune.style.setProperty('--fd', (5 + Math.random() * 4).toFixed(2) + 's');
    rune.style.setProperty('--fdel', (-Math.random() * 8).toFixed(2) + 's');
    rune.style.setProperty('--fx', ((Math.random() - 0.5) * 4).toFixed(2) + 'px');
    rune.style.setProperty('--fy', (2 + Math.random() * 3).toFixed(2) + 'px');
    rune.style.setProperty('--fr', ((Math.random() - 0.5) * 1.2).toFixed(2) + 'deg');
    grid.append(cell); cells.set(coord, cell);
  }

  const S = { sel: null, buf: '', phase: 'WAITING', blocked: false, runes: new Map(), pending: new Set(), hover: null, locks: new Map() };
  const locked = (coord) => (S.locks.get(coord) || 0) > now();
  const selectable = (coord) => { const r = S.runes.get(coord); return !!r && !r.claimedBy && !S.pending.has(coord); };

  // ---------- movement (only when lively) ----------
  const spot = (coord) => [cols.indexOf(coord[0]), +coord.slice(1) - 1];
  const move = (node, frames, ms, more = {}) => { if (lively()) node.animate?.(frames, { duration: ms, easing: 'ease-out', fill: 'backwards', ...more }); };
  /** Runes light up from the middle outwards. The wave is short: it takes no real time away from memorizing. */
  function lightUp(coord) {
    const [x, y] = spot(coord), rune = cells.get(coord).querySelector('.rune'), delay = Math.hypot(x - 3, y - 3) * 40;
    move(rune, [{ transform: 'scale(0)', filter: 'brightness(2.2)' }, { transform: 'scale(1.18)', filter: 'brightness(1.8)', offset: 0.6 }, { transform: 'none', filter: 'none' }], 240, { delay });
  }
  /** Tiles turn over, row after row. The new side is already in the page; the old one is gone at once, so nothing can be peeked at. */
  function flip(coord) {
    const [x, y] = spot(coord), cell = cells.get(coord), delay = (x + y) * 22;
    move(cell.querySelector('.rune'), [{ transform: 'none' }, { transform: 'translateY(-10%) scaleX(0)', offset: 0.45 }, { transform: 'none' }], 210, { delay });
    if (S.sel !== coord) move(cell.querySelector('.txt'), [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1, offset: 0.46 }, { opacity: 1 }], 210, { delay });
  }
  /** A claimed rune is stamped down and pushes its neighbours. */
  function stamp(coord) {
    const [x, y] = spot(coord);
    move(cells.get(coord).querySelector('.rune'), [{ transform: 'scale(1.45)', filter: 'brightness(3)' }, { transform: 'scale(.92)', filter: 'brightness(1.4)', offset: 0.55 }, { transform: 'none', filter: 'none' }], 210);
    for (const [other, cell] of cells) {
      const [ox, oy] = spot(other), dx = ox - x, dy = oy - y;
      if ((dx || dy) && Math.abs(dx) < 2 && Math.abs(dy) < 2) move(cell.querySelector('.rune'), [{ transform: 'none' }, { transform: `translate(${dx * 5}%,${dy * 9}%)`, offset: 0.3 }, { transform: 'none' }], 220, { delay: 70 });
    }
  }

  function paintCell(coord) {
    const cell = cells.get(coord), r = S.runes.get(coord), txt = cell.querySelector('.txt');
    const sel = S.sel === coord;
    const state = !r ? 'empty' : r.claimedBy ? 'claimed' : r.value !== undefined ? 'shown' : 'hidden';
    cell.dataset.state = state; cell.dataset.type = r ? r.type : '';
    cell.dataset.owner = r && r.claimedBy ? (r.claimedBy === 'player1' ? '0' : '1') : '';
    cell.classList.toggle('sel', sel); cell.classList.toggle('pending', S.pending.has(coord)); cell.classList.toggle('locked', locked(coord));
    let label = t("rune.emptyLabel", { coordinate: coord });
    if (r) label = t("rune.label", { coordinate: coord, type: TYPE_NAME[r.type], status: r.claimedBy ? t("rune.claimed") : state === "hidden" ? t("rune.hidden") : "" });
    cell.setAttribute('aria-label', label);
    if (state === 'empty') { txt.textContent = ''; return; }
    if (sel && state === 'hidden') {
      txt.textContent = S.buf; txt.style.setProperty('--len', Math.max(S.buf.length, 5)); txt.style.setProperty('--fs', `calc(${fontFor(Math.max(S.buf.length, 5))} * var(--u))`);
    } else if (r.value !== undefined) {                       // face-up: memorisation, claimed, or round end
      const f = face(r); if (f.html) txt.innerHTML = f.html; else txt.textContent = f.text;
      txt.style.setProperty('--len', f.text.length); txt.style.setProperty('--fs', `calc(${fontFor(f.text.length)} * var(--u))`);
    } else { txt.textContent = '?'; txt.style.setProperty('--len', 1); txt.style.setProperty('--fs', 'calc(24 * var(--u))'); }   // hidden: the answer is not in the page at all
  }
  function select(coord) {
    const next = coord && canAct() && selectable(coord) ? coord : null;
    if (next === S.sel) return;
    const prev = S.sel; S.sel = next; S.buf = '';             // moving to another cell starts a fresh answer
    if (prev) paintCell(prev); if (next) paintCell(next);
    root.querySelector('.rune-tip').hidden = !(next && S.runes.get(next)?.type === 'poker');   // how to type a card
  }
  // Remember the cell under the pointer even when claiming is off, so a resting mouse works the moment recall starts.
  grid.addEventListener('pointermove', (e) => { const c = e.target.closest('.cell'); S.hover = c ? c.dataset.c : null; select(S.hover); });
  grid.addEventListener('pointerleave', () => { S.hover = null; select(null); });
  grid.addEventListener('pointerdown', (e) => { const c = e.target.closest('.cell'); if (c) select(c.dataset.c); });   // touch: tap to select

  /** Typing goes straight to the hovered cell, in capitals. Only this player's screen ever shows it.
   *  Every change is sent to the Host, which claims the rune as soon as the text is right: no Enter needed. */
  document.addEventListener('keydown', (e) => {
    if (!canAct() || isMenuOpen() || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (!S.sel) { if (!e.repeat && /^[A-Za-z0-9]$/.test(e.key)) onNoCell(); return; }   // typing with the mouse off the board
    const coord = S.sel;
    if (e.key === 'Escape') return;                           // left alone: Esc exits full screen and closes the menu
    e.preventDefault();                                       // also swallows ' and / (quick-find), Space (scroll), Enter
    if (locked(coord)) return;
    let next = S.buf;
    if (e.key === 'Backspace') next = S.buf.slice(0, -1);
    else if (e.key === 'Delete') next = '';
    else if (e.key.length === 1 && /[A-Za-z0-9]/.test(e.key) && S.buf.length < 12) next = S.buf + e.key.toUpperCase();
    if (next === S.buf) return;
    const grew = next.length > S.buf.length;
    S.buf = next; paintCell(coord);
    if (grew) { move(cells.get(coord).querySelector('.txt'), [{ transform: 'scale(1.22)' }, { transform: 'none' }], 110); onKey(cells.get(coord)); }
    if (next && e.key !== 'Backspace' && e.key !== 'Delete') onType(coord, next);   // only growing text can become right
  }, true);

  const sealSince = new Map();                               // `${player}:${club id}` → when the seal badge first appeared
  const sealSecs = (t0) => `${Math.floor((now() - t0) / 1000)}s`;
  setInterval(() => {                                         // keep the seal badges' seconds ticking between redraws
    if (!sealSince.size) return;
    root.querySelectorAll('.chip.cl[data-since] b').forEach((b) => { b.textContent = sealSecs(+b.parentElement.dataset.since); });
  }, 250);

  const api = {
    /** Redraw the board from the client's authoritative view. */
    render(c) {
      const before = S.phase, owner = new Map([...S.runes].map(([k, r]) => [k, r.claimedBy]));
      S.phase = c.phase; S.blocked = !!c.challenge;
      S.runes = new Map((c.board?.runes || []).map((r) => [r.coordinate, r]));
      grid.parentElement.classList.toggle('recall', c.phase === 'RECALLING' && !c.challenge);
      grid.parentElement.classList.toggle('blocked', !!c.challenge);
      for (const coord of cells.keys()) paintCell(coord);
      for (const [coord, r] of S.runes) {
        if (before !== c.phase) {
          if (c.phase === 'MEMORIZING') lightUp(coord);
          else if (!r.claimedBy && (c.phase === 'RECALLING' || (before === 'RECALLING' && r.value !== undefined))) flip(coord);
        }
        if (before === 'RECALLING' && r.claimedBy && owner.has(coord) && !owner.get(coord)) { stamp(coord); onClaimed(cells.get(coord), r.claimedBy === 'player1' ? 0 : 1); }
      }
      if (S.sel && (!canAct() || !selectable(S.sel))) select(null);
      if (!S.sel && S.hover && canAct()) select(S.hover);
    },
    /** The Host answered what we typed. 'partial' means keep typing; 'wrong' clears the text and locks the cell briefly. */
    claimResult(coord, ok, reason) {
      if (ok || reason === 'partial') return;
      const cell = cells.get(coord);
      if (reason === 'wrong') {
        S.locks.set(coord, now() + WRONG_LOCK_MS);
        if (S.sel === coord) S.buf = '';
        const unlock = () => { paintCell(coord); if (locked(coord)) setTimeout(unlock, 100); };   // still locked: the game was paused
        setTimeout(unlock, WRONG_LOCK_MS + 20);
      }
      paintCell(coord);
      cell.classList.remove('bad'); void cell.offsetWidth; cell.classList.add('bad'); setTimeout(() => cell.classList.remove('bad'), 600);
    },
    /** "Opponent's connection is unstable" bar; seconds = how long they've been silent (null hides it). */
    setNetWarning(seconds) { const n = $('.rune-net'); n.hidden = seconds == null; if (seconds != null) n.textContent = t("link.warning", { seconds, limit: NET_GIVE_UP }); },
    /** Big centred number before a match starts (null hides it). */
    setCountdown(n) { const c = $('.rune-count'); c.hidden = n == null; if (n != null) c.querySelector('b').textContent = n; },
    setClock(label, seconds, low) {
      clock.hidden = seconds == null; if (seconds == null) return;
      const time = clock.querySelector('.t'), text = typeof seconds === 'number' ? seconds + 's' : seconds;
      if (low && time.textContent !== text) {                 // the last seconds beat
        move(time, [{ transform: 'scale(1.5)' }, { transform: 'scale(.94)', offset: 0.45 }, { transform: 'none' }], 240);
        const a = Math.max(0.2, 0.62 - seconds * 0.08);
        if (S.phase === 'RECALLING') move($('.rune-edge'), [{ opacity: a }, { opacity: a * 0.35, offset: 0.9 }, { opacity: 0 }], 1000);
      }
      clock.querySelector('.lab').textContent = label; time.textContent = text; clock.classList.toggle('low', !!low);
    },
    toast(text, kind = '') {
      const t = el(`<div class="tt ${kind}"></div>`); t.textContent = text; toastEl.replaceChildren(t); setTimeout(() => t.remove(), 1700);
    },
    setBadges(combat, you) {
      const live = new Set();
      combat.players.forEach((p, i) => {
        const chips = [];
        if (p.shield > 0) chips.push(`<span class="chip sh">${t("badge.shield", { shield: p.shield })}</span>`);
        if (p.spade) chips.push(`<span class="chip sp">${t("badge.spade", { multiplier: p.spade.toFixed(1) })}</span>`);
        if (p.club) {
          // How long this seal has lasted, counted from when this screen first showed it. Nothing is sent for it, so
          // it works the same online and against the computer, and says nothing about how long is left.
          const key = `${i}:${p.club.id}`; live.add(key);
          if (!sealSince.has(key)) sealSince.set(key, now());
          chips.push(`<span class="chip cl" data-since="${sealSince.get(key)}">${t("badge.seal", { stars: p.club.stars })} · <b>${sealSecs(sealSince.get(key))}</b></span>`);
        }
        $('.rune-badges.' + (i === 0 ? 'a' : 'b')).innerHTML = chips.join('');
      });
      for (const k of sealSince.keys()) if (!live.has(k)) sealSince.delete(k);
    },
    setStill(still) { root.classList.toggle('still', still); },
    /** Endless mode score under the clock: label ("第 3 波"), total, and "+18" floating up when points come in. null hides it. */
    setScore(label, score = 0, gain = 0) {
      const box = $('.rune-score'); box.hidden = label == null; if (label == null) return;
      box.querySelector('.lab').textContent = label; box.querySelector('b').textContent = Number(score).toLocaleString('en-US');
      if (gain > 0) { const g = box.querySelector('.gain'); g.textContent = '+' + gain; g.classList.remove('pop'); void g.offsetWidth; g.classList.add('pop'); }
    },
    /** A longer-lived explanation under the board (first-time help). Replaces any hint already showing. */
    hint(text, ms = 7000) {
      hintText = text;
      const h = $('.rune-hint'); h.textContent = typeof text === 'function' ? text() : text; h.hidden = false;
      clearTimeout(api._hintT); api._hintT = setTimeout(() => { h.hidden = true; }, ms);
    },
    show(visible) {
      grid.parentElement.hidden = !visible;
      if (!visible) { cs.hidden = true; $('.rune-hint').hidden = true; $('.rune-tip').hidden = true; }   // no leftover help over menus
    },
    /** Point at the one cell to type in (practice). null points at nothing. */
    setTarget(coord) { for (const [c, cell] of cells) cell.classList.toggle('target', c === coord); },
    /** New round or match: forget per-cell locks and typing. */
    clearInput() { S.locks.clear(); S.buf = ''; S.sel = null; },

    /** Show (or clear) the constellation puzzle for the local player. Safe to call on every state change. */
    showConstellation(challenge) {
      if (!challenge) { cs.hidden = true; delete cs.dataset.id; return; }
      if (cs.dataset.id === challenge.id && !cs.hidden) return;
      cs.dataset.id = challenge.id; cs.hidden = false; select(null);
      const stars = makeConstellation(challenge.stars, challenge.seed);
      const k = stars.length > 9 ? 0.75 : 1;                  // many stars sit closer together: draw them smaller
      const build = () => {
        const progress = createProgress(stars.length), NS = 'http://www.w3.org/2000/svg';
        const lines = stars.slice(1).map((s, i) => `<line data-l="${i}" x1="${stars[i].x}" y1="${stars[i].y}" x2="${s.x}" y2="${s.y}"/>`).join('');
        svg.innerHTML = `<g class="lines">${lines}</g>` + stars.map((s) => `<g class="star" data-i="${s.i}" transform="translate(${s.x} ${s.y})">
          <circle class="hit" r="${MIN_GAP * 0.7}"/><circle class="ring" r="${3.6 * k}"/><circle class="core" r="${1.7 * k}"/><text y="${-4.6 * k}" style="font-size:${3.4 * k}px">${s.i + 1}</text></g>`).join('');
        const paint = () => {
          svg.querySelectorAll('.star').forEach((g) => { const i = +g.dataset.i; g.classList.toggle('done', i < progress.next); g.classList.toggle('next', i === progress.next); });
          svg.querySelectorAll('line').forEach((l) => l.classList.toggle('on', +l.dataset.l < progress.next - 1));
          cs.querySelector('.ct').textContent = progress.done ? t("seal.done") : t("seal.instructions", { next: progress.next, count: stars.length });
        };
        // Input: click the stars in order, or hold the button and sweep across them.
        //  · reach: the nearest star within REACH units counts (stars are at least MIN_GAP apart, so this is never ambiguous)
        //  · a fast sweep is checked along the whole path between two pointer samples, so no star is skipped
        //  · a line follows the pointer from the last linked star, so you can see where the chain is going
        const REACH = MIN_GAP * 0.7;
        svg.insertAdjacentHTML('beforeend', '<line class="band" x1="0" y1="0" x2="0" y2="0" visibility="hidden"/>');
        const band = svg.querySelector('.band');
        const at = (e) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
        const nearest = (p) => stars.map((q) => ({ q, d: Math.hypot(q.x - p.x, q.y - p.y) })).filter((o) => o.d < REACH).sort((x, y) => x.d - y.d)[0]?.q;
        const flashWrong = (i) => { const g = svg.querySelector(`.star[data-i="${i}"]`); g.classList.remove('wrong'); void g.getBoundingClientRect(); g.classList.add('wrong'); };
        const tryAt = (p, isClick) => {
          if (progress.done) return;
          const s = nearest(p); if (!s) return;
          if (progress.hit(s.i)) {
            paint(); onStar(progress.next - 1);
            if (progress.done) {
              band.setAttribute('visibility', 'hidden');
              setTimeout(() => onConstellationDone(challenge.id), 350);
              setTimeout(() => { if (!cs.hidden && cs.dataset.id === challenge.id) build(); }, 2200);   // Host refused it (too fast)? try again
            }
          } else if (isClick && s.i >= progress.next) flashWrong(s.i);   // only a deliberate click on the wrong star is flagged
        };
        const moveBand = (p) => {
          if (progress.done || progress.next === 0) { band.setAttribute('visibility', 'hidden'); return; }
          const from = stars[progress.next - 1];
          band.setAttribute('x1', from.x); band.setAttribute('y1', from.y); band.setAttribute('x2', p.x); band.setAttribute('y2', p.y);
          band.setAttribute('visibility', 'visible');
        };
        let last = null;
        svg.onpointerdown = (e) => {
          try { svg.setPointerCapture(e.pointerId); } catch { /* not supported: plain moves still work */ }
          last = at(e); tryAt(last, true); moveBand(last);
        };
        svg.onpointermove = (e) => {
          const p = at(e);
          if (e.buttons && last) {                               // sweep: test every point along the segment, 1 unit apart
            const steps = Math.max(1, Math.ceil(Math.hypot(p.x - last.x, p.y - last.y)));
            for (let i = 1; i <= steps; i++) tryAt({ x: last.x + (p.x - last.x) * i / steps, y: last.y + (p.y - last.y) * i / steps }, false);
          }
          last = p; moveBand(p);
        };
        svg.onpointerup = svg.onpointercancel = () => { last = null; };
        svg.onpointerleave = () => band.setAttribute('visibility', 'hidden');
        repaintSeal = paint;
        paint();
      };
      build();
    },
  };
  return api;
}

