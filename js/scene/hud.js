// The battle HUD is plain HTML laid over the canvas. mountHud builds it and returns setters.
const plate = (side) => `<div class="plate ${side}"><span class="nm" data-k="name"></span><div class="track"><div class="fill"></div></div><span class="hp"></span></div>`;
const card = (spell, title, sub, icon, left) => `<button type="button" class="card" data-spell="${spell}" aria-pressed="false" style="left:calc(${left}*var(--u))"><img src="assets/icons/${icon}.png" alt=""><i></i><b>${title}</b><small>${sub}</small></button>`;
const rule = (l, w, t) => `<div class="rule" style="left:calc(${l}*var(--u));width:calc(${w}*var(--u));top:calc(${t}*var(--u))"></div>`;

export function mountHud(root, { deck = true } = {}) {
  root.innerHTML = plate('a') + '<div class="round"><span></span></div>' + plate('b') + (deck ? `<div class="band"></div><div class="deck">
    ${rule(380, 206, 29)}${rule(1057, 206, 29)}<h3>Choose your rhythm</h3>
    ${card('FIREBALL', 'Fireball', 'Words &middot; Damage', 'fireball', 92)}${card('ICE SHIELD', 'Ice Shield', 'Symbols &middot; Defense', 'shield', 590)}${card('LIGHTNING', 'Lightning', 'Digits &middot; Initiative', 'lightning', 1088)}
    ${rule(380, 290, 201)}${rule(982, 290, 201)}<div class="budget"><span data-k="budget">30</span>s memory budget</div></div>` : '');
  const plates = [root.querySelector('.plate.a'), root.querySelector('.plate.b')];
  const api = {
    setHp(who, hp, max = 100) {
      const v = Math.max(0, Math.min(max, Math.round(hp)));
      plates[who].querySelector('.fill').style.width = (v / max * 100) + '%';
      plates[who].querySelector('.hp').textContent = `${v} / ${max}`;
    },
    setName(who, name) { plates[who].querySelector('.nm').textContent = name || ' '; },
    setRound(text) { root.querySelector('.round span').textContent = text; },
    setBudget(n) { const b = root.querySelector('[data-k=budget]'); if (b) b.textContent = n; },
    cards: [...root.querySelectorAll('.card')],
  };
  api.setName(0, 'Player A'); api.setName(1, 'Player B'); api.setHp(0, 100); api.setHp(1, 100); api.setRound('ROUND 1');
  return api;
}
