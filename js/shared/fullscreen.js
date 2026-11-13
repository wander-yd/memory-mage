// Full-screen toggle for the stage. Uses the browser's real full screen where it exists;
// iPhone Safari has none for page elements, so there the box is pinned over the whole window instead.
export function mountFullscreen(box, button) {
  if (!box || !button) return;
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
