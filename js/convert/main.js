// Converter + checker UI. All image work is delegated to pipeline.js so preview and export can never disagree.
import { convert, suggestGrid, cellGeometry, DEFAULTS } from './pipeline.js';
import { saveCustomClip } from '../shared/store.js';

const $ = (id) => document.getElementById(id);
const NUM = ['cols', 'rows', 'left', 'top', 'right', 'bottom', 'block', 'ox', 'oy'];
const S = { items: [], cur: -1, result: null, frameCanvases: [], frame: 0, playing: true, last: 0, picking: false, timer: 0 };
const item = () => S.items[S.cur];

// ---------- loading ----------
function readImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve({ name: file.name, img }); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(file.name)); };
    img.src = url;
  });
}
function toSource(draw, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true }); draw(ctx);
  const d = ctx.getImageData(0, 0, w, h);
  return { canvas: c, image: { data: d.data, width: w, height: h } };
}
function addItem(name, src, params) {
  S.items.push({ name: name.replace(/\.[^/.]+$/, ''), ...src, params: { ...DEFAULTS, ...params }, thumb: src.canvas.toDataURL('image/png') });
}
async function loadFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.length) return;
  let loaded;
  try { loaded = await Promise.all(files.map(readImage)); } catch (e) { $('msg').textContent = '打不开这张图片：' + e.message; return; }
  S.items = []; S.cur = -1;
  if (loaded.length > 1 && $('asFrames').checked) {
    const w = Math.max(...loaded.map((l) => l.img.width)), h = Math.max(...loaded.map((l) => l.img.height));
    const perRow = Math.min(loaded.length, Math.max(1, Math.floor(8192 / w))), rows = Math.ceil(loaded.length / perRow);
    const src = toSource((ctx) => loaded.forEach((l, i) => ctx.drawImage(l.img, (i % perRow) * w, Math.floor(i / perRow) * h)), perRow * w, rows * h);
    addItem(loaded[0].name.replace(/[-_ ]?\d+(\.[^/.]+)?$/, '') || 'frames', src, { cols: perRow, rows });
  } else {
    for (const l of loaded) addItem(l.name, toSource((ctx) => ctx.drawImage(l.img, 0, 0), l.img.width, l.img.height), { cols: guessCols(l.img) });
  }
  select(0, true);
}
function guessCols(img) {
  const r = img.width / img.height;
  return r >= 1.5 ? Math.max(1, Math.round(r)) : 1;
}
async function loadSample() {
  const blob = await fetch('assets/sprites/sample_idle_green.png').then((r) => r.blob());
  const { img } = await readImage(new File([blob], 'red_mage_idle.png', { type: 'image/png' }));
  S.items = []; S.cur = -1;
  addItem('red_mage_idle.png', toSource((ctx) => ctx.drawImage(img, 0, 0), img.width, img.height), { cols: 9 });
  select(0, true);
}

// ---------- params <-> inputs ----------
function select(i, detect) {
  S.cur = i; const it = item(), p = it.params;
  if (detect) autoDetect(false);
  NUM.forEach((k) => { $(k).value = p[k]; });
  document.querySelector(`input[name=bg][value=${p.bgMode}]`).checked = true;
  $('tol').value = p.tol; $('tolOut').textContent = p.tol;
  $('palOn').checked = p.paletteOn; $('palN').value = p.paletteSize; $('palN').disabled = !p.paletteOn; $('palOut').textContent = p.paletteSize + ' 色';
  $('canvas').value = String(p.canvas); $('trim').checked = p.trim; $('fps').value = p.fps; $('name').value = it.name;
  $('drop').hidden = true;
  $('srcInfo').textContent = `${it.image.width} × ${it.image.height} 像素`;
  renderQueue(); run();
}
function readInputs() {
  const p = item().params, n = (id, lo, hi) => Math.max(lo, Math.min(hi, Number($(id).value) || lo));
  p.cols = Math.round(n('cols', 1, 64)); p.rows = Math.round(n('rows', 1, 32));
  ['left', 'top', 'right', 'bottom'].forEach((k) => { p[k] = Math.round(n(k, 0, 1e5)); });
  p.block = n('block', 1, 64); p.ox = n('ox', 0, 64); p.oy = n('oy', 0, 64);
  p.bgMode = document.querySelector('input[name=bg]:checked').value; p.tol = n('tol', 0, 80);
  p.paletteOn = $('palOn').checked; p.paletteSize = n('palN', 4, 64);
  p.canvas = Number($('canvas').value); p.trim = $('trim').checked; p.fps = Math.round(n('fps', 1, 60));
  item().name = $('name').value.trim().replace(/[^\w\-]+/g, '_') || 'sprite';
}
function autoDetect(announce) {
  const it = item(), g = suggestGrid(it.image, it.params);
  if (g.size > 1) { Object.assign(it.params, { block: g.size, ox: g.ox, oy: g.oy }); ['block', 'ox', 'oy'].forEach((k) => { $(k).value = it.params[k]; }); }
  if (announce) $('msg').textContent = g.size > 1 ? `检测到大约每 ${g.size} 个像素一格。不准的话请手动微调。` : '没检测到规则的像素格。这张图可能已经是真实分辨率，或者不是像素画。';
}

// ---------- processing ----------
function schedule() { if (S.cur < 0) return; readInputs(); clearTimeout(S.timer); S.timer = setTimeout(run, 70); }
function run() {
  const it = item(); if (!it) return;
  const r = convert(it.image, it.params); S.result = r;
  $('msg').textContent = r.message;
  S.frameCanvases = r.frames.map((f) => {
    const c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
    c.getContext('2d').putImageData(new ImageData(f.data, f.width, f.height), 0, 0); return c;
  });
  S.frame = Math.min(S.frame, Math.max(0, r.frames.length - 1));
  const col = r.bgColor;
  $('swatch').style.background = col && it.params.bgMode !== 'none' ? `rgb(${col.join(',')})` : 'transparent';
  $('bgText').textContent = it.params.bgMode === 'none' ? '不去背景' : !col ? '没找到' : (it.params.bgColor ? '手选 ' : '自动 ') + `rgb(${col.join(', ')})`;
  $('pal').replaceChildren(...r.palette.map((c) => { const i = document.createElement('i'); i.style.background = `rgb(${c.join(',')})`; return i; }));
  $('outInfo').textContent = r.frames.length ? `${r.frames.length} 帧，每帧 ${r.frameW} × ${r.frameH} 格` : '';
  const strip = $('strip'); strip.replaceChildren();
  S.frameCanvases.forEach((c, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', `第 ${i + 1} 帧`);
    const v = document.createElement('canvas'); v.width = c.width; v.height = c.height; v.className = 'px'; v.getContext('2d').drawImage(c, 0, 0);
    b.appendChild(v); b.addEventListener('click', () => { setPlaying(false); S.frame = i; drawStage(); }); strip.appendChild(b);
  });
  renderSource(); drawStage();
}

// ---------- drawing ----------
function renderSource() {
  const it = item(); if (!it) return; const { width: w, height: h } = it.image, p = it.params;
  const c = $('src'), ctx = c.getContext('2d'); c.width = w; c.height = h;
  const fit = $('viewport').clientWidth - 2, scale = w > fit ? fit / w : Math.max(1, Math.min(4, Math.floor(fit / w)));
  c.style.width = Math.round(w * scale) + 'px';
  ctx.drawImage(it.canvas, 0, 0);
  const g = cellGeometry(w, h, p); if (!g || !$('showGrid').checked) return;
  ctx.fillStyle = '#0009';
  ctx.fillRect(0, 0, w, p.top); ctx.fillRect(0, h - p.bottom, w, p.bottom); ctx.fillRect(0, 0, p.left, h); ctx.fillRect(w - p.right, 0, p.right, h);
  ctx.strokeStyle = '#8a88ff'; ctx.lineWidth = Math.max(1, 1 / scale);
  ctx.beginPath();
  for (let i = 0; i <= p.cols; i++) { const x = p.left + i * g.cw; ctx.moveTo(x, p.top); ctx.lineTo(x, h - p.bottom); }
  for (let j = 0; j <= p.rows; j++) { const y = p.top + j * g.ch; ctx.moveTo(p.left, y); ctx.lineTo(w - p.right, y); }
  ctx.stroke();
  ctx.fillStyle = '#8a88ff33'; ctx.fillRect(p.left + (S.frame % p.cols) * g.cw, p.top + Math.floor(S.frame / p.cols) * g.ch, g.cw, g.ch);
}
function drawStage() {
  const r = S.result, c = $('stage'), ctx = c.getContext('2d');
  if (!r || !r.frames.length) { c.width = c.height = 1; return; }
  const z = Number($('zoom').value); c.width = r.frameW * z; c.height = r.frameH * z;
  ctx.imageSmoothingEnabled = false; ctx.drawImage(S.frameCanvases[S.frame], 0, 0, c.width, c.height);
  const y = Math.min(c.height - 0.5, Math.round(c.height * Number($('guide').value) / 100) + 0.5);
  ctx.strokeStyle = '#6fe1dc'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(c.width, y); ctx.stroke();
  ctx.setLineDash([4, 6]); ctx.strokeStyle = '#ffffff66'; ctx.beginPath(); ctx.moveTo(c.width / 2, 0); ctx.lineTo(c.width / 2, c.height); ctx.stroke();
  [...$('strip').children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === S.frame)));
  $('frameInfo').textContent = `第 ${S.frame + 1} / ${r.frames.length} 帧。青色横线是脚底线，虚线是中线，它们固定不动。看角色有没有忽大忽小、脚有没有滑动、哪一帧突然跳。`;
}
function renderQueue() {
  const q = $('queue'); q.hidden = S.items.length < 2; q.replaceChildren();
  S.items.forEach((it, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.title = it.name; b.setAttribute('aria-pressed', String(i === S.cur));
    const im = document.createElement('img'); im.src = it.thumb; im.alt = it.name; b.appendChild(im);
    b.addEventListener('click', () => select(i, false)); q.appendChild(b);
  });
}
function setPlaying(v) { S.playing = v; S.last = performance.now(); $('play').textContent = v ? '暂停' : '播放'; }
function step(d) { const n = S.result ? S.result.frames.length : 0; if (!n) return; setPlaying(false); S.frame = (S.frame + d + n) % n; drawStage(); }
function tick(now) {
  const n = S.result ? S.result.frames.length : 0, fps = Math.max(1, Math.min(60, Number($('fps').value) || 12));
  if (S.playing && n > 1 && now - S.last >= 1000 / fps) { S.frame = (S.frame + 1) % n; S.last = now; drawStage(); }
  requestAnimationFrame(tick);
}

// ---------- export ----------
function sheetLayout() { const n = S.result.frames.length, cols = n <= 16 ? n : 8; return { n, cols, rows: Math.ceil(n / cols) }; }
function sheetCanvas() {
  const r = S.result, L = sheetLayout(), c = document.createElement('canvas'); c.width = L.cols * r.frameW; c.height = L.rows * r.frameH;
  const ctx = c.getContext('2d'); S.frameCanvases.forEach((f, i) => ctx.drawImage(f, (i % L.cols) * r.frameW, Math.floor(i / L.cols) * r.frameH));
  return c;
}
function meta() {
  const r = S.result, L = sheetLayout(), it = item();
  return { image: it.name + '.png', frames: L.n, cols: L.cols, rows: L.rows, frame_w: r.frameW, frame_h: r.frameH, fps: it.params.fps, loop: true,
    anchor_feet_px: r.anchor, source_block_px: it.params.block, palette: r.palette.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')) };
}
function save(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000); $('outMsg').textContent = '已下载 ' + name;
}
const ready = () => { if (S.result && S.result.frames.length) return true; $('outMsg').textContent = '还没有可导出的帧。'; return false; };
const pngBlob = (c) => new Promise((res) => c.toBlob(res, 'image/png'));

$('dlSheet').addEventListener('click', async () => { if (ready()) save(await pngBlob(sheetCanvas()), item().name + '.png'); });
$('dlJson').addEventListener('click', () => { if (ready()) save(new Blob([JSON.stringify(meta(), null, 1)], { type: 'application/json' }), item().name + '.json'); });
$('dlZip').addEventListener('click', async () => {
  if (!ready()) return;
  if (!window.JSZip) { $('outMsg').textContent = '打包组件没有加载出来，请检查网络后刷新。sheet 和数据文件仍然可以下载。'; return; }
  const zip = new window.JSZip(), name = item().name;
  for (let i = 0; i < S.frameCanvases.length; i++) zip.file(`${name}_${String(i + 1).padStart(2, '0')}.png`, await pngBlob(S.frameCanvases[i]));
  zip.file(name + '.png', await pngBlob(sheetCanvas())); zip.file(name + '.json', JSON.stringify(meta(), null, 1));
  save(await zip.generateAsync({ type: 'blob' }), name + '_frames.zip');
});
$('toScene').addEventListener('click', () => {
  if (!ready()) return;
  const m = meta(), block = item().params.block;
  const ok = saveCustomClip({ name: item().name, dataUrl: sheetCanvas().toDataURL('image/png'), cols: m.cols, rows: m.rows, frames: m.frames, fps: m.fps,
    frameW: m.frame_w, frameH: m.frame_h, anchor: m.anchor_feet_px, scale: block > 1 ? Math.min(14, Math.max(1, Math.round(block * 2.5) / 2)) : 4 });
  if (ok) location.href = 'index.html'; else $('outMsg').textContent = '这张 sheet 太大，浏览器存不下。请缩小画布或减少帧数。';
});

// ---------- wiring ----------
[...NUM, 'tol', 'palN', 'canvas', 'fps', 'name'].forEach((id) => $(id).addEventListener('input', () => {
  $('tolOut').textContent = $('tol').value; $('palOut').textContent = $('palN').value + ' 色'; schedule(); }));
['palOn', 'trim'].forEach((id) => $(id).addEventListener('change', () => { $('palN').disabled = !$('palOn').checked; schedule(); }));
document.querySelectorAll('input[name=bg]').forEach((r) => r.addEventListener('change', schedule));
$('showGrid').addEventListener('change', renderSource);
['zoom', 'guide'].forEach((id) => $(id).addEventListener('input', drawStage));
$('detect').addEventListener('click', () => { if (S.cur < 0) return; readInputs(); autoDetect(true); run(); });
$('reset').addEventListener('click', () => { if (S.cur < 0) return; const it = item(); it.params = { ...DEFAULTS, cols: it.params.cols, rows: it.params.rows }; select(S.cur, true); });
$('play').addEventListener('click', () => setPlaying(!S.playing));
$('prev').addEventListener('click', () => step(-1)); $('next').addEventListener('click', () => step(1));
$('browse').addEventListener('click', () => $('file').click()); $('browse2').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => { loadFiles($('file').files); $('file').value = ''; });
$('sample').addEventListener('click', loadSample);
const vp = $('viewport');
vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('over'); });
vp.addEventListener('dragleave', () => vp.classList.remove('over'));
vp.addEventListener('drop', (e) => { e.preventDefault(); vp.classList.remove('over'); loadFiles(e.dataTransfer.files); });
$('pick').addEventListener('click', () => { S.picking = !S.picking; $('pick').setAttribute('aria-pressed', String(S.picking)); $('src').style.cursor = S.picking ? 'crosshair' : ''; });
$('src').addEventListener('click', (e) => {
  const it = item(); if (!it) return;
  const b = $('src').getBoundingClientRect(), x = Math.floor((e.clientX - b.left) * it.image.width / b.width), y = Math.floor((e.clientY - b.top) * it.image.height / b.height);
  if (S.picking) {
    const i = (y * it.image.width + x) * 4; it.params.bgColor = [it.image.data[i], it.image.data[i + 1], it.image.data[i + 2]];
    S.picking = false; $('pick').setAttribute('aria-pressed', 'false'); $('src').style.cursor = ''; run(); return;
  }
  const p = it.params, g = cellGeometry(it.image.width, it.image.height, p); if (!g) return;
  const c = Math.floor((x - p.left) / g.cw), r = Math.floor((y - p.top) / g.ch);
  if (c >= 0 && c < p.cols && r >= 0 && r < p.rows) { setPlaying(false); S.frame = r * p.cols + c; drawStage(); renderSource(); }
});
window.addEventListener('resize', renderSource);

loadSample().catch(() => { $('msg').textContent = '示例没有加载出来，请直接上传你的图片。'; });
requestAnimationFrame(tick);
