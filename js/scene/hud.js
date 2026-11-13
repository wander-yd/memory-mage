// The battle HUD is plain HTML laid over the canvas; this module binds it to the form below the scene.
const $ = (id) => document.getElementById(id);
const int = (id, lo, hi) => Math.max(lo, Math.min(hi, parseInt($(id).value, 10) || lo));

export function initHud() {
  function sync() {
    for (const p of ['A', 'B']) {
      const hp = int('hp' + p, 0, 100);
      $('hudFill' + p).style.width = hp + '%';
      $('hudHp' + p).textContent = hp + ' / 100';
      $('hudName' + p).textContent = $('name' + p).value || ' ';
    }
    $('hudRound').textContent = 'ROUND ' + int('roundN', 1, 99);
    $('hudBudget').textContent = int('budgetN', 1, 999);
  }
  ['nameA', 'hpA', 'nameB', 'hpB', 'roundN', 'budgetN'].forEach((id) => $(id).addEventListener('input', sync));
  const cards = [...document.querySelectorAll('.card')];
  cards.forEach((c) => c.addEventListener('click', () => {
    const was = c.getAttribute('aria-pressed') === 'true';
    cards.forEach((o) => o.setAttribute('aria-pressed', 'false'));
    c.setAttribute('aria-pressed', String(!was));
    $('picked').textContent = was ? '技能卡可以直接在画面里点选。还没有选技能。' : '已选技能：' + c.dataset.spell + '。再点一次取消。';
  }));
  sync();
}
