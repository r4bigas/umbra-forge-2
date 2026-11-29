// Craft simulator logic of the Guias tab, without DOM (ported from Guia do Exilado:
// src/app/pages/guides/workshop.component.ts, MIT). A training item to try the basic currencies for free.
// Modifiers and values are illustrative; slot rules (1+1 on magic, 3+3 on rare) follow the game.
// `rand` is injectable (defaults to Math.random) so tools/gde_guides_check.mjs can drive it.

/** Illustrative modifiers (not the game's, nor its weights). */
export const POOL = [
  { key: 'life', kind: 'prefix', make: (r) => `+${r(20, 70)} to maximum Life` },
  { key: 'armour', kind: 'prefix', make: (r) => `+${r(30, 120)} to Armour` },
  { key: 'incarmour', kind: 'prefix', make: (r) => `${r(15, 60)}% increased Armour` },
  { key: 'evasion', kind: 'prefix', make: (r) => `+${r(30, 120)} to Evasion Rating` },
  { key: 'firedmg', kind: 'prefix', make: (r) => `Adds ${r(3, 12)} to ${r(14, 30)} Fire damage to Attacks` },
  { key: 'fireres', kind: 'suffix', make: (r) => `+${r(10, 40)}% to Fire Resistance` },
  { key: 'coldres', kind: 'suffix', make: (r) => `+${r(10, 40)}% to Cold Resistance` },
  { key: 'lightres', kind: 'suffix', make: (r) => `+${r(10, 40)}% to Lightning Resistance` },
  { key: 'str', kind: 'suffix', make: (r) => `+${r(8, 30)} to Strength` },
  { key: 'speed', kind: 'suffix', make: (r) => `${r(4, 14)}% increased Attack Speed` },
];

export const BASES = ['Iron Gauntlets', 'Plate Gauntlets', 'Steel Gauntlets', 'Strapped Mitts'];

export const ORBS = [
  { id: 'transmute', name: 'Orb of Transmutation', short: 'Transmutation' },
  { id: 'augment', name: 'Orb of Augmentation', short: 'Augmentation' },
  { id: 'regal', name: 'Regal Orb', short: 'Regal' },
  { id: 'alchemy', name: 'Orb of Alchemy', short: 'Alchemy' },
  { id: 'exalt', name: 'Exalted Orb', short: 'Exalted' },
  { id: 'chaos', name: 'Chaos Orb', short: 'Chaos' },
  { id: 'annul', name: 'Orb of Annulment', short: 'Annulment' },
  { id: 'divine', name: 'Divine Orb', short: 'Divine' },
];

const between = (rand) => (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (list, rand) => list[Math.floor(rand() * list.length)];

/** A fresh normal item on a random base. */
export const newItem = (rand = Math.random) => ({ base: pick(BASES, rand), rarity: 'normal', mods: [], log: '', used: {} });

export const cap = (rarity) => (rarity === 'rare' ? { p: 3, s: 3 } : rarity === 'magic' ? { p: 1, s: 1 } : { p: 0, s: 0 });
export const count = (mods, kind) => mods.filter((m) => m.kind === kind).length;
export const total = (used) => Object.values(used).reduce((a, b) => a + b, 0);

/** Why the orb cannot be used now ('' = it can). */
export function why(item, id) {
  const rar = item.rarity;
  const n = item.mods.length;
  switch (id) {
    case 'transmute': return rar === 'normal' ? '' : 'Só funciona em item Normal.';
    case 'augment': return rar !== 'magic' ? 'Só funciona em item Mágico.' : n >= 2 ? 'O mágico já tem 2 modificadores.' : '';
    case 'regal': return rar === 'magic' ? '' : 'Só funciona em item Mágico.';
    case 'alchemy': return rar === 'rare' ? 'Só funciona em item Normal ou Mágico.' : '';
    case 'exalt': return rar !== 'rare' ? 'Só funciona em item Raro.' : n >= 6 ? 'O raro já tem 6 modificadores.' : '';
    case 'chaos': return rar === 'rare' ? '' : 'Só funciona em item Raro.';
    case 'annul': return rar === 'normal' || n === 0 ? 'O item não tem modificadores.' : '';
    case 'divine': return n === 0 ? 'O item não tem modificadores.' : '';
  }
  return '';
}

/** Adds 1 random modifier that fits the free slots (null if none fits). */
function addOne(list, rarity, rand) {
  const c = rarity === 'rare' ? { p: 3, s: 3 } : { p: 1, s: 1 };
  const have = new Set(list.map((m) => m.key));
  const pCount = count(list, 'prefix');
  const sCount = count(list, 'suffix');
  const options = POOL.filter((m) => !have.has(m.key) && (m.kind === 'prefix' ? pCount < c.p : sCount < c.s));
  if (!options.length) return null;
  const o = pick(options, rand);
  return [...list, { key: o.key, kind: o.kind, text: o.make(between(rand)) }];
}

/** The item after using orb `id` (the same item if the orb cannot be used). */
export function use(item, id, rand = Math.random) {
  if (why(item, id)) return item;
  let rar = item.rarity;
  let list = [...item.mods];
  let msg = '';
  switch (id) {
    case 'transmute':
      rar = 'magic';
      list = addOne([], 'magic', rand) ?? [];
      msg = 'Transmutation: o item virou Mágico com 1 modificador.';
      break;
    case 'augment':
      list = addOne(list, 'magic', rand) ?? list;
      msg = 'Augmentation: um novo modificador foi adicionado ao mágico.';
      break;
    case 'regal':
      rar = 'rare';
      list = addOne(list, 'rare', rand) ?? list;
      msg = 'Regal: o item virou Raro, mantendo os modificadores e ganhando 1.';
      break;
    case 'alchemy': {
      rar = 'rare';
      let out = [];
      for (let i = 0; i < 4; i++) out = addOne(out, 'rare', rand) ?? out;
      list = out;
      msg = 'Alchemy: o item virou Raro com 4 modificadores novos (os antigos se foram).';
      break;
    }
    case 'exalt':
      list = addOne(list, 'rare', rand) ?? list;
      msg = 'Exalted: um modificador aleatório foi adicionado ao raro.';
      break;
    case 'chaos': {
      const i = Math.floor(rand() * list.length);
      const removed = list[i];
      list.splice(i, 1);
      list = addOne(list, 'rare', rand) ?? [...list, removed];
      msg = 'Chaos: um modificador foi removido e outro foi adicionado.';
      break;
    }
    case 'annul': {
      const i = Math.floor(rand() * list.length);
      const removed = list[i];
      list.splice(i, 1);
      msg = `Annulment: "${removed.text}" foi removido.`;
      break;
    }
    case 'divine':
      list = list.map((m) => ({ ...m, text: POOL.find((p) => p.key === m.key)?.make(between(rand)) ?? m.text }));
      msg = 'Divine: os valores dos modificadores foram rerrolados.';
      break;
  }
  return { ...item, rarity: rar, mods: list, log: msg, used: { ...item.used, [id]: (item.used[id] ?? 0) + 1 } };
}
