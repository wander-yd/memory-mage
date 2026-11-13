// 像素工坊: import → (optional) convert → edit each frame → export. Nothing is converted until a convert button is pressed.
import { blank, clone, fromDrawable, toCanvas, toBlob, crop, padBottomCentre, flipH, opaqueBounds, topColours, hex, unhex } from './image.js';
import { engineStatus, convertFrames } from './convert.js';
import * as store from './persist.js';
import { saveCustomClip } from '../shared/store.js';

const $ = (id) => document.getElementById(id);
const S = { src: null, srcName: 'sprite', frames: [], cur: 0, tool: 'pencil', colour: [210, 168, 90], playing: true, pf: 0, last: 0, busy: false, engines: {} };
const frame = () => S.frames[S.cur];
const say = (t) => { $('msg').textContent = t || ''; };
const num = (id) => Math.max(0, parseFloat($(id).value) || 0);

// ---------- import ----------
async function loadFile(file) {
  const bmp = await createImageBitmap(file);
  const img = fromDrawable(bmp); bmp.close && bmp.close(); return img;
}
function guessGrid(img) {
  const r = img.width / img.height;
  if (r >= 1.8) return [Math.round(r), 1];
  if (r <= 0.55) return [1, Math.round(1 / r)];
  return [1, 1];
}
function showSource(img, name, cols) {
  S.src = img; S.srcName = name;
  const [gc, gr] = cols ? [cols, 1] : guessGrid(img);
  $('cols').value = gc; $('rows').value = gr;
  for (const k of ['left', 'right', 'top', 'bottom']) $(k).value = 0;
  $('srcInfo').textContent = `${img.width}×${img.height}`;
  $('dropmsg').hidden = true; $('slice').disabled = false;
  drawSource();
}
function drawSource() {
  const c = $('src'), img = S.src; if (!img) return;
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d'); ctx.putImageData(img, 0, 0);
  const cols = Math.max(1, num('cols') | 0), rows = Math.max(1, num('rows') | 0);
  const L = num('left'), R = num('right'), T = num('top'), B = num('bottom');
  const cw = (img.width - L - R) / cols, ch = (img.height - T - B) / rows;
  ctx.strokeStyle = '#8a88ff'; ctx.lineWidth = Math.max(1, img.width / 400);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) ctx.strokeRect(L + x * cw, T + y * ch, cw, ch);
}
async function importFiles(files) {
  files = [...files].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return say('没有找到图片文件。');
  try {
    if (files.length > 1 && $('asFrames').checked) {
      const imgs = await Promise.all(files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(loadFile));
      const w = Math.max(...imgs.map((i) => i.width)), h = Math.max(...imgs.map((i) => i.height));
      setFrames(imgs.map((i) => padBottomCentre(i, w, h)));
      $('name').value = baseName(files[0].name);
      say(`导入了 ${imgs.length} 帧（${w}×${h}）。还没有转换。`);
      return;
    }
    showSource(await loadFile(files[0]), baseName(files[0].name));
    $('name').value = S.srcName;
    say('图已载入。检查网格线对不对，再按"切成帧"。');
  } catch (e) { say('这个文件打不开：' + e.message); }
}
const baseName = (n) => n.replace(/\.[^.]+$/, '').replace(/[^\w\-一-龥]+/g, '_').slice(0, 40) || 'sprite';

function sliceSource() {
  const img = S.src; if (!img) return;
  const cols = Math.max(1, num('cols') | 0), rows = Math.max(1, num('rows') | 0);
  const L = num('left') | 0, R = num('right') | 0, T = num('top') | 0, B = num('bottom') | 0;
  const cw = Math.floor((img.width - L - R) / cols), ch = Math.floor((img.height - T - B) / rows);
  if (cw < 1 || ch < 1) return say('裁边太多了，切不出帧。');
  const out = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) out.push(crop(img, L + x * cw, T + y * ch, cw, ch));
  setFrames(out);
  say(`切出 ${out.length} 帧，每帧 ${cw}×${ch}。还没有转换——需要的话按右边的"转换"。`);
}
function setFrames(imgs) {
  S.frames = imgs.map((i) => ({ orig: i, cur: clone(i), engine: null, undo: [], redo: [] }));
  S.cur = 0; S.pf = 0; refreshAll(); autosave();
}

// ---------- frames strip ----------
function renderStrip() {
  const strip = $('strip'); strip.textContent = '';
  S.frames.forEach((f, i) => {
    const b = document.createElement('button'); b.type = 'button';
    b.setAttribute('aria-pressed', i === S.cur); b.setAttribute('aria-label', `第 ${i + 1} 帧`);
    const c = toCanvas(f.cur); c.className = 'px';
    const s = document.createElement('small');
    s.innerHTML = `${i + 1}` + (f.engine ? ` <span class="tag">${f.engine === 'snapper' ? 'PS' : 'UF'}</span>` : '');
    b.append(c, s); b.onclick = () => { S.cur = i; renderStrip(); renderEditor(); };
    strip.append(b);
  });
  if (!S.frames.length) strip.innerHTML = '<p class="muted small" style="margin:auto">还没有帧。先在左边导入并切帧。</p>';
}
function updateThumb(i) {
  const b = $('strip').children[i]; if (!b) return;
  const old = b.querySelector('canvas'), c = toCanvas(S.frames[i].cur); c.className = 'px'; old.replaceWith(c);
}

// ---------- editor ----------
function zoomFor(f) {
  const z = +$('ezoom').value; if (z) return z;
  const box = $('ed').parentElement.clientWidth - 20;
  return Math.max(1, Math.min(24, Math.floor(Math.min(box / f.width, 560 / f.height))));
}
function renderEditor() {
  const c = $('ed'), f = frame();
  const has = !!f;
  for (const id of ['fDup', 'fDel', 'fLeft', 'fRight', 'fFlip', 'fRevert', 'undo', 'redo', 'dlFrame', 'dlSheet', 'dlZip', 'dlJson', 'toScene']) $(id).disabled = !has;
  $('convAll').disabled = $('convOne').disabled = !has || S.busy || !S.engines[engine()];
  $('revertAll').disabled = !has || S.busy;
  if (!has) { c.width = c.height = 0; $('frameInfo').textContent = ''; return; }
  $('undo').disabled = !f.undo.length; $('redo').disabled = !f.redo.length;
  const img = f.cur, z = zoomFor(img);
  c.width = img.width * z; c.height = img.height * z;
  const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false;
  if ($('onion').checked && S.frames.length > 1) {
    const p = S.frames[(S.cur - 1 + S.frames.length) % S.frames.length].cur;
    ctx.globalAlpha = 0.3; ctx.drawImage(toCanvas(p), 0, 0, p.width * z, p.height * z); ctx.globalAlpha = 1;
  }
  ctx.drawImage(toCanvas(img), 0, 0, c.width, c.height);
  if ($('gridOn').checked && z >= 6) {
    ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 0; x <= img.width; x++) { ctx.moveTo(x * z + 0.5, 0); ctx.lineTo(x * z + 0.5, c.height); }
    for (let y = 0; y <= img.height; y++) { ctx.moveTo(0, y * z + 0.5); ctx.lineTo(c.width, y * z + 0.5); }
    ctx.stroke();
  }
  $('frameInfo').textContent = `第 ${S.cur + 1}/${S.frames.length} 帧 · ${img.width}×${img.height}` + (f.engine ? ` · 已用 ${f.engine === 'snapper' ? 'Pixel Snapper' : 'unfake'} 转换` : ' · 原图');
  renderPalette();
}
function renderPalette() {
  const pal = $('pal'); pal.textContent = '';
  const f = frame(); if (!f) return;
  for (const c of topColours([f.cur], 32)) {
    const b = document.createElement('button'); b.type = 'button'; b.style.background = hex(c); b.title = hex(c);
    b.onclick = () => setColour(c); pal.append(b);
  }
}
function setColour(c) { S.colour = c; $('colour').value = hex(c); $('colourHex').textContent = hex(c); }

function pxAt(e) {
  const c = $('ed'), r = c.getBoundingClientRect(), img = frame().cur;
  return [Math.floor((e.clientX - r.left) / r.width * img.width), Math.floor((e.clientY - r.top) / r.height * img.height)];
}
function setPx(img, x, y, rgba) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  img.data.set(rgba, (y * img.width + x) * 4);
}
function line(img, a, b, rgba) {
  let [x0, y0] = a; const [x1, y1] = b, dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) { setPx(img, x0, y0, rgba); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
}
function fill(img, x, y, rgba) {
  const w = img.width, h = img.height, d = img.data; if (x < 0 || y < 0 || x >= w || y >= h) return;
  const i0 = (y * w + x) * 4, t = [d[i0], d[i0 + 1], d[i0 + 2], d[i0 + 3]];
  const same = (i) => (t[3] === 0 ? d[i + 3] === 0 : d[i] === t[0] && d[i + 1] === t[1] && d[i + 2] === t[2] && d[i + 3] === t[3]);
  if (t.every((v, k) => v === rgba[k])) return;
  const st = [y * w + x], seen = new Uint8Array(w * h);
  while (st.length) {
    const p = st.pop(); if (seen[p]) continue; seen[p] = 1;
    if (!same(p * 4)) continue; d.set(rgba, p * 4);
    const px = p % w, py = (p / w) | 0;
    if (px > 0) st.push(p - 1); if (px < w - 1) st.push(p + 1); if (py > 0) st.push(p - w); if (py < h - 1) st.push(p + w);
  }
}
function pushUndo(f) { f.undo.push(clone(f.cur)); if (f.undo.length > 60) f.undo.shift(); f.redo = []; }
let drag = null;
function onDown(e) {
  const f = frame(); if (!f || e.button > 0) return;
  const p = pxAt(e), img = f.cur;
  if (S.tool === 'picker') {
    if (p[0] >= 0 && p[1] >= 0 && p[0] < img.width && p[1] < img.height) {
      const i = (p[1] * img.width + p[0]) * 4; if (img.data[i + 3]) setColour([img.data[i], img.data[i + 1], img.data[i + 2]]);
    }
    return;
  }
  pushUndo(f);
  const rgba = S.tool === 'eraser' ? [0, 0, 0, 0] : [...S.colour, 255];
  if (S.tool === 'fill') { fill(img, p[0], p[1], rgba); afterEdit(); return; }
  setPx(img, p[0], p[1], rgba); drag = { last: p, rgba };
  $('ed').setPointerCapture(e.pointerId); renderEditor();
}
function onMove(e) {
  const f = frame(); if (!f) return;
  const p = pxAt(e); $('cursor').textContent = `x ${p[0]}, y ${p[1]}`;
  if (!drag) return;
  line(f.cur, drag.last, p, drag.rgba); drag.last = p; renderEditor();
}
function onUp() { if (drag) { drag = null; afterEdit(); } }
function afterEdit() { renderEditor(); updateThumb(S.cur); autosave(); }
function undo() { const f = frame(); if (!f || !f.undo.length) return; f.redo.push(f.cur); f.cur = f.undo.pop(); afterEdit(); }
function redo() { const f = frame(); if (!f || !f.redo.length) return; f.undo.push(f.cur); f.cur = f.redo.pop(); afterEdit(); }

// ---------- frame operations ----------
function frameOp(op) {
  const f = frame(); if (!f) return;
  const i = S.cur, F = S.frames;
  if (op === 'dup') { F.splice(i + 1, 0, { orig: clone(f.orig), cur: clone(f.cur), engine: f.engine, undo: [], redo: [] }); S.cur = i + 1; }
  if (op === 'del') { F.splice(i, 1); S.cur = Math.min(i, F.length - 1); }
  if (op === 'left' && i > 0) { [F[i - 1], F[i]] = [F[i], F[i - 1]]; S.cur = i - 1; }
  if (op === 'right' && i < F.length - 1) { [F[i + 1], F[i]] = [F[i], F[i + 1]]; S.cur = i + 1; }
  if (op === 'flip') { pushUndo(f); f.cur = flipH(f.cur); f.orig = flipH(f.orig); }
  if (op === 'revert') { pushUndo(f); f.cur = clone(f.orig); f.engine = null; }
  refreshAll(); autosave();
}

// ---------- convert ----------
const engine = () => document.querySelector('input[name=engine]:checked').value;
async function runConvert(all) {
  if (!S.frames.length || S.busy) return;
  const idxs = all ? S.frames.map((_, i) => i) : [S.cur];
  S.busy = true; renderEditor();
  const name = engine() === 'snapper' ? 'Pixel Snapper' : 'unfake';
  for (const i of idxs) pushUndo(S.frames[i]);
  const keep = idxs.map((i) => S.frames[i].undo);
  try {
    const t0 = performance.now();
    await convertFrames(S.frames, idxs, {
      engine: engine(), colors: Math.max(2, num('colors') | 0), pixelSize: num('pixelSize'),
      bgMode: $('bgMode').value, tol: +$('tol').value, sharedPalette: $('shared').checked, paletteSize: Math.max(2, num('colors') | 0),
    }, (n, total) => say(n < total ? `${name} 正在转换第 ${n + 1}/${total} 帧……` : '正在统一尺寸和调色板……'));
    idxs.forEach((i, k) => { S.frames[i].undo = keep[k]; });
    const f = S.frames[idxs[0]].cur;
    say(`${name} 转换完成：${idxs.length} 帧，每帧 ${f.width}×${f.height}，用时 ${((performance.now() - t0) / 1000).toFixed(1)} 秒。不满意可以按"撤销"或换引擎再试。`);
  } catch (e) {
    say(`${name} 转换失败：${e.message}。可以换另一个引擎，或手动填像素块大小再试。`);
  }
  S.busy = false; refreshAll(); autosave();
}
function revertAll() {
  for (const f of S.frames) { pushUndo(f); f.cur = clone(f.orig); f.engine = null; }
  refreshAll(); autosave(); say('所有帧都还原成原图了。');
}

// ---------- preview ----------
function tick(now) {
  requestAnimationFrame(tick);
  const c = $('pv'), F = S.frames;
  if (!F.length) { if (c.width) c.width = c.height = 0; return; }
  const fps = Math.max(1, Math.min(60, +$('fps').value || 12));
  if (S.playing && now - S.last >= 1000 / fps) { S.pf = (S.pf + 1) % F.length; S.last = now; }
  if (S.pf >= F.length) S.pf = 0;
  const w = Math.max(...F.map((f) => f.cur.width)), h = Math.max(...F.map((f) => f.cur.height));
  const z = Math.max(1, Math.min(+$('pzoom').value, Math.floor((c.parentElement.clientWidth - 20) / w)));
  if (c.width !== w * z || c.height !== h * z) { c.width = w * z; c.height = h * z; }
  const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, c.width, c.height);
  const img = F[S.pf].cur;
  ctx.drawImage(toCanvas(img), Math.floor((w - img.width) / 2) * z, (h - img.height) * z, img.width * z, img.height * z);
  if ($('guides').checked) {
    const b = opaqueBounds(F[0].cur), dy = h - F[0].cur.height;
    ctx.strokeStyle = 'rgba(255,199,137,.7)'; ctx.lineWidth = 1; ctx.beginPath();
    const fy = ((b ? b.y1 + 1 : F[0].cur.height) + dy) * z - 0.5; ctx.moveTo(0, fy); ctx.lineTo(c.width, fy);
    ctx.moveTo(c.width / 2 + 0.5, 0); ctx.lineTo(c.width / 2 + 0.5, c.height); ctx.stroke();
  }
}

// ---------- export ----------
function cell() { return [Math.max(...S.frames.map((f) => f.cur.width)), Math.max(...S.frames.map((f) => f.cur.height))]; }
function layout() {
  const n = S.frames.length, want = num('sheetCols') | 0;
  const cols = Math.min(n, want > 0 ? want : (n <= 16 ? n : 8));
  return { cols, rows: Math.ceil(n / cols) };
}
function sheet() {
  const [w, h] = cell(), { cols, rows } = layout(), out = blank(w * cols, h * rows);
  S.frames.forEach((f, i) => {
    const im = padBottomCentre(f.cur, w, h), ox = (i % cols) * w, oy = Math.floor(i / cols) * h;
    for (let y = 0; y < h; y++) out.data.set(im.data.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * out.width + ox) * 4);
  });
  return out;
}
function meta() {
  const [w, h] = cell(), { cols, rows } = layout(), sc = +$('scale').value;
  const b = opaqueBounds(padBottomCentre(S.frames[0].cur, w, h));
  return { name: fileName(), image: fileName() + '.png', frames: S.frames.length, cols, rows, frame_w: w, frame_h: h, scale: sc,
    fps: +$('fps').value || 12, anchor_feet_px: [Math.round(w / 2), b ? b.y1 + 1 : h],
    engines: S.frames.map((f) => f.engine || 'none') };
}
const fileName = () => baseName($('name').value || 'sprite');
async function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const pad2 = (i) => String(i + 1).padStart(2, '0');
async function dlZip() {
  if (!window.JSZip) return say('ZIP 组件还没载入，请稍后再试（需要联网）。');
  const zip = new window.JSZip(), sc = +$('scale').value, [w, h] = cell();
  for (let i = 0; i < S.frames.length; i++) zip.file(`${fileName()}_${pad2(i)}.png`, await toBlob(padBottomCentre(S.frames[i].cur, w, h), sc));
  zip.file(fileName() + '.png', await toBlob(sheet(), sc));
  zip.file(fileName() + '.json', JSON.stringify(meta(), null, 2));
  download(await zip.generateAsync({ type: 'blob' }), fileName() + '.zip');
}
function toScene() {
  const m = meta(), s = sheet(), b = opaqueBounds(padBottomCentre(S.frames[0].cur, m.frame_w, m.frame_h));
  const tall = b ? b.y1 - b.y0 + 1 : m.frame_h;
  const ok = saveCustomClip({ name: m.name, dataUrl: toCanvas(s).toDataURL('image/png'), cols: m.cols, rows: m.rows, frames: m.frames, fps: m.fps,
    frameW: m.frame_w, frameH: m.frame_h, anchor: m.anchor_feet_px, scale: Math.round(380 / tall * 100) / 100 });
  if (ok) location.href = 'index.html'; else say('这张 sheet 太大，浏览器存不下。可以先转换成像素画（会小很多）再试。');
}

// ---------- persistence ----------
let saveTimer = 0;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (S.frames.length) store.save({ name: $('name').value, fps: +$('fps').value, frames: S.frames }); else store.clear(); }, 800);
}

function refreshAll() { renderStrip(); renderEditor(); }

// ---------- wiring ----------
$('browse').onclick = () => $('file').click();
$('file').onchange = (e) => { importFiles(e.target.files); e.target.value = ''; };
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); importFiles(e.dataTransfer.files); });
document.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) importFiles(fs); });
document.querySelectorAll('[data-sample]').forEach((b) => b.onclick = async () => {
  try {
    const blob = await (await fetch(`assets/samples/${b.dataset.sample}.png`)).blob();
    const img = await loadFile(blob); showSource(img, b.dataset.sample, b.dataset.cols ? +b.dataset.cols : 0);
    $('name').value = b.dataset.sample; say('示例已载入。按"切成帧"开始。');
  } catch (e) { say('示例载入失败：' + e.message); }
});
for (const id of ['cols', 'rows', 'left', 'right', 'top', 'bottom']) $(id).addEventListener('input', drawSource);
$('slice').onclick = sliceSource;
$('fDup').onclick = () => frameOp('dup'); $('fDel').onclick = () => frameOp('del');
$('fLeft').onclick = () => frameOp('left'); $('fRight').onclick = () => frameOp('right');
$('fFlip').onclick = () => frameOp('flip'); $('fRevert').onclick = () => frameOp('revert');
document.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => setTool(b.dataset.tool));
function setTool(t) { S.tool = t; document.querySelectorAll('[data-tool]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.tool === t)); }
$('undo').onclick = undo; $('redo').onclick = redo;
for (const id of ['onion', 'gridOn', 'ezoom']) $(id).addEventListener('input', renderEditor);
$('colour').addEventListener('input', (e) => setColour(unhex(e.target.value)));
const ed = $('ed');
ed.addEventListener('pointerdown', onDown); ed.addEventListener('pointermove', onMove);
ed.addEventListener('pointerup', onUp); ed.addEventListener('pointercancel', onUp);
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,select,textarea')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  const tool = { b: 'pencil', e: 'eraser', i: 'picker', g: 'fill' }[k]; if (tool) setTool(tool);
  if (k === 'arrowleft' && S.frames.length) { S.cur = (S.cur - 1 + S.frames.length) % S.frames.length; refreshAll(); }
  if (k === 'arrowright' && S.frames.length) { S.cur = (S.cur + 1) % S.frames.length; refreshAll(); }
});
document.querySelectorAll('input[name=engine]').forEach((r) => r.addEventListener('change', renderEditor));
$('tol').addEventListener('input', () => { $('tolOut').textContent = $('tol').value; });
$('convAll').onclick = () => runConvert(true); $('convOne').onclick = () => runConvert(false);
$('revertAll').onclick = revertAll;
$('play').onclick = () => { S.playing = !S.playing; $('play').textContent = S.playing ? '暂停' : '播放'; };
$('fps').addEventListener('input', autosave); $('name').addEventListener('input', autosave);
$('dlFrame').onclick = async () => download(await toBlob(frame().cur, +$('scale').value), `${fileName()}_${pad2(S.cur)}.png`);
$('dlSheet').onclick = async () => download(await toBlob(sheet(), +$('scale').value), fileName() + '.png');
$('dlZip').onclick = dlZip;
$('dlJson').onclick = () => download(new Blob([JSON.stringify(meta(), null, 2)], { type: 'application/json' }), fileName() + '.json');
$('toScene').onclick = toScene;
let clearArmed = 0;
$('clearAll').onclick = () => {
  if (Date.now() - clearArmed > 3000) { clearArmed = Date.now(); $('clearAll').textContent = '再按一次确认清空'; setTimeout(() => { $('clearAll').textContent = '清空，重新开始'; }, 3000); return; }
  S.frames = []; S.src = null; $('src').width = 0; $('dropmsg').hidden = false; $('slice').disabled = true; $('srcInfo').textContent = '还没有图片';
  $('clearAll').textContent = '清空，重新开始'; store.clear(); refreshAll(); say('已清空。');
};
window.addEventListener('resize', renderEditor);

// ---------- start ----------
(async () => {
  refreshAll(); requestAnimationFrame(tick);
  const saved = await store.load();
  if (saved) {
    S.frames = saved.frames; $('name').value = saved.name || 'sprite'; if (saved.fps) $('fps').value = saved.fps;
    refreshAll(); say(`已恢复上次的 ${saved.frames.length} 帧（${new Date(saved.savedAt).toLocaleString()}）。`);
  }
  try {
    S.engines = await engineStatus();
    const r = (v) => document.querySelector(`input[name=engine][value=${v}]`);
    r('snapper').disabled = !S.engines.snapper; r('unfake').disabled = !S.engines.unfake;
    if (!S.engines.snapper && S.engines.unfake) r('unfake').checked = true;
    $('engineNote').textContent = S.engines.snapper && S.engines.unfake
      ? 'Pixel Snapper 适合大多数 AI 生成的图；如果格子没对齐或颜色乱，试试 unfake。'
      : S.engines.snapper || S.engines.unfake ? `只有 ${S.engines.snapper ? 'Pixel Snapper' : 'unfake'} 可用。` : '两个转换组件都没载入，只能手动编辑。';
  } catch (e) { $('engineNote').textContent = '转换组件载入失败：' + e.message; }
  renderEditor();
  window.__ws = S;
})();
