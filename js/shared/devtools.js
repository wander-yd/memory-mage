// Developer tools (scene preview, pixel workshop) are hidden from players on the battle page.
// They show when turned on in the game menu (remembered in this browser), when the address has ?dev, or on localhost.
import { readJson, writeJson } from './storage.js';

const KEY = 'mmage.devtools.v1';
const isLocal = () => ['localhost', '127.0.0.1'].includes(location.hostname);

/** Wire the menu switch and apply the current setting. Returns { on, set(on) }. */
export function mountDevTools(button) {
  if (new URLSearchParams(location.search).has('dev')) writeJson(KEY, true);   // ?dev turns it on and remembers it
  const saved = readJson(KEY, null);
  let on = saved == null ? isLocal() : !!saved;
  const apply = () => { document.body.classList.toggle('dev', on); if (button) button.setAttribute('aria-pressed', String(on)); };
  const set = (v) => { on = !!v; writeJson(KEY, on); apply(); };
  if (button) button.addEventListener('click', () => set(!on));
  apply();
  return { get on() { return on; }, set };
}
