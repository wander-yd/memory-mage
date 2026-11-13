// Memory Mage Duel rules. Pure functions only: no DOM, no timers. rng() returns a number in [0, 1).

export const ROUNDS = 8, MAX_HP = 100, BUDGET = 30, RECALL_SECONDS = 25, MAX_DEFENSE = 4;
export const WORDS = ['EMBER', 'RIVER', 'CROWN', 'SILVER', 'THORN', 'MIRROR', 'ASHEN', 'LANTERN', 'FROST', 'ORBIT',
  'VELVET', 'RAVEN', 'CIPHER', 'MAPLE', 'COMET', 'IVORY', 'TEMPEST', 'GARDEN', 'SHADOW', 'PEARL'];
export const SYMBOLS = ['✦', '☾', '♜', '❖', '♧', '☼', '⚝', '⌘', '♢', '✧', '⚜'];
export const SPELLS = [
  { id: 'fire', name: '火球', desc: '记忆 4 个单词', icon: 'assets/icons/fireball.png' },
  { id: 'shield', name: '冰盾', desc: '记忆 3×3 符号阵', icon: 'assets/icons/shield.png' },
  { id: 'lightning', name: '闪电', desc: '记忆 6 位数字', icon: 'assets/icons/lightning.png' },
];

export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** allocation = [fire, shield, lightning] seconds. Spells with 0 seconds are skipped this round. */
export function makeTasks(allocation, rng = Math.random) {
  const shieldItems = shuffle(SYMBOLS, rng).slice(0, 8);
  const decoy = shuffle(SYMBOLS.filter((s) => !shieldItems.includes(s)), rng)[0];
  return [
    { id: 'fire', name: '火球', time: allocation[0], items: shuffle(WORDS, rng).slice(0, 4) },
    { id: 'shield', name: '冰盾', time: allocation[1], items: shieldItems, choices: shuffle([...shieldItems, decoy], rng) },
    { id: 'lightning', name: '闪电', time: allocation[2], items: Array.from({ length: 6 }, () => String(Math.floor(rng() * 10))) },
  ].filter((t) => t.time > 0);
}

export function validAllocation(a) {
  return a.length === 3 && a.every((v) => Number.isInteger(v) && v >= 0) && a[0] + a[1] + a[2] === BUDGET;
}

/** How many items were recalled in the right position. Words ignore case and surrounding spaces. */
export function scoreTask(task, answer) {
  const norm = (v) => String(v == null ? '' : v).trim().toUpperCase();
  return task.items.reduce((n, item, i) => n + (norm(answer[i]) === norm(item) ? 1 : 0), 0);
}

/** scores = { fire: 0-4, shield: 0-8, lightning: 0-6 } */
export function combatStats(scores) {
  return { dice: scores.fire, defense: Math.min(MAX_DEFENSE, Math.floor(scores.shield / 2)), initiative: scores.lightning };
}

/**
 * Resolve one round. hp and scores are two-element arrays (player A, player B).
 * Returns the new hp plus an ordered event list that a presentation layer can play back:
 *   { t:'shield', who, defense } · { t:'lightning', who, initiative }
 *   { t:'cast', who, target, dice, damage, blocked, dealt, reflected, hp:[a,b] }
 *   { t:'fizzle', who } (knocked out before acting) · { t:'ko', who }
 */
export function resolveRound(hpIn, scores, rng = Math.random) {
  const hp = [...hpIn], stats = scores.map(combatStats), events = [];
  const dice = stats.map((s) => Array.from({ length: s.dice }, () => Math.floor(rng() * 6) + 1));
  const damage = dice.map((d) => d.reduce((a, b) => a + b, 0));
  const simultaneous = stats[0].initiative === stats[1].initiative;
  const order = simultaneous || stats[0].initiative > stats[1].initiative ? [0, 1] : [1, 0];

  stats.forEach((s, who) => { if (s.defense > 0) events.push({ t: 'shield', who, defense: s.defense }); });
  stats.forEach((s, who) => { if (s.initiative > 0) events.push({ t: 'lightning', who, initiative: s.initiative }); });

  const attack = (who, canAct) => {
    if (damage[who] <= 0) return null;
    if (!canAct) return { t: 'fizzle', who };
    const target = 1 - who, blocked = Math.min(damage[who], stats[target].defense), dealt = damage[who] - blocked;
    return { t: 'cast', who, target, dice: dice[who], damage: damage[who], blocked, dealt, reflected: Math.ceil(blocked * 0.25) };
  };
  const apply = (e) => {
    if (e.t === 'cast') { hp[e.target] = Math.max(0, hp[e.target] - e.dealt); hp[e.who] = Math.max(0, hp[e.who] - e.reflected); e.hp = [...hp]; }
    events.push(e);
  };
  if (simultaneous) { [attack(0, true), attack(1, true)].filter(Boolean).forEach(apply); }
  else for (const who of order) { const e = attack(who, hp[who] > 0); if (e) apply(e); }
  hp.forEach((v, who) => { if (v <= 0 && hpIn[who] > 0) events.push({ t: 'ko', who }); });
  return { hp, events, stats, dice, damage, order, simultaneous };
}

export const isOver = (round, hp) => round >= ROUNDS || hp.some((v) => v <= 0);
/** 0 or 1 for the winner, -1 for a draw. */
export const winner = (hp) => (hp[0] === hp[1] ? -1 : hp[0] > hp[1] ? 0 : 1);
