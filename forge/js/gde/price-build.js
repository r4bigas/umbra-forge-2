// Price check plan: copied item -> trade site filters (Exiled Exchange 2 model) and the search / exchange request bodies.
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/price/price-build.ts); TypeScript types stripped.

/** Item class ("Item Class:" line) → trade site category. */
const CLASS_TO_CATEGORY = {
  Helmets: 'armour.helmet',
  'Body Armours': 'armour.chest',
  Gloves: 'armour.gloves',
  Boots: 'armour.boots',
  Shields: 'armour.shield',
  // 1.0 split Shields into three classes; the trade category is assumed unchanged (GdE 0.8.4, to check after launch).
  'Tower Shields': 'armour.shield',
  'Crest Shields': 'armour.shield',
  Targes: 'armour.shield',
  Bucklers: 'armour.buckler',
  Foci: 'armour.focus',
  Quivers: 'armour.quiver',
  Amulets: 'accessory.amulet',
  Rings: 'accessory.ring',
  Belts: 'accessory.belt',
  Wands: 'weapon.wand',
  Sceptres: 'weapon.sceptre',
  Staves: 'weapon.staff',
  Bows: 'weapon.bow',
  Crossbows: 'weapon.crossbow',
  'One Hand Maces': 'weapon.onemace',
  'Two Hand Maces': 'weapon.twomace',
  Quarterstaves: 'weapon.warstaff',
  Spears: 'weapon.spear',
  Flails: 'weapon.flail',
  Daggers: 'weapon.dagger',
  Claws: 'weapon.claw',
  'One Hand Swords': 'weapon.onesword',
  'Two Hand Swords': 'weapon.twosword',
  'One Hand Axes': 'weapon.oneaxe',
  'Two Hand Axes': 'weapon.twoaxe',
  Talismans: 'weapon.talisman',
  Jewels: 'jewel',
  'Life Flasks': 'flask.life',
  'Mana Flasks': 'flask.mana',
  Charms: 'flask.charm',
  Waystones: 'map.waystone',
  Relics: 'sanctum.relic',
  Tablets: 'map.tablet',
  'Skill Gems': 'gem.activegem',
  'Support Gems': 'gem.supportgem',
  'Meta Gems': 'gem.metagem',
};

/** Item class → equipment type used in the rune data. */
const AUG_CATEGORY = {
  Staves: 'Staff',
  Quarterstaves: 'Warstaff',
  Foci: 'Focus',
  'Body Armours': 'Body Armour',
  'Tower Shields': 'Shield',
  'Crest Shields': 'Shield',
  Targes: 'Shield',
};
const AUG_CLASSES = new Set(['Helmets', 'Body Armours', 'Gloves', 'Boots', 'Shields', 'Tower Shields', 'Crest Shields', 'Targes', 'Bucklers', 'Foci', 'Wands', 'Sceptres', 'Staves', 'Bows', 'Crossbows', 'One Hand Maces', 'Two Hand Maces', 'Quarterstaves', 'Spears', 'Flails', 'Daggers', 'Claws', 'One Hand Swords', 'Two Hand Swords', 'One Hand Axes', 'Two Hand Axes', 'Talismans']);
export function augCategoryOf(itemClass) {
  if (!AUG_CLASSES.has(itemClass)) return null;
  return AUG_CATEGORY[itemClass] ?? itemClass.replace(/s$/, '');
}

/** Filter type: item modifier, base property (defense/damage) or waystone property. */

          

/** Editable numeric filter (minimum and maximum), like Exiled Exchange 2's. */

/** Search rarity: exact (normal/magic/rare) or "any non-unique". */

/** How long ago the listing was posted (site "indexed" filter). */

export const LISTED_OPTIONS = ['', '1day', '3days', '1week', '2weeks', '1month', '2months'];
/** Currencies accepted in the site price filter ('' = any). */
export const CURRENCY_OPTIONS = ['', 'exalted', 'chaos', 'divine', 'exalted_divine'];

/** Filter preset: "pseudo" (default, summed mods) or "base" (base price: ilvl, implicits and high tier mods). */

function lineText(parts) {
  return parts.map((p) => p.text ?? p.shown ?? '').join('');
}

function typesFor(mod, itemClass = '') {
  // Like EE2: relic explicits are "sanctum" mods on the trade site (GdE 0.8.4).
  if (itemClass === 'Relics' && !mod.origin && ['prefix', 'suffix', 'unique', 'explicit'].includes(mod.kind)) return ['sanctum'];
  if (mod.origin === 'fractured') return ['fractured', 'explicit'];
  if (mod.origin === 'crafted') return ['crafted', 'explicit'];
  if (mod.origin === 'desecrated' || mod.kind === 'desecrated') return ['desecrated', 'explicit'];
  if (mod.kind === 'implicit') return ['implicit', 'explicit'];
  if (mod.kind === 'rune') return ['rune', 'implicit'];
  if (mod.kind === 'enchant') return ['enchant'];
  return ['explicit', 'fractured', 'crafted', 'desecrated'];
}

// Like EE2 (sumStatsByModType): explicit, fractured, crafted, desecrated and sanctum mods of the same stat are summed (GdE 0.8.4).
const EXPLICIT_GROUP = new Set(['explicit', 'fractured', 'crafted', 'desecrated', 'sanctum']);
const statGroup = (type) => (EXPLICIT_GROUP.has(type) ? 'explicit' : type);
const round2 = (n) => Math.round(n * 100) / 100;

/** Adds one more mod line of the same stat to an existing filter: text, value, range, tier and roll become the totals. */
function mergeStat(s, sum, id, values, b, mod, data, range) {
  sum.values = sum.values.map((x, i) => round2(x + values[i]));
  sum.lo = round2(sum.lo + b.lo);
  sum.hi = round2(sum.hi + b.hi);
  if (mod.tier != null) sum.tiers.push(mod.tier);
  if (mod.roll != null) sum.rolls.push(mod.roll);
  const v = value(sum.values);
  let i = 0;
  s.text = sum.template.replace(/(\+?)#/g, (_, plus) => {
    const n = sum.values[i++];
    return n === undefined ? '#' : (n >= 0 ? plus : '') + n;
  });
  s.value = v;
  Object.assign(s, withRange(v, range));
  s.lo = sum.lo;
  s.hi = sum.hi;
  s.ranged = sum.hi > sum.lo;
  s.tier = sum.tiers.length ? Math.min(...sum.tiers) : undefined;
  s.roll = sum.rolls.length ? sum.rolls.reduce((a, r) => a + r, 0) / sum.rolls.length : undefined;
  if (s.tradeId === id) return;
  // Mixed origins: EE2 searches the total as the normal explicit mod.
  const explicit = data.statId(s.key, ['explicit'])?.id;
  if (!explicit) return;
  Object.assign(s, { tradeId: explicit, tag: 'explicit', origin: undefined, alt: undefined, altLocal: undefined, anyOrigin: false, localId: data.localOf?.(explicit) });
}

function value(values) {
  if (!values.length) return null;
  // Like Exiled Exchange 2: "Adds # to #" uses the average of the two values.
  return values.length >= 2 ? (values[0] + values[1]) / 2 : values[0];
}

/** Range (tier min–max) of the line, averaged when there are two values. */
function bounds(parts) {
  const ranged = parts.filter((p) => p.value !== undefined && p.min !== undefined && p.max !== undefined);
  if (!ranged.length) return null;
  const avg = (f) => ranged.slice(0, 2).reduce((a, p) => a + f(p), 0) / Math.min(2, ranged.length);
  return { lo: avg((p) => p.min), hi: avg((p) => p.max) };
}

/**
 * Search minimum value: lowers the requested percentage ("Broad (-10%)") from the value the game shows, rounding down.
 * Also applies to mods with a tier range and to the ones quality increased (62 → 55; 38 → 34): the range is not considered,
 * otherwise the broad search barely changed the minimum (62 → 61).
 */
export function withRange(v, percent, _b) {
  const f = percent / 100;
  if (v >= 0) return { min: Math.floor(v * (1 - f)), max: null };
  return { min: Math.floor(v * (1 + f)), max: null };
}

const PSEUDO = {
  ele: 'pseudo.pseudo_total_elemental_resistance',
  chaos: 'pseudo.pseudo_total_chaos_resistance',
  life: 'pseudo.pseudo_total_life',
  mana: 'pseudo.pseudo_total_mana',
  es: 'pseudo.pseudo_total_energy_shield',
  esInc: 'pseudo.pseudo_increased_energy_shield',
  move: 'pseudo.pseudo_increased_movement_speed',
  str: 'pseudo.pseudo_total_strength',
  dex: 'pseudo.pseudo_total_dexterity',
  int: 'pseudo.pseudo_total_intelligence',
};

/** Resistance lines: how much each one adds to elemental and to chaos. */
const RES = {
  '#% to fire resistance': { ele: 1, chaos: 0 },
  '#% to cold resistance': { ele: 1, chaos: 0 },
  '#% to lightning resistance': { ele: 1, chaos: 0 },
  '#% to all elemental resistances': { ele: 3, chaos: 0 },
  '#% to all resistances': { ele: 3, chaos: 1 },
  '#% to fire and lightning resistances': { ele: 2, chaos: 0 },
  '#% to fire and cold resistances': { ele: 2, chaos: 0 },
  '#% to cold and lightning resistances': { ele: 2, chaos: 0 },
  '#% to chaos resistance': { ele: 0, chaos: 1 },
  '#% to fire and chaos resistances': { ele: 1, chaos: 1 },
  '#% to cold and chaos resistances': { ele: 1, chaos: 1 },
  '#% to lightning and chaos resistances': { ele: 1, chaos: 1 },
};

/** Attribute lines: how much each one adds to strength, dexterity and intelligence. */
const ATTR = {
  '# to strength': { str: 1, dex: 0, int: 0 },
  '# to dexterity': { str: 0, dex: 1, int: 0 },
  '# to intelligence': { str: 0, dex: 0, int: 1 },
  '# to all attributes': { str: 1, dex: 1, int: 1 },
  '# to strength and dexterity': { str: 1, dex: 1, int: 0 },
  '# to strength and intelligence': { str: 1, dex: 0, int: 1 },
  '# to dexterity and intelligence': { str: 0, dex: 1, int: 1 },
};

/**
 * Pseudo mods as in Exiled Exchange 2: sum resistances, life, mana and attributes into a single filter.
 * Checked by default: total elemental resistance, chaos resistance, total life and movement speed
 * (this one only when it does not come just from the base implicit). Mana, energy and attributes stay unchecked.
 * Each strength adds 2 life and each intelligence 2 mana (PoE 2 rule, same as EE2 and the site).
 * Summed mods leave the list (they stay under "Hidden").
 */
function pseudoFilters(stats, range) {
  const sum = { ele: 0, chaos: 0, life: 0, mana: 0, es: 0, esInc: 0, str: 0, dex: 0, int: 0, move: 0 };
  const src = { ele: [], chaos: [], life: [], mana: [], es: [], esInc: [], str: [], dex: [], int: [], move: [] };
  let moveOnlyImplicit = true;
  const add = (k, n, s) => {
    sum[k] += n;
    if (!src[k].includes(s)) src[k].push(s);
  };
  for (const s of stats) {
    if (s.kind !== 'stat' || s.value === null || s.tag === 'rune') continue;
    const r = RES[s.key];
    const a = ATTR[s.key];
    if (r) {
      if (r.ele) add('ele', s.value * r.ele, s);
      if (r.chaos) add('chaos', s.value * r.chaos, s);
    } else if (a) {
      if (a.str) add('str', s.value, s);
      if (a.dex) add('dex', s.value, s);
      if (a.int) add('int', s.value, s);
    } else if (s.key === '# to maximum life') add('life', s.value, s);
    else if (s.key === '# to maximum mana') add('mana', s.value, s);
    else if (s.key === '# to maximum energy shield') add('es', s.value, s);
    else if (s.key === '#% increased maximum energy shield') add('esInc', s.value, s);
    else if (s.key === '#% increased movement speed') {
      add('move', s.value, s);
      if (s.tag !== 'implicit') moveOnlyImplicit = false;
    }
  }
  // Strength becomes life and intelligence becomes mana, but only if the item has the life/mana mod (like EE2: "required").
  const lifeTotal = sum.life > 0 ? sum.life + sum.str * 2 : 0;
  const manaTotal = sum.mana > 0 ? sum.mana + sum.int * 2 : 0;
  const out = [];
  const push = (id, text, v, enabled, from) => {
    const r = withRange(v, range);
    out.push({ key: id, kind: 'stat', tradeId: id, tag: 'pseudo', text, value: v, enabled, min: r.min, max: r.max });
    if (enabled) for (const x of from) x.hidden = true; // an unchecked pseudo does not hide the original mods
  };
  if (sum.ele > 0) push(PSEUDO.ele, `+${sum.ele}% total Elemental Resistance`, sum.ele, true, src.ele);
  if (sum.chaos > 0) push(PSEUDO.chaos, `+${sum.chaos}% total to Chaos Resistance`, sum.chaos, true, src.chaos);
  if (lifeTotal > 0) push(PSEUDO.life, `+${lifeTotal} total maximum Life`, lifeTotal, true, [...src.life, ...src.str]);
  if (manaTotal > 0) push(PSEUDO.mana, `+${manaTotal} total maximum Mana`, manaTotal, false, [...src.mana, ...src.int]);
  if (sum.es > 0) push(PSEUDO.es, `+${sum.es} total maximum Energy Shield`, sum.es, false, src.es);
  if (sum.esInc > 0) push(PSEUDO.esInc, `${sum.esInc}% total increased maximum Energy Shield`, sum.esInc, false, src.esInc);
  if (sum.move > 0 && !moveOnlyImplicit) push(PSEUDO.move, `${sum.move}% increased Movement Speed`, sum.move, true, src.move);
  // Total resistance per element (EE2): only the strongest element, if unique; hidden and unchecked.
  const el = { fire: 0, cold: 0, lightning: 0 };
  for (const s of stats) {
    if (s.kind !== 'stat' || s.value === null || s.tag === 'rune' || !RES[s.key]) continue;
    const all = /all (elemental )?resistances/.test(s.key);
    for (const k of Object.keys(el)) if (all || s.key.includes(k)) el[k] += s.value;
  }
  const sorted = (Object.entries(el)).sort((a, b) => b[1] - a[1]);
  if (sorted[0][1] > 0 && sorted[0][1] !== sorted[1][1]) {
    const [k, v] = sorted[0];
    const r = withRange(v, range);
    out.push({ key: `pseudo.pseudo_total_${k}_resistance`, kind: 'stat', tradeId: `pseudo.pseudo_total_${k}_resistance`, tag: 'pseudo', text: `+${v}% total to ${k[0].toUpperCase() + k.slice(1)} Resistance`, value: v, enabled: false, hidden: true, min: r.min, max: r.max });
  }
  // All attributes equal (and the item has "to all Attributes"): a single pseudo, like EE2.
  if (sum.str > 0 && sum.str === sum.dex && sum.dex === sum.int && stats.some((s) => s.key === '# to all attributes')) {
    const r = withRange(sum.str, range);
    out.push({ key: 'pseudo.pseudo_total_all_attributes', kind: 'stat', tradeId: 'pseudo.pseudo_total_all_attributes', tag: 'pseudo', text: `+${sum.str} total to all Attributes`, value: sum.str, enabled: false, min: r.min, max: r.max });
    return out;
  }
  // Attributes: only the ones the item has and that are not small next to the highest (like EE2); unchecked.
  const attrs = [['str', PSEUDO.str, 'Strength'], ['dex', PSEUDO.dex, 'Dexterity'], ['int', PSEUDO.int, 'Intelligence']];
  const biggest = Math.max(sum.str, sum.dex, sum.int);
  for (const [k, id, label] of attrs) {
    if (sum[k] <= 0) continue;
    if (src[k].every((x) => x.hidden)) continue; // already used in life/mana: no repeat
    if (sum[k] / biggest < 0.3) continue; // small next to the highest: only the original mod stays
    push(id, `+${sum[k]} total to ${label}`, sum[k], false, src[k]);
  }
  return out;
}

/** Empty affixes (EE2): "has N empty affixes" for items that can still receive mods; checked only in the "Item base" preset. */
function emptyModifierFilter(item, stats, isWaystone, baseMode) {
  if (isWaystone || item.corrupted || item.mirrored || item.sanctified || item.unidentified) return null;
  if (item.rarity !== 'Rare' && item.rarity !== 'Magic') return null;
  const total = item.prefixes + item.suffixes;
  if (!total) return null;
  const per = item.rarity === 'Magic' ? 1 : /^(Jewels|Tablets|Relics)$/.test(item.itemClass) ? 2 : 3;
  let maxPre = per;
  let maxSuf = per;
  for (const s of stats) {
    const m = /^(?:[+-]?#) (Prefix|Suffix) Modifiers? allowed$/i.exec(s.text.replace(/\d+/g, '#'));
    if (!m || s.value === null) continue;
    if (/prefix/i.test(m[1])) maxPre += s.value;
    else maxSuf += s.value;
  }
  maxPre = Math.max(0, maxPre);
  maxSuf = Math.max(0, maxSuf);
  const emptyPre = maxPre - item.prefixes;
  const emptySuf = maxSuf - item.suffixes;
  if (emptyPre + emptySuf <= 0) return null;
  const kind = item.suffixes === maxSuf ? 'prefix' : item.prefixes === maxPre ? 'suffix' : 'affix';
  const n = kind === 'prefix' ? emptyPre : kind === 'suffix' ? emptySuf : emptyPre + emptySuf;
  const id = `pseudo.pseudo_number_of_empty_${kind}_mods`;
  const text = kind === 'affix' ? `${n} Empty Modifiers` : `${n} Empty ${kind === 'prefix' ? 'Prefix' : 'Suffix'} Modifiers`;
  return { key: id, kind: 'stat', tradeId: id, tag: 'pseudo', text, value: n, enabled: baseMode, hidden: !baseMode, min: n, max: null };
}

const num = (v) => {
  const m = /-?\d+(?:[.,]\d+)?/.exec(v ?? '');
  return m ? parseFloat(m[0].replace(',', '.')) : null;
};

/** "10-20" → average. */
function avgRange(text) {
  const m = [...text.matchAll(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g)];
  return m.reduce((a, x) => a + (parseFloat(x[1]) + parseFloat(x[2])) / 2, 0);
}

/** Supports where the level weighs a lot on the price (EE2). */
const SPECIAL_SUPPORT = new Set(['Empower Support', 'Enlighten Support', 'Enhance Support']);

/** Weapons where physical damage per second sets the price (EE2: axes, swords, maces, bows, quarterstaves, crossbows, spears, flails). */
const PDPS_CLASSES = new Set(['One Hand Axes', 'Two Hand Axes', 'One Hand Swords', 'Two Hand Swords', 'One Hand Maces', 'Two Hand Maces', 'Bows', 'Quarterstaves', 'Crossbows', 'Spears', 'Flails']);

/** Properties with decimals (the minimum cannot be rounded to an integer). */
const DECIMAL_PROPS = new Set(['aps', 'crit', 'reload_time']);

/** Range of a decimal property: lower reload is better (maximum only); the others, minimum only. */
export function propRange(propKey, v, percent) {
  const f = percent / 100;
  const r2 = (x, up) => (up ? Math.ceil(x * 100 - 1e-9) : Math.floor(x * 100 + 1e-9)) / 100;
  if (propKey === 'reload_time') return { min: null, max: r2(v * (1 + f), true) };
  return { min: r2(v * (1 - f), false), max: null };
}

/** Base properties: defense (armour) and damage per second (weapons), like Exiled Exchange 2. */
function propertyFilters(item, range) {
  const out = [];
  const prop = (re) => item.properties.find((p) => re.test(p.label))?.value;
  const mk = (propKey, text, v, enabled) => {
    const r = withRange(v, range);
    return { key: 'prop:' + propKey, kind: 'prop', tradeId: '', propKey, tag: 'property', text, value: v, orig: v, enabled, min: r.min, max: r.max };
  };
  const ar = num(prop(/^Armour$/));
  const ev = num(prop(/^Evasion( Rating)?$/));
  const es = num(prop(/^Energy Shield$/));
  const defences = [ar, ev, es].filter((x) => !!x && x > 0);
  if (defences.length) {
    const single = defences.length === 1;
    if (ar) out.push(mk('ar', `Armour: ${ar}`, ar, single));
    if (ev) out.push(mk('ev', `Evasion: ${ev}`, ev, single));
    if (es) out.push(mk('es', `Energy Shield: ${es}`, es, single));
  }
  const aps = num(prop(/^Attacks per Second$/));
  if (aps) {
    const phys = avgRange(prop(/^Physical Damage$/) ?? '');
    const ele = avgRange(prop(/^Elemental Damage$/) ?? '') || ['Fire', 'Cold', 'Lightning'].reduce((a, e) => a + avgRange(prop(new RegExp(`^${e} Damage$`)) ?? ''), 0);
    const pdps = phys * aps;
    const edps = ele * aps;
    const dps = pdps + edps;
    if (dps > 0) {
      // Like EE2: with elemental damage the total DPS comes checked; physical only on weapons where it matters.
      if (edps > 0) out.push(mk('dps', `Total DPS: ${dps.toFixed(1)}`, dps, true));
      if (edps > 0) out.push(mk('edps', `Elemental DPS: ${edps.toFixed(1)}`, edps, edps / dps >= 0.15));
      if (pdps > 0) out.push(mk('pdps', `Physical DPS: ${pdps.toFixed(1)}`, pdps, PDPS_CLASSES.has(item.itemClass) && pdps / dps >= 0.67));
    }
  }
  const spirit = num(prop(/^Spirit$/));
  if (spirit && spirit > 0) out.push(mk('spirit', `Spirit: ${spirit}`, spirit, true));
  // Like EE2: block, runic ward, attacks per second, critical and reload come unchecked (the player checks what matters).
  const dec = (propKey, text, v) => {
    const r = propRange(propKey, v, range);
    return { key: 'prop:' + propKey, kind: 'prop', tradeId: '', propKey, tag: 'property', text, value: v, orig: v, enabled: false, min: r.min, max: r.max };
  };
  const block = num(prop(/^Block chance$/));
  if (block && block > 0) out.push(mk('block', `Block: ${block}%`, block, false));
  const ward = num(prop(/^Runic Ward$/));
  if (ward && ward > 0) out.push(mk('ward', `Runic Ward: ${ward}`, ward, false));
  if (aps) out.push(dec('aps', `Attacks per Second: ${aps}`, aps));
  const crit = num(prop(/^Critical Hit Chance$/));
  if (crit && crit > 0) out.push(dec('crit', `Critical Hit Chance: ${crit}%`, crit));
  const reload = num(prop(/^Reload Time$/));
  if (reload && reload > 0) out.push(dec('reload_time', `Reload Time: ${reload}`, reload));
  return out;
}

/** Waystone properties → site filters (item rarity, monster rarity...). */
const MAP_PROPS = [
  { label: /^Item Rarity$/, key: 'map_iir', text: 'Item Rarity', on: true },
  { label: /^(Monster )?Pack Size$/, key: 'map_packsize', text: 'Pack Size', on: false },
  { label: /^Monster Rarity$/, key: 'map_rare_monsters', text: 'Monster Rarity', on: true },
  { label: /^Monster Effectiveness$/, key: 'map_magic_monsters', text: 'Monster Effectiveness', on: false },
  { label: /^Waystone Drop Chance$/, key: 'map_bonus', text: 'Waystone Drop Chance', on: false },
  { label: /^(Increased )?Gold Found$/, key: 'map_gold', text: 'Gold Found', on: false },
  { label: /^Revives Available$/, key: 'map_revives', text: 'Revives Available', on: false },
];

function mapFilters(item, range) {
  const out = [];
  for (const m of MAP_PROPS) {
    const p = item.properties.find((x) => m.label.test(x.label));
    const v = num(p?.value);
    if (v === null || v <= 0) continue;
    const r = withRange(v, range);
    out.push({ key: 'map:' + m.key, kind: 'map', tradeId: '', propKey: m.key, tag: 'property', text: `${m.text}: ${p .value.replace(/^\+/, '')}`, value: v, enabled: m.on, min: r.min, max: r.max });
  }
  return out;
}

/** Sum of the item's "#% increased X" that apply to the defense/damage `kind`. */
function increasedFor(item, kind) {
  const names = {
    ar: ['armour', 'armour and evasion', 'armour and energy shield'],
    ev: ['evasion rating', 'evasion', 'armour and evasion', 'evasion and energy shield'],
    es: ['energy shield', 'armour and energy shield', 'evasion and energy shield'],
    pdps: ['physical damage'],
  };
  let sum = 0;
  for (const m of item.mods) {
    for (const parts of m.lines) {
      const mm = /^(\d+)% increased (.+)$/i.exec(lineText(parts).replace(/^\+/, '').trim());
      if (mm && names[kind].includes(mm[2].toLowerCase().trim())) sum += Number(mm[1]);
    }
  }
  return sum;
}

/**
 * Quality editor: recomputes defenses and physical damage per second for another quality
 * (base = total / (1 + (quality + % increased)); new = base * (1 + (new + % increased))).
 */
export function applyQuality(plan, item, quality, range) {
  const oldQ = item.quality ?? 0;
  const newQ = quality ?? oldQ;
  const stats = plan.stats.map((s) => {
    if (s.kind !== 'prop' || !s.propKey || s.orig === undefined || !['ar', 'ev', 'es', 'pdps'].includes(s.propKey)) return s;
    const inc = increasedFor(item, s.propKey);
    const v = s.orig * ((100 + newQ + inc) / (100 + oldQ + inc));
    const r = withRange(v, range);
    const label = s.text.split(':')[0];
    const shown = s.propKey === 'pdps' ? v.toFixed(1) : String(Math.round(v));
    return { ...s, value: v, text: `${label}: ${shown}`, min: r.min, max: r.max };
  });
  // Total DPS = physical (at the simulated quality) + elemental.
  const pd = stats.find((s) => s.propKey === 'pdps');
  const ed = stats.find((s) => s.propKey === 'edps');
  const out = stats.map((s) => {
    if (s.propKey !== 'dps' || s.orig === undefined) return s;
    const v = (pd?.value ?? 0) + (ed?.value ?? 0);
    const r = withRange(v, range);
    return { ...s, value: v, text: `Total DPS: ${v.toFixed(1)}`, min: r.min, max: r.max };
  });
  return { ...plan, stats: out, simQuality: quality === null || newQ === oldQ ? null : newQ };
}

/** Redoes the minimum of every filter for another margin: 0 = exact match, 10 = broad (-10%). */
/** Search margin of a Normal item: 100% takes the minimum of its defence and damage down to 0 (GdE 0.8.0, EE2). */
export const NORMAL_ITEM_RANGE_PCT = 100;
/** Margin of the stat filters: a Normal item is priced by its base, so its defence and damage start at 0. */
export const rangePctFor = (item, exact) => (item?.rarity === 'Normal' ? NORMAL_ITEM_RANGE_PCT : exact ? 0 : 10);

export function applyRange(plan, percent) {
  if (plan.fixedRange) return plan;
  const stats = plan.stats.map((s) => {
    if (s.value === null || s.option !== undefined) return s;
    if (s.kind === 'prop' && s.propKey && DECIMAL_PROPS.has(s.propKey)) return { ...s, ...propRange(s.propKey, s.value, percent) };
    const b = s.lo !== undefined && s.hi !== undefined ? { lo: s.lo, hi: s.hi } : null;
    const r = withRange(s.value, percent, b);
    return { ...s, min: r.min, max: r.max };
  });
  return { ...plan, stats };
}

/** Rune sockets an item of the class comes with (EE2 table); more than that is "exceptional". */
function baseRuneSockets(itemClass) {
  if (/^(Body Armours|Two Hand Axes|Two Hand Maces|Two Hand Swords|Crossbows|Bows|Quarterstaves|Staves|Talismans)$/.test(itemClass)) return 2;
  if (/^(Helmets|Shields|Tower Shields|Crest Shields|Targes|Gloves|Boots|One Hand Axes|One Hand Maces|One Hand Swords|Claws|Daggers|Foci|Spears|Flails|Wands|Bucklers|Sceptres)$/.test(itemClass)) return 1;
  return 0;
}

/** Item level that still counts for the price (EE2): wand and staff 81, relic 80, the rest 82. */
function ilvlCap(itemClass) {
  return itemClass === 'Wands' || itemClass === 'Staves' ? 81 : itemClass === 'Relics' ? 80 : 82;
}

/** The game writes the class sometimes in plural, sometimes in singular ("Tablet", "Tablets"); finds the form the app knows. */
function canonicalClass(cls) {
  const c = cls.trim();
  if (CLASS_TO_CATEGORY[c] || AUG_CLASSES.has(c)) return c;
  if (/^Tower Augments?$/i.test(c)) return 'Tablets';
  for (const t of [c + 's', c.replace(/s$/, ''), c.replace(/y$/, 'ies')]) if (CLASS_TO_CATEGORY[t] || AUG_CLASSES.has(t)) return t;
  return c;
}

export function buildPlan(rawItem, data, range, preset = 'pseudo') {
  const item = { ...rawItem, itemClass: canonicalClass(rawItem.itemClass) };
  const rarity = item.rarity;
  const prop = (label) => item.properties.find((p) => p.label === label)?.value;
  const stack = /^(\d+)/.exec(prop('Stack Size') ?? '')?.[1];
  const cls = item.itemClass.replace(/s$/, '');
  const socketCount = (item.sockets?.match(/S/g) ?? []).length;
  const nf = (v, enabled = false) => ({ enabled: enabled && !!v, min: v ?? null, max: null });
  const base = {
    mode: 'search',
    title: item.name || item.base,
    // a normal item's name is already its base: no second line repeating it (GdE 0.8.0)
    subtitle: item.name && item.base && item.base !== item.name ? item.base : '',
    rarity,
    category: CLASS_TO_CATEGORY[item.itemClass] ?? null,
    categoryLabel: cls,
    isWaystone: false,
    canToggleBase: false,
    fixedLabel: '',
    unique: null,
    gem: null,
    baseType: item.base || null,
    bulk: null,
    filters: {
      byBase: false,
      rarity: { enabled: false, value: rarity === 'Normal' ? 'normal' : rarity === 'Magic' ? 'magic' : 'nonunique' },
      ilvl: nf(item.itemLevel),
      quality: nf(item.quality),
      gemLevel: nf(null),
      tier: nf(null),
      // Like EE2: the filter turns on if the item has more sockets than normal for the class, or if it is corrupted (can no longer change).
      sockets: nf(socketCount || null, socketCount > baseRuneSockets(item.itemClass) || (item.corrupted && socketCount > 0)),
      gemSockets: nf(null),
      reqLevel: { enabled: false, min: null, max: item.levelReq ?? null },
      corrupted: 'any',
      twiceCorrupted: 'any',
      mirrored: 'any',
      sanctified: 'any',
      foil: 'any',
      noFractured: false,
      listed: '',
      currency: '',
    },
    stats: [],
    sockets: { total: socketCount, empty: Math.max(0, socketCount - item.mods.filter((m) => m.kind === 'rune').length) },
    augCategory: augCategoryOf(item.itemClass),
    candidates: [],
    simQuality: null,
    itemQuality: item.quality ?? 0,
    unmatched: [],
    preset: 'pseudo',
    canBase: false,
  };

  // Uncut gems: the exchange market has one entry per level ("Uncut Skill Gem (Level 5)").
  // The game writes the level in the name ("Uncut Spirit Gem (Level 18)"); EE2 sends it to the exchange by that name (GdE 0.8.4).
  const uncut = /^(Uncut (?:Skill|Support|Spirit) Gem)(?: \(Level (\d+)\))?$/i.exec(item.name || item.base || '');
  const uncutLvl = Number(uncut?.[2]) || Number(/(\d+)/.exec(prop('Level') ?? '')?.[1]) || 0;
  if (uncut && uncutLvl) {
    const u = data.currency(`${uncut[1]} (Level ${uncutLvl})`);
    if (u) return { ...base, mode: 'bulk', title: u.text, subtitle: stack ? `x${stack}` : '', bulk: { id: u.id, text: u.text, image: u.image, group: u.group, stack: Number(stack) || 1 } };
  }

  // Currencies, fragments, essences...: exchange market.
  const cur = (item.name && data.currency(item.name)) || (item.base && data.currency(item.base)) || undefined;
  const stackable = !!stack || rarity === 'Currency' || /Currency|Fragments|Omens|Essences|Runes|Soul Cores|Uncut|Idols|Abyss|Delirium|Breach|Ritual|Expedition|Verisium|Vaal/i.test(item.itemClass);
  // Lineage gems are sold on the exchange, not in the regular search (as in Exiled Exchange 2).
  const lineage = cur?.group === 'LineageSupportGems';
  if (cur && (lineage || (stackable && rarity !== 'Gem' && !/Gems$/.test(item.itemClass)))) {
    return { ...base, mode: 'bulk', title: cur.text, subtitle: stack ? `x${stack}` : '', bulk: { id: cur.id, text: cur.text, image: cur.image, group: cur.group, stack: Number(stack) || 1 } };
  }

  // Gems
  if (rarity === 'Gem' || /Gems$/.test(item.itemClass)) {
    const lvl = Number(/^(\d+)/.exec(prop('Level') ?? '')?.[1]) || null;
    return {
      ...base,
      gem: item.name,
      fixedLabel: cls,
      baseType: null,
      subtitle: '',
      subtitleLevel: lvl ?? undefined,
      // Exiled Exchange 2 thresholds: level only counts from 19 up (3 on special supports) and quality from 16.
      filters: { ...base.filters, sockets: nf(null), gemSockets: nf(socketCount || null, socketCount >= 3 && !SPECIAL_SUPPORT.has(item.name)), gemLevel: nf(lvl, !!lvl && lvl >= (SPECIAL_SUPPORT.has(item.name) ? 3 : 19)), quality: nf(item.quality, !!item.quality && item.quality >= 16), corrupted: 'any', mirrored: 'any', sanctified: 'any' },
    };
  }

  const isUnique = rarity === 'Unique';
  const isWaystone = base.category === 'map.waystone';
  // Current game text only has the tier in the base ("Waystone (Tier 16)"), like EE2 reads it from the base.
  const tier = Number(/(\d+)/.exec(prop('Waystone Tier') ?? '')?.[1]) || Number(/\(Tier (\d+)\)/.exec(item.base || item.name)?.[1]) || null;
  const plan = { ...base };
  if (item.unidentified) {
    plan.filters.byBase = true;
    plan.reason = 'price.r.unidentified';
    if (rarity === 'Unique') plan.candidates = data.uniquesOf(item.base || item.name);
  } else if (isUnique) {
    plan.unique = { name: item.name, type: item.base };
    plan.category = null;
  } else if (rarity === 'Normal') {
    plan.filters.byBase = true;
  }
  if (isWaystone) {
    plan.isWaystone = true;
    plan.title = tier ? `Waystone (Tier ${tier})` : 'Waystone';
    plan.subtitle = '';
    plan.fixedLabel = `${plan.categoryLabel}`;
  }
  if (isWaystone && tier) {
    plan.filters.tier = { enabled: true, min: tier, max: tier };
    plan.filters.byBase = false;
    plan.filters.mirrored = 'any';
    plan.filters.sanctified = 'any';
  }
  if (isUnique) {
    plan.foilItem = item.foil || undefined;
    plan.filters.mirrored = 'any';
    plan.filters.sanctified = 'any';
  }
  // Magic jewel (to adorn): only magic ones enter the comparison (EE2).
  if (item.itemClass === 'Jewels' && rarity === 'Magic') plan.filters.rarity = { enabled: true, value: 'magic' };
  // Normal: the exact rarity comes already on (only it accepts a Chance Orb, as in Exiled Exchange 2).
  if (rarity === 'Normal' && !isWaystone) plan.filters.rarity.enabled = true;
  plan.canToggleBase = !!plan.baseType && !!plan.category && !isUnique && !isWaystone && !item.unidentified;
  if (isUnique) plan.fixedLabel = plan.baseType ?? '';
  if (!plan.canToggleBase && !plan.fixedLabel) plan.fixedLabel = plan.baseType ?? plan.categoryLabel;
  // Corrupted, mirrored and sanctified start off (any); the player turns on whichever chip they want.
  // "Corrupted" already includes the twice corrupted ones: there is no separate filter for them.
  plan.filters.corrupted = 'any';
  plan.filters.twiceCorrupted = 'any';

  // No category of its own in the app, but the site sells this base: searches by type (covers any item in the game).
  const typeName = item.base || item.name;
  if (!plan.category && !plan.unique && !plan.filters.byBase && !plan.gem && typeName && data.hasType(typeName)) {
    plan.filters.byBase = true;
    plan.baseType = typeName;
    plan.fixedLabel = typeName;
  }
  if (!plan.category && !plan.unique && !plan.filters.byBase && !plan.gem) {
    return { ...plan, mode: 'unsupported', reason: 'price.r.unsupported', reasonArg: item.itemClass || '?' };
  }

  // Mods → site filters. As in Exiled Exchange 2, no mod comes checked: only the pseudo mods
  // (resistances and life) and important properties (pure defense, high elemental damage, waystone rarity).
  const stats = [];
  const unmatched = [];
  // filter -> running sum of the same stat from more than one mod (GdE 0.8.4, EE2 sumStatsByModType)
  const summed = new Map();
  // weapons and armour pieces carry the "(Local)" version of attack speed, accuracy and defences, quivers do not (GdE 0.7.0)
  const category = CLASS_TO_CATEGORY[canonicalClass(item.itemClass)] ?? '';
  const preferLocal = (category.startsWith('weapon.') || category.startsWith('armour.')) && category !== 'armour.quiver';
  for (const mod of item.unidentified ? [] : item.mods) {
    for (const parts of mod.lines) {
      const text = lineText(parts);
      // Tablet: "8 uses remaining" becomes the pseudo "# uses remaining (Tablets)" (EE2); the "Empowers the Map Boss" line does not set the price.
      if (item.itemClass === 'Tablets') {
        const uses = /^(\d+) uses? remaining$/i.exec(text);
        if (uses) {
          const n = Number(uses[1]);
          const id = 'pseudo.pseudo_number_of_uses_remaining';
          if (data.statId('# uses remaining (tablets)', ['pseudo'])) stats.push({ key: id, kind: 'stat', tradeId: id, tag: 'pseudo', text: `${n} uses remaining (Tablets)`, value: n, enabled: true, min: n, max: null });
          continue;
        }
        // The implicit ("Adds a Mirror of Delirium to a Map") comes with the base, already searched by type.
        if (mod.kind === 'implicit' || /^Empowers the Map Boss/i.test(text)) continue;
      }
      // Like EE2: a "Grants Skill" line is a skill mod on the trade site.
      const types = /^Grants Skill: /.test(text) ? ['skill'] : typesFor(mod, item.itemClass);
      const opt = data.optionStat(text, types);
      if (opt) {
        stats.push({ key: 'opt:' + text, kind: 'stat', tradeId: opt.id, tag: opt.type, text, value: null, option: opt.option, enabled: opt.type === 'enchant', min: null, max: null });
        continue;
      }
      const match = data.matchStat(text, types);
      if (!match) {
        unmatched.push(text);
        continue;
      }
      const { hit, key, values } = match;
      // Repeated line without a number (e.g. two "Legacy of Silver" on Mageblood): a single filter.
      if (values.length === 0 && stats.some((x) => x.tradeId === hit.id)) continue;
      const v = value(values);
      const b = bounds(parts);
      const same = values.length ? stats.find((x) => x.kind === 'stat' && x.key === key && statGroup(x.tag) === statGroup(hit.type) && summed.get(x)?.values.length === values.length) : undefined;
      if (same) {
        mergeStat(same, summed.get(same), hit.id, values, b ?? { lo: v, hi: v }, mod, data, item.itemClass === 'Tablets' ? 0 : range);
        continue;
      }
      const r = v === null ? { min: null, max: null } : withRange(v, item.itemClass === 'Tablets' ? 0 : range, b);
      // Special origin (fractured, crafted, desecrated) or corruption enhancement: tag and, if there is one, the "normal" id of the same mod.
      const origin =
        hit.type === 'fractured' ? 'fractured' : hit.type === 'crafted' ? 'crafted' : hit.type === 'desecrated' ? 'desecrated' : hit.type === 'enchant' && mod.origin === 'corrupted' ? 'corrupted' : undefined;
      const alt = origin === 'fractured' || origin === 'crafted' || origin === 'desecrated' ? (data.statId(key, ['explicit'])?.id ?? undefined) : undefined;
      // On a waystone the mods (monster extra damage etc.) do not set the price: they stay hidden and unchecked.
      const filter = {
        key,
        kind: 'stat',
        tradeId: hit.id,
        tag: hit.type,
        text,
        value: v,
        tier: mod.tier,
        roll: mod.roll,
        enabled: false,
        min: r.min,
        max: r.max,
        hidden: isWaystone || undefined,
        origin,
        alt: alt && alt !== hit.id ? alt : undefined,
        localId: data.localOf?.(hit.id),
        altLocal: alt && alt !== hit.id ? data.localOf?.(alt) : undefined,
        preferLocal: preferLocal || undefined,
        // Default: any (the special modifier OR the normal one); "this type only" is the player's choice.
        anyOrigin: !!(alt && alt !== hit.id),
        ranged: !!b && b.hi > b.lo,
        lo: b?.lo,
        hi: b?.hi,
        variant: isUnique && values.length === 0 && /^legacy of /i.test(text) ? true : undefined,
      };
      stats.push(filter);
      if (values.length) summed.set(filter, { template: hit.text, values: [...values], lo: b?.lo ?? v, hi: b?.hi ?? v, tiers: mod.tier != null ? [mod.tier] : [], rolls: mod.roll != null ? [mod.roll] : [] });
    }
  }
  // Base with craft value (EE2: "Item base"): high ilvl, fractured or exceptional quality, without being finished or corrupted.
  const fractured = item.mods.some((m) => m.origin === 'fractured');
  const crafted = item.mods.some((m) => m.origin === 'crafted');
  const craftingValue = (item.itemLevel ?? 0) >= ilvlCap(item.itemClass) - 15 || fractured || (item.quality ?? 0) > 20 || (item.itemClass === 'Jewels' && rarity === 'Magic') || socketCount > baseRuneSockets(item.itemClass);
  const finished = crafted || (item.quality ?? 0) === 20;
  plan.canBase = !!plan.category && !isUnique && !isWaystone && !item.unidentified && !item.corrupted && (rarity === 'Rare' || rarity === 'Magic') && craftingValue && !finished && !/Charm|Relic|Tablet|Flask/.test(item.itemClass);
  const baseMode = preset === 'base' && plan.canBase;
  plan.preset = baseMode ? 'base' : 'pseudo';
  // Uniques do not use pseudo mods (the price depends on each mod); waystones only use the properties; the base sums nothing.
  const pseudo = isWaystone || isUnique || baseMode || item.itemClass === 'Tablets' ? [] : pseudoFilters(stats, range);
  const props = isWaystone ? mapFilters(item, range) : baseMode ? [] : propertyFilters(item, range);
  plan.stats = [...pseudo, ...props, ...stats];
  const empty = emptyModifierFilter(item, stats, isWaystone, baseMode);
  if (empty) plan.stats.push(empty);
  if (baseMode) {
    const f = plan.filters;
    const explicitCount = stats.filter((x) => x.tag === 'explicit').length;
    f.byBase = true;
    f.ilvl = { enabled: !!item.itemLevel, min: item.itemLevel ? Math.min(item.itemLevel, ilvlCap(item.itemClass)) : null, max: null };
    f.rarity = { enabled: true, value: rarity === 'Magic' ? 'magic' : 'nonunique' };
    f.noFractured = !fractured;
    for (const x of stats) {
      if (x.tag === 'explicit') {
        // Rare with 5 or more mods: the base price does not depend on them (like EE2); otherwise only tier 1 and 2 ones.
        const skip = rarity === 'Rare' && explicitCount >= 5;
        if (skip) x.hidden = true;
        x.enabled = !skip && !fractured && (x.tier ?? 9) <= 2;
      } else x.enabled = x.tag !== 'rune' && (x.tag !== 'implicit' || !fractured);
    }
  }
  // Charms, relics and tablets: all mods count (EE2).
  if (!isUnique && /^(Charms|Relics|Tablets)$/.test(item.itemClass)) for (const x of stats) if (!x.hidden) x.enabled = true;
  // Quality (EE2): charm from 10 up, flask above 20 and exceptional equipment (above 20; not rares).
  const q = item.quality ?? 0;
  if (item.itemClass === 'Charms') plan.filters.quality.enabled = q >= 10;
  else if (/Flasks$/.test(item.itemClass)) plan.filters.quality.enabled = q > 20;
  else if (AUG_CLASSES.has(item.itemClass) && q > 20 && rarity !== 'Rare') plan.filters.quality.enabled = true;
  // Uniques: we check the variable value modifiers (what tells one apart from another) and the variants (Legacy of Silver...);
  // fixed value ones and runes do not change the price. Few mods and none variable: all checked.
  if (isUnique) {
    const visible = plan.stats.filter((s) => !s.hidden && s.kind === 'stat' && s.tag !== 'rune' && s.tag !== 'skill');
    for (const s of visible) s.enabled = !!s.ranged || !!s.variant;
    if (!visible.some((s) => s.enabled) && visible.length && visible.length <= 3) for (const s of visible) s.enabled = true;
  }
  // Corruption enhancement: part of the price (as in Exiled Exchange 2 and PoE Overlay II).
  for (const s of plan.stats) if (s.origin === 'corrupted' && !isWaystone && !s.hidden) s.enabled = true;
  // Twice corrupted: the price comes from the item type; no modifier enters by default (can be checked by hand).
  if (item.twiceCorrupted) {
    plan.statsIgnored = true;
    for (const s of plan.stats) if (s.kind === 'stat') s.enabled = false;
  }
  plan.unmatched = unmatched;
  plan.fixedRange = item.itemClass === 'Tablets';
  // Defense and physical damage compared at quality 20 (EE2): a 0% item is searched as if it were 20%.
  if (!baseMode && AUG_CLASSES.has(item.itemClass) && q < 20 && plan.stats.some((x) => x.kind === 'prop' && x.propKey && ['ar', 'ev', 'es', 'pdps'].includes(x.propKey))) {
    return applyQuality(plan, item, 20, range);
  }
  return plan;
}

const STATUS = { securable: 'securable', available: 'available', online: 'online', any: 'any' };

/** Every site id a filter accepts: the item's own, the normal version (if "any origin") and the "(Local)" twins. */
export function statIds(s) {
  const ids = [s.tradeId, s.localId];
  if (s.anyOrigin && s.alt) ids.push(s.alt, s.altLocal);
  return ids.filter((id) => !!id);
}

/** Body of POST /api/trade2/search, same as Exiled Exchange 2's. */
/** `simple`: without "special OR normal" groups (each counts as 2 filters on the site); used when the site answers "Query is too complex". */
export function buildSearchQuery(plan, listing, currencyOption, simple = false) {
  // Like EE2: unchecked filters stay in the search, marked as disabled, so the player can re-enable them on the site. In the simple version they are removed.
  const withDisabled = !simple;
  const filters = {};
  const set = (group, key, value) => {
    (filters[group] ??= { filters: {} }).filters[key] = value;
  };
  const query = { status: { option: STATUS[listing] }, stats: [{ type: 'and', filters: [] }], filters };
  const f = plan.filters;
  if (plan.unique) {
    query['name'] = plan.unique.name;
    query['type'] = plan.unique.type;
  } else if (plan.gem) {
    query['type'] = plan.gem;
  } else if (f.byBase && plan.baseType) {
    query['type'] = plan.baseType;
  } else if (plan.category) {
    set('type_filters', 'category', { option: plan.category });
  }
  const range = (v, withMax = true) => {
    const r = {};
    if (v.min) r['min'] = v.min;
    if (withMax && v.max) r['max'] = v.max;
    return r;
  };
  if (plan.unique) set('type_filters', 'rarity', { option: f.foil === 'yes' ? 'uniquefoil' : 'unique' });
  else if (f.rarity.enabled) set('type_filters', 'rarity', { option: f.rarity.value });
  const setRange = (group, key, v) => {
    const r = range(v);
    if (v.enabled && Object.keys(r).length) set(group, key, r);
  };
  setRange('type_filters', 'ilvl', f.ilvl);
  setRange('type_filters', 'quality', f.quality);
  setRange('equipment_filters', 'rune_sockets', f.sockets);
  if (f.reqLevel.enabled && f.reqLevel.max) set('req_filters', 'lvl', { max: f.reqLevel.max });
  setRange('misc_filters', 'gem_level', f.gemLevel);
  setRange('misc_filters', 'gem_sockets', f.gemSockets);
  setRange('map_filters', 'map_tier', f.tier);
  if (f.corrupted !== 'any') set('misc_filters', 'corrupted', { option: f.corrupted === 'yes' ? 'true' : 'false' });
  if (f.twiceCorrupted === 'yes' && f.corrupted === 'yes') set('misc_filters', 'twice_corrupted', { option: 'true' });
  if (f.mirrored !== 'any') set('misc_filters', 'mirrored', { option: f.mirrored === 'yes' ? 'true' : 'false' });
  if (f.noFractured) set('misc_filters', 'fractured_item', { option: 'false' });
  if (f.sanctified === 'yes') set('misc_filters', 'sanctified', { option: 'true' });
  else if (f.sanctified === 'no' && f.corrupted !== 'yes') set('misc_filters', 'sanctified', { option: 'false' });
  const cur = f.currency || currencyOption;
  if (cur) set('trade_filters', 'price', { option: cur });
  if (f.listed) set('trade_filters', 'indexed', { option: f.listed });
  set('trade_filters', 'collapse', { option: 'true' });

  const list = (query['stats'])[0].filters;
  for (const s of plan.stats) {
    if (!s.enabled) {
      if (withDisabled && s.kind === 'stat' && s.tradeId && !s.hidden) {
        const v = {};
        if (s.option !== undefined) v['option'] = s.option;
        if (s.min !== null) v['min'] = s.min;
        if (s.max !== null) v['max'] = s.max;
        list.push({ id: s.tradeId, value: v, disabled: true });
      }
      continue;
    }
    const value = {};
    if (s.option !== undefined) value['option'] = s.option;
    if (s.min !== null) value['min'] = s.min;
    if (s.max !== null) value['max'] = s.max;
    if (s.kind === 'stat' && !simple && statIds(s).length > 1) {
      // fractured/crafted/desecrated OR normal, and local OR global: "count" group with at least one (GdE 0.7.0)
      (query['stats']).push({ type: 'count', value: { min: 1 }, filters: statIds(s).map((id) => ({ id, value, disabled: false })) });
    } else if (s.kind === 'stat') {
      // simplified search (the site found it too complex): one id only, the normal version, local on weapons and armour
      const base = s.anyOrigin && s.alt ? s.alt : s.tradeId;
      const local = s.anyOrigin && s.alt ? s.altLocal : s.localId;
      list.push({ id: s.preferLocal && local ? local : base, value, disabled: false });
    }
    else if (s.kind === 'prop') set('equipment_filters', s.propKey, value);
    else set('map_filters', s.propKey, value);
  }
  return { query, sort: { price: 'asc' } };
}

/** Body of POST /api/trade2/exchange (exchange market). */
export function buildExchangeQuery(want, have, listing, minimum) {
  return {
    engine: 'new',
    query: { status: { option: listing === 'any' ? 'any' : 'online' }, have, want: [want], ...(minimum ? { minimum } : {}) },
    sort: { have: 'asc' },
  };
}
