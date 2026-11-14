// Full-screen toggle for the stage. Uses the browser's real full screen where it exists;
// iPhone Safari has none for page elements, so there the box is pinned over the whole window instead.
export function mountFullscreen(box, button) {
  if (!box || !button) return;
  mountStageFit(box);
  const req = box.requestFullscreen || box.webkitRequestFullscreen;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  const isOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement) || box.classList.contains('pseudo-fs');
  const pseudo = (on) => { box.classList.toggle('pseudo-fs', on); document.body.classList.toggle('no-scroll', on); sync(); };
  const sync = () => { const on = isOn(); button.textContent = on ? '退出全屏' : '全屏'; button.setAttribute('aria-pressed', String(on)); window.dispatchEvent(new Event('resize')); };
  function toggle() {
    setTimeout(sync, 400); setTimeout(sync, 1200);
    if (box.classList.contains('pseudo-fs')) return pseudo(false);
    if (document.fullscreenElement || document.webkitFullscreenElement) return exit.call(document);
    if (req) { const p = req.call(box); if (p && p.catch) p.catch(() => pseudo(true)); } else pseudo(true);
  }
  button.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  button.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.addEventListener('fullscreenchange', sync); document.addEventListener('webkitfullscreenchange', sync);
  document.addEventListener('keydown', (e) => {
    if ((e.target.matches && e.target.matches('input,textarea,select')) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggle(); }
    if (e.key === 'Escape' && box.classList.contains('pseudo-fs')) pseudo(false);
  });
  window.addEventListener('resize', () => { const on = isOn(); if (button.getAttribute('aria-pressed') !== String(on)) sync(); });
  sync();
}


/** Fit the scene inside the browser content area without changing canvas resolution. */
export function mountStageFit(box) {
  const stage = box.querySelector('.stage');
  if (!stage) return;
  const panel = box.querySelector('.duel-panel');
  function fit() {
    const full = document.fullscreenElement === box || document.webkitFullscreenElement === box || box.classList.contains('pseudo-fs');
    const viewport = window.visualViewport;
    const height = viewport ? viewport.height : window.innerHeight;
    const width = viewport ? viewport.width : window.innerWidth;
    // Document position stays stable while scrolling through preview controls.
    const top = full ? 12 : stage.getBoundingClientRect().top + window.scrollY;
    const reserve = full && panel ? Math.min(panel.scrollHeight + 2, height * 0.42) + 12 : 0;
    const availableHeight = Math.max(0, height - top - (full ? 12 : 16) - reserve);
    const availableWidth = full ? Math.min(box.clientWidth, width) - 24 : box.clientWidth;
    const fitted = Math.max(0, Math.min(availableWidth, availableHeight * 1672 / 941));
    const value = fitted.toFixed(2) + 'px';
    if (box.style.getPropertyValue('--stage-width') !== value) box.style.setProperty('--stage-width', value);
  }
  let pending = false;
  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; fit(); });
  };
  window.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  document.addEventListener('fullscreenchange', schedule);
  document.addEventListener('webkitfullscreenchange', schedule);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(schedule);
    observer.observe(box);
    const header = document.querySelector('.topbar');
    if (header) observer.observe(header);
    const before = box.previousElementSibling;
    if (before) observer.observe(before);
    if (panel) observer.observe(panel);
  }
  document.fonts?.ready.then(schedule);
  fit();
}
