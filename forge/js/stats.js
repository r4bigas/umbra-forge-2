// Tree-only stat aggregation: sums identical stat lines and estimates base pools.
// Authoritative numbers (DPS, EHP...) come from the PlayerStat block of an imported PoB build.

const NUM = /(-?\d+(?:\.\d+)?)/g;

export function nodeStats(node, state) {
  if (node.type === 'mastery') {
    const eff = state.mastery.get(node.id);
    const e = node.masteryEffects?.find((m) => String(m.effect) === String(eff));
    return e ? e.stats : [];
  }
  if (node.isAttribute && node.options) return attrStats(node, state.attr?.get(node.id) || 'Str');
  return node.stats || [];
}

// PoE2 attribute node: the stats of the chosen option (PoB2 option order Str, Dex, Int)
export const ATTRS = ['Str', 'Dex', 'Int'];
export function attrStats(node, attr) {
  return Object.values(node.options?.[ATTRS.indexOf(attr) + 1]?.stats || {});
}

// Merge lines like "+10 to Strength" x3 into "+30 to Strength".
export function aggregate(lines) {
  const map = new Map();
  for (const raw of lines) {
    for (const line of raw.split('\n')) {
      const key = line.replace(NUM, '#');
      const nums = (line.match(NUM) || []).map(Number);
      const cur = map.get(key);
      if (cur && cur.nums.length === nums.length) cur.nums = cur.nums.map((v, i) => v + nums[i]);
      else if (!cur) map.set(key, { key, nums, count: 1 });
      if (cur) cur.count++;
    }
  }
  return [...map.values()].map((e) => {
    let i = 0;
    const text = e.key.replace(/#/g, () => fmtNum(e.nums[i++]));
    return { text, key: e.key, nums: e.nums, count: e.count, cat: categorize(e.key) };
  });
}

function fmtNum(v) {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

const CATS = [
  ['attr', /\b(Strength|Dexterity|Intelligence|Attributes)\b/i],
  ['life', /\b(Life|Energy Shield|Mana|Leech|Regenerat|Recover|Recoup)/i],
  ['def', /\b(Armour|Evasion|Resist|Block|Suppress|Damage taken|Avoid|Ailment|Dodge|Fortif|Endurance)/i],
  ['off', /\b(Damage|Critical|Speed|Penetrat|Projectile|Area of Effect|Accuracy|Spell|Attack|Minion|Totem|Trap|Mine|Ignite|Poison|Bleed|Shock|Freeze|Chill)/i],
];
function categorize(key) {
  for (const [c, re] of CATS) if (re.test(key)) return c;
  return 'misc';
}

// i18n keys of the stat categories (main.js shows them with t())
export const CAT_LABEL = { attr: 'v.cat.attr', life: 'v.cat.life', def: 'v.cat.def', off: 'v.cat.off', misc: 'v.cat.misc' };

function sumMatching(agg, re) {
  let total = 0;
  for (const e of agg) { const m = e.text.match(re); if (m) total += Number(m[1]); }
  return total;
}

// Estimate core numbers from tree + class base + level (no gear). Labelled as estimates in the UI.
export function summarize(tree, state) {
  // grantedStrength/Dexterity/Intelligence duplicate the stat text, so only the text is summed.
  const lines = [];
  for (const id of state.alloc) {
    const n = tree.nodes.get(id);
    if (!n) continue;
    lines.push(...nodeStats(n, state));
  }
  const agg = aggregate(lines);
  const cls = tree.classes[state.classIndex];
  const allAttr = sumMatching(agg, /^\+(\d+) to all Attributes$/);
  const pair = (a, b) => sumMatching(agg, new RegExp('^\\+(\\d+) to ' + a + ' and ' + b + '$'));
  const str = cls.base_str + allAttr + sumMatching(agg, /^\+(\d+) to Strength$/) + pair('Strength', 'Dexterity') + pair('Strength', 'Intelligence');
  const dex = cls.base_dex + allAttr + sumMatching(agg, /^\+(\d+) to Dexterity$/) + pair('Strength', 'Dexterity') + pair('Dexterity', 'Intelligence');
  const int = cls.base_int + allAttr + sumMatching(agg, /^\+(\d+) to Intelligence$/) + pair('Strength', 'Intelligence') + pair('Dexterity', 'Intelligence');

  const L = state.level;
  const incLife = sumMatching(agg, /^(\d+)% increased maximum Life$/);
  const incMana = sumMatching(agg, /^(\d+)% increased maximum Mana$/);
  const flatLife = sumMatching(agg, /^\+(\d+) to maximum Life$/);
  const flatMana = sumMatching(agg, /^\+(\d+) to maximum Mana$/);
  const ci = agg.some((e) => /Maximum Life becomes 1/i.test(e.text));
  // PoE1 base pools: Life 38 + 12/level, Mana 34 + 6/level; +1 Life per 2 Str, +1 Mana per 2 Int.
  const life = ci ? 1 : Math.round((38 + 12 * L + flatLife + Math.floor(str / 2)) * (1 + incLife / 100));
  const mana = Math.round((34 + 6 * L + flatMana + Math.floor(int / 2)) * (1 + incMana / 100));
  const res = {};
  for (const el of ['Fire', 'Cold', 'Lightning', 'Chaos']) {
    res[el] = sumMatching(agg, new RegExp('^\\+(\\d+)% to ' + el + ' Resistance$'))
      + (el !== 'Chaos' ? sumMatching(agg, /^\+(\d+)% to all Elemental Resistances$/) : 0);
  }
  return {
    agg, str, dex, int, life, mana, ci, incLife, res,
    incES: sumMatching(agg, /^(\d+)% increased maximum Energy Shield$/) + Math.floor(int / 5),
    incArmour: sumMatching(agg, /^(\d+)% increased Armour$/),
    incEvasion: sumMatching(agg, /^(\d+)% increased Evasion Rating$/) + Math.floor(dex / 5),
    keystones: [...state.alloc].map((id) => tree.nodes.get(id)).filter((n) => n?.type === 'keystone'),
  };
}

// Difference between two aggregated stat lists (for hover previews).
export function diff(before, after) {
  const b = new Map(before.map((e) => [e.key, e]));
  const out = [];
  for (const e of after) {
    const o = b.get(e.key);
    if (!o) { out.push({ text: e.text, sign: 1 }); continue; }
    if (o.nums.length !== e.nums.length) continue;
    const d = e.nums.map((v, i) => v - o.nums[i]);
    if (d.some((v) => v !== 0)) {
      let i = 0;
      out.push({ text: e.key.replace(/#/g, () => fmtNum(d[i++])), sign: 1 });
    }
    b.delete(e.key);
  }
  for (const e of b.values()) out.push({ text: e.text, sign: -1 });
  return out;
}
