// The battle HUD is plain HTML laid over the canvas. mountHud builds it and returns setters.
const plate = (side) => `<div class="plate ${side}"><span class="nm" data-k="name"></span><div class="track"><div class="lag"></div><div class="fill"></div></div><span class="hp"></span></div>`;
export function mountHud(root) {
  root.innerHTML = plate('a') + '<div class="round"><span></span></div>' + plate('b');
  const plates = [root.querySelector('.plate.a'), root.querySelector('.plate.b')];
  const api = {
    setHp(who, hp, max = 100) {
      const v = Math.max(0, Math.min(max, Math.round(hp)));
      for (const bar of ['.lag', '.fill']) plates[who].querySelector(bar).style.width = (v / max * 100) + '%';   // .lag: what was just lost, a look may show it
      plates[who].querySelector('.hp').textContent = `${v} / ${max}`;
    },
    /** The plate jolts when its mage is hurt. */
    jolt(who) { plates[who].animate?.([{ transform: 'none' }, { transform: 'translate(5px,3px)' }, { transform: 'translate(-4px,-2px)' }, { transform: 'none' }], { duration: 180, easing: 'steps(3)' }); },
    setName(who, name) { plates[who].querySelector('.nm').textContent = name || ' '; },
    setRound(text) { root.querySelector('.round span').textContent = text; },
  };
  api.setName(0, 'Player A'); api.setName(1, 'Player B'); api.setHp(0, 100); api.setHp(1, 100); api.setRound('ROUND 1');
  return api;
}
