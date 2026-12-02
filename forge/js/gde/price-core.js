// Price check logic without DOM, ported from Guia do Exilado (MIT: src/app/core/price/price-data.service.ts,
// price-build.ts, price-tip.ts; GdE follows Exiled Exchange 2). The trade site's data (stats, items, static) is indexed
// here; buildPlan turns a parsed item into editable filters and buildSearchQuery / buildExchangeQuery into the site's
// request bodies. tools/gde_price_check.mjs tests it in node.

// ---------------------------------------------------------------- trade data (GdE PriceDataService)

/** Modifier text normalized for matching: numbers become "#", no "+" in front. Same for the item and the site. */
export function normalizeStat(text) {
  const values = [];
  const key = String(text).replace(/[+-]?\d+(?:\.\d+)?/g, (m) => { values.push(parseFloat(m)); return '#'; })
    .replace(/\+#/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
  return { key, values };
}
const normalizeTrade = (text) => text.replace(/\+#/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

/** Index of /api/trade2/data/{stats,items,static}. */
export function indexTradeData(raw) {
  const statByKey = new Map();
  const optionStats = [];
  const uniqueByBase = new Map();
  const staticByText = new Map();
  const staticById = new Map();
  for (const g of raw.stats ?? []) {
    for (const e of g.entries ?? []) {
      const key = normalizeTrade(e.text);
      let m = statByKey.get(key);
      if (!m) statByKey.set(key, (m = new Map()));
      if (!m.has(g.id)) m.set(g.id, { id: e.id, text: e.text });
      if (e.option?.options?.length && e.text.includes('#')) {
        const [pre, post] = e.text.split('#');
        optionStats.push({ id: e.id, type: g.id, pre: pre.toLowerCase(), post: (post ?? '').toLowerCase(), options: new Map(e.option.options.map((o) => [String(o.text).toLowerCase().trim(), o.id])) });
      }
    }
  }
  for (const g of raw.items ?? []) {
    for (const e of g.entries ?? []) {
      if (!e.flags?.unique || !e.name || !e.type) continue;
      const k = e.type.toLowerCase();
      const list = uniqueByBase.get(k) ?? [];
      if (!list.includes(e.name)) list.push(e.name);
      uniqueByBase.set(k, list);
    }
  }
  for (const g of raw.static ?? []) {
    for (const e of g.entries ?? []) {
      const entry = { id: e.id, text: e.text, image: e.image ? 'https://web.poecdn.com' + e.image : '', group: g.id };
      staticByText.set(String(e.text).toLowerCase(), entry);
      staticById.set(e.id, entry);
    }
  }
  return {
    /** site id for a normalized text, preferring the types in the given order */
    statId(key, types) {
      const m = statByKey.get(key);
      if (!m) return null;
      for (const t of types) { const hit = m.get(t); if (hit) return { ...hit, type: t }; }
      return null;
    },
    /** modifier with an option list (anoint "Allocates X"): the site id and the chosen option */
    optionStat(line, types) {
      const t = line.toLowerCase().replace(/\s*\((?:passive|notable)[^)]*\)\s*$/, '').trim();
      for (const o of optionStats) {
        if (!types.includes(o.type) || !t.startsWith(o.pre) || !t.endsWith(o.post)) continue;
        const mid = t.slice(o.pre.length, t.length - o.post.length).trim();
        const hit = o.options.get(mid) ?? o.options.get(t);
        if (hit !== undefined) return { id: o.id, type: o.type, option: hit };
      }
      return null;
    },
    uniquesOf: (base) => uniqueByBase.get(String(base).toLowerCase()) ?? [],
    currency: (textOrId) => staticByText.get(String(textOrId).toLowerCase()) ?? staticById.get(textOrId),
  };
}

// ---------------------------------------------------------------- plan (GdE price-build.ts)

const CLASS_TO_CATEGORY = {
  Helmets: 'armour.helmet', 'Body Armours': 'armour.chest', Gloves: 'armour.gloves', Boots: 'armour.boots', Shields: 'armour.shield',
  Bucklers: 'armour.buckler', Foci: 'armour.focus', Quivers: 'armour.quiver', Amulets: 'accessory.amulet', Rings: 'accessory.ring',
  Belts: 'accessory.belt', Wands: 'weapon.wand', Sceptres: 'weapon.sceptre', Staves: 'weapon.staff', Bows: 'weapon.bow',
  Crossbows: 'weapon.crossbow', 'One Hand Maces': 'weapon.onemace', 'Two Hand Maces': 'weapon.twomace', Quarterstaves: 'weapon.warstaff',
  Spears: 'weapon.spear', Flails: 'weapon.flail', Daggers: 'weapon.dagger', Claws: 'weapon.claw', 'One Hand Swords': 'weapon.onesword',
  'Two Hand Swords': 'weapon.twosword', 'One Hand Axes': 'weapon.oneaxe', 'Two Hand Axes': 'weapon.twoaxe', Talismans: 'weapon.talisman',
  Jewels: 'jewel', 'Life Flasks': 'flask.life', 'Mana Flasks': 'flask.mana', Charms: 'flask.charm', Waystones: 'map.waystone',
  Relics: 'sanctum.relic', Tablets: 'map.tablet', 'Skill Gems': 'gem.activegem', 'Support Gems': 'gem.supportgem', 'Meta Gems': 'gem.metagem',
};
const AUG_CATEGORY = { Staves: 'Staff', Quarterstaves: 'Warstaff', Foci: 'Focus', 'Body Armours': 'Body Armour' };
const AUG_CLASSES = new Set(['Helmets', 'Body Armours', 'Gloves', 'Boots', 'Shields', 'Bucklers', 'Foci', 'Wands', 'Sceptres', 'Staves', 'Bows', 'Crossbows', 'One Hand Maces', 'Two Hand Maces', 'Quarterstaves', 'Spears', 'Flails', 'Daggers', 'Claws', 'One Hand Swords', 'Two Hand Swords', 'One Hand Axes', 'Two Hand Axes', 'Talismans']);
/** Item class -> equipment type of the rune data (augments.json). */
export const augCategoryOf = (itemClass) => (AUG_CLASSES.has(itemClass) ? AUG_CATEGORY[itemClass] ?? itemClass.replace(/s$/, '') : null);

export const LISTINGS = ['securable', 'available', 'online', 'any'];
export const LISTED_OPTIONS = ['', '1day', '3days', '1week', '2weeks', '1month', '2months'];
/** Currencies the site's price filter accepts ('' = any). */
export const CURRENCY_OPTIONS = ['', 'exalted', 'chaos', 'divine'];

const lineText = (parts) => parts.map((p) => p.text ?? p.shown ?? '').join('');
function typesFor(mod) {
  if (mod.origin === 'fractured') return ['fractured', 'explicit'];
  if (mod.origin === 'crafted') return ['crafted', 'explicit'];
  if (mod.origin === 'desecrated' || mod.kind === 'desecrated') return ['desecrated', 'explicit'];
  if (mod.kind === 'implicit') return ['implicit', 'explicit'];
  if (mod.kind === 'rune') return ['rune', 'implicit'];
  if (mod.kind === 'enchant') return ['enchant'];
  return ['explicit', 'fractured', 'crafted', 'desecrated'];
}
/** "Adds # to #" uses the average of both values (EE2). */
const valueOf = (values) => (!values.length ? null : values.length >= 2 ? (values[0] + values[1]) / 2 : values[0]);
function bounds(parts) {
  const ranged = parts.filter((p) => p.value !== undefined && p.min !== undefined && p.max !== undefined);
  if (!ranged.length) return null;
  const avg = (f) => ranged.slice(0, 2).reduce((a, p) => a + f(p), 0) / Math.min(2, ranged.length);
  return { lo: avg((p) => p.min), hi: avg((p) => p.max) };
}

/**
 * Search minimum (EE2): with a tier range it goes down a fraction of the range (not of the value); without one, a
 * percentage of the value. Rounded down.
 */
export function withRange(v, percent, b) {
  const f = percent / 100;
  if (b && b.hi > b.lo && v > 0) return { min: Math.max(Math.floor(b.lo), Math.floor(v - (b.hi - b.lo) * f)), max: null };
  if (v >= 0) return { min: Math.floor(v * (1 - f)), max: null };
  return { min: Math.floor(v * (1 + f)), max: null };
}

const PSEUDO = { ele: 'pseudo.pseudo_total_elemental_resistance', chaos: 'pseudo.pseudo_total_chaos_resistance', life: 'pseudo.pseudo_total_life' };
const RES = {
  '#% to fire resistance': { ele: 1, chaos: 0 }, '#% to cold resistance': { ele: 1, chaos: 0 }, '#% to lightning resistance': { ele: 1, chaos: 0 },
  '#% to all elemental resistances': { ele: 3, chaos: 0 }, '#% to all resistances': { ele: 3, chaos: 1 },
  '#% to fire and lightning resistances': { ele: 2, chaos: 0 }, '#% to fire and cold resistances': { ele: 2, chaos: 0 }, '#% to cold and lightning resistances': { ele: 2, chaos: 0 },
  '#% to chaos resistance': { ele: 0, chaos: 1 }, '#% to fire and chaos resistances': { ele: 1, chaos: 1 }, '#% to cold and chaos resistances': { ele: 1, chaos: 1 },
  '#% to lightning and chaos resistances': { ele: 1, chaos: 1 },
};

/** Pseudo mods (EE2): resistances and life summed into one filter each, enabled; the summed mods go to "hidden". */
function pseudoFilters(stats, range) {
  let ele = 0, chaos = 0, life = 0;
  const eleSrc = [], chaosSrc = [], lifeSrc = [];
  for (const s of stats) {
    if (s.kind !== 'stat' || s.value === null || s.tag === 'rune') continue;
    const r = RES[s.key];
    if (r) {
      if (r.ele) { ele += s.value * r.ele; eleSrc.push(s); }
      if (r.chaos) { chaos += s.value * r.chaos; chaosSrc.push(s); }
    } else if (s.key === '# to maximum life') { life += s.value; lifeSrc.push(s); }
  }
  const out = [];
  const push = (id, text, v, src) => {
    const r = withRange(v, range);
    out.push({ key: id, kind: 'stat', tradeId: id, tag: 'pseudo', text, value: v, enabled: true, min: r.min, max: r.max });
    for (const x of src) x.hidden = true;
  };
  if (ele > 0) push(PSEUDO.ele, `+${ele}% total Elemental Resistance`, ele, eleSrc);
  if (chaos > 0) push(PSEUDO.chaos, `+${chaos}% total to Chaos Resistance`, chaos, chaosSrc);
  if (life > 0) push(PSEUDO.life, `+${life} total maximum Life`, life, lifeSrc);
  return out;
}

const num = (v) => { const m = /-?\d+(?:[.,]\d+)?/.exec(v ?? ''); return m ? parseFloat(m[0].replace(',', '.')) : null; };
const avgRange = (text) => [...String(text).matchAll(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g)].reduce((a, x) => a + (parseFloat(x[1]) + parseFloat(x[2])) / 2, 0);

/** Base properties: defences (armour) and damage per second (weapons), EE2. */
function propertyFilters(item, range) {
  const out = [];
  const prop = (re) => item.properties.find((p) => re.test(p.label))?.value;
  const mk = (propKey, text, v, enabled) => { const r = withRange(v, range); return { key: 'prop:' + propKey, kind: 'prop', tradeId: '', propKey, tag: 'property', text, value: v, orig: v, enabled, min: r.min, max: r.max }; };
  const ar = num(prop(/^Armour$/)), ev = num(prop(/^Evasion( Rating)?$/)), es = num(prop(/^Energy Shield$/));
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
    const pdps = phys * aps, edps = ele * aps, dps = pdps + edps;
    if (dps > 0) {
      if (edps > 0) out.push(mk('edps', `Elemental DPS: ${edps.toFixed(1)}`, edps, edps / dps >= 0.15));
      if (pdps > 0) out.push(mk('pdps', `Physical DPS: ${pdps.toFixed(1)}`, pdps, pdps / dps >= 0.67));
    }
  }
  return out;
}

const MAP_PROPS = [
  { label: /^Item Rarity$/, key: 'map_iir', text: 'Item Rarity', on: true },
  { label: /^(Monster )?Pack Size$/, key: 'map_packsize', text: 'Pack Size', on: false },
  { label: /^Monster Rarity$/, key: 'map_rare_monsters', text: 'Monster Rarity', on: true },
  { label: /^Monster Effectiveness$/, key: 'map_magic_monsters', text: 'Monster Effectiveness', on: false },
  { label: /^Waystone Drop Chance$/, key: 'map_bonus', text: 'Waystone Drop Chance', on: false },
  { label: /^Revives Available$/, key: 'map_revives', text: 'Revives Available', on: false },
];
function mapFilters(item, range) {
  const out = [];
  for (const m of MAP_PROPS) {
    const p = item.properties.find((x) => m.label.test(x.label));
    const v = num(p?.value);
    if (v === null || v <= 0) continue;
    const r = withRange(v, range);
    out.push({ key: 'map:' + m.key, kind: 'map', tradeId: '', propKey: m.key, tag: 'property', text: `${m.text}: ${p.value.replace(/^\+/, '')}`, value: v, enabled: m.on, min: r.min, max: r.max });
  }
  return out;
}

/** Sum of the item's "#% increased X" that apply to the defence/damage `kind`. */
function increasedFor(item, kind) {
  const names = { ar: ['armour', 'armour and evasion', 'armour and energy shield'], ev: ['evasion rating', 'evasion', 'armour and evasion', 'evasion and energy shield'], es: ['energy shield', 'armour and energy shield', 'evasion and energy shield'], pdps: ['physical damage'] };
  let sum = 0;
  for (const m of item.mods) for (const parts of m.lines) {
    const mm = /^(\d+)% increased (.+)$/i.exec(lineText(parts).replace(/^\+/, '').trim());
    if (mm && names[kind].includes(mm[2].toLowerCase().trim())) sum += Number(mm[1]);
  }
  return sum;
}

/** Quality editor: defences and physical DPS at another quality (base = total / (1 + q + inc); new = base * (1 + q' + inc)). */
export function applyQuality(plan, item, quality, range) {
  const oldQ = item.quality ?? 0;
  const newQ = quality ?? oldQ;
  const stats = plan.stats.map((s) => {
    if (s.kind !== 'prop' || !s.propKey || s.orig === undefined || !['ar', 'ev', 'es', 'pdps'].includes(s.propKey)) return s;
    const inc = increasedFor(item, s.propKey);
    const v = s.orig * ((100 + newQ + inc) / (100 + oldQ + inc));
    const r = withRange(v, range);
    const shown = s.propKey === 'pdps' ? v.toFixed(1) : String(Math.round(v));
    return { ...s, value: v, text: `${s.text.split(':')[0]}: ${shown}`, min: r.min, max: r.max };
  });
  return { ...plan, stats, simQuality: quality === null || newQ === oldQ ? null : newQ };
}

/** Editable search plan for a parsed item. `reason` / `gemLevel` are for the UI (i18n there). */
export function buildPlan(item, data, range) {
  const rarity = item.rarity;
  const prop = (label) => item.properties.find((p) => p.label === label)?.value;
  const stack = /^(\d+)/.exec(prop('Stack Size') ?? '')?.[1];
  const cls = item.itemClass.replace(/s$/, '');
  const socketCount = (item.sockets?.match(/S/g) ?? []).length;
  const nf = (v, enabled = false) => ({ enabled: enabled && !!v, min: v ?? null, max: null });
  const base = {
    mode: 'search', title: item.name || item.base, subtitle: item.name && item.base ? item.base : '', rarity,
    category: CLASS_TO_CATEGORY[item.itemClass] ?? null, categoryLabel: cls, isWaystone: false, canToggleBase: false, fixedLabel: '',
    unique: null, gem: null, gemLevel: null, baseType: item.base || null, bulk: null,
    filters: {
      byBase: false, rarity: { enabled: false, value: rarity === 'Normal' ? 'normal' : rarity === 'Magic' ? 'magic' : 'nonunique' },
      ilvl: nf(item.itemLevel), quality: nf(item.quality), gemLevel: nf(null), tier: nf(null), sockets: nf(socketCount || null),
      reqLevel: { enabled: false, min: null, max: item.levelReq ?? null }, corrupted: 'any',
      noMirrored: rarity === 'Normal' || rarity === 'Magic' || rarity === 'Rare', noSanctified: rarity === 'Normal' || rarity === 'Magic' || rarity === 'Rare',
      listed: '', currency: '',
    },
    stats: [], sockets: { total: socketCount, empty: Math.max(0, socketCount - item.mods.filter((m) => m.kind === 'rune').length) },
    augCategory: augCategoryOf(item.itemClass), candidates: [], simQuality: null, itemQuality: item.quality ?? 0, unmatched: [],
  };

  // currency, fragments, essences...: the exchange market
  const cur = (item.name && data.currency(item.name)) || (item.base && data.currency(item.base)) || undefined;
  const stackable = !!stack || rarity === 'Currency' || /Currency|Fragments|Omens|Essences|Runes|Soul Cores|Uncut|Idols|Abyss|Delirium|Breach|Ritual|Expedition|Verisium|Vaal/i.test(item.itemClass);
  if (cur && stackable && rarity !== 'Gem' && !/Gems$/.test(item.itemClass)) {
    return { ...base, mode: 'bulk', title: cur.text, subtitle: stack ? `x${stack}` : '', bulk: { id: cur.id, text: cur.text, image: cur.image, group: cur.group, stack: Number(stack) || 1 } };
  }

  if (rarity === 'Gem' || /Gems$/.test(item.itemClass)) {
    const lvl = Number(/^(\d+)/.exec(prop('Level') ?? '')?.[1]) || null;
    return {
      ...base, gem: item.name, gemLevel: lvl, fixedLabel: cls, baseType: null,
      filters: { ...base.filters, gemLevel: nf(lvl, !!lvl && lvl > 1), quality: nf(item.quality, !!item.quality && item.quality >= 10), corrupted: item.corrupted ? 'yes' : 'no', noMirrored: false, noSanctified: false },
    };
  }

  const isUnique = rarity === 'Unique';
  const isWaystone = base.category === 'map.waystone';
  const tier = Number(/(\d+)/.exec(prop('Waystone Tier') ?? '')?.[1]) || null;
  const plan = { ...base };
  if (item.unidentified) {
    plan.filters.byBase = true;
    plan.reason = 'unidentified';
    if (isUnique) plan.candidates = data.uniquesOf(item.base || item.name);
  } else if (isUnique) {
    plan.unique = { name: item.name, type: item.base };
    plan.category = null;
  } else if (rarity === 'Normal') plan.filters.byBase = true;
  if (isWaystone) {
    plan.isWaystone = true;
    plan.title = tier ? `Waystone (Tier ${tier})` : 'Waystone';
    plan.subtitle = '';
    plan.fixedLabel = plan.categoryLabel;
  }
  if (isWaystone && tier) {
    plan.filters.tier = { enabled: true, min: tier, max: tier };
    plan.filters.byBase = false;
    plan.filters.noMirrored = false;
    plan.filters.noSanctified = false;
  }
  if (isUnique) { plan.filters.noMirrored = false; plan.filters.noSanctified = false; }
  // Normal: exact rarity on (only it takes a Chance Orb, EE2)
  if (rarity === 'Normal' && !isWaystone) plan.filters.rarity.enabled = true;
  plan.canToggleBase = !!plan.baseType && !!plan.category && !isUnique && !isWaystone && !item.unidentified;
  if (isUnique) plan.fixedLabel = plan.baseType ?? '';
  if (!plan.canToggleBase && !plan.fixedLabel) plan.fixedLabel = plan.baseType ?? plan.categoryLabel;
  // waystone: corrupted does not matter for the price; others: the item's state
  plan.filters.corrupted = isWaystone ? 'any' : item.corrupted ? 'yes' : 'no';
  // GdE 0.6.6: Twice Corrupted and Sanctified items are priced as such; a Foil Unique has its own price
  plan.filters.twiceCorrupted = !isWaystone && !!item.twiceCorrupted;
  plan.filters.sanctified = !isWaystone && !!item.sanctified;
  plan.foil = isUnique && !!item.foil;
  if (!plan.category && !plan.unique && !plan.filters.byBase && !plan.gem) return { ...plan, mode: 'unsupported', reason: 'unsupported' };

  // mods -> site filters. As EE2 none is on: only the pseudo mods and important properties are.
  const stats = [];
  const unmatched = [];
  for (const mod of item.unidentified ? [] : item.mods) {
    for (const parts of mod.lines) {
      const text = lineText(parts);
      const { key, values } = normalizeStat(text);
      const opt = data.optionStat(text, typesFor(mod));
      if (opt) { stats.push({ key: 'opt:' + text, kind: 'stat', tradeId: opt.id, tag: opt.type, text, value: null, option: opt.option, enabled: opt.type === 'enchant', min: null, max: null }); continue; }
      const hit = data.statId(key, typesFor(mod));
      if (!hit) { unmatched.push(text); continue; }
      const v = valueOf(values);
      const r = v === null ? { min: null, max: null } : withRange(v, range, bounds(parts));
      // on a waystone the mods do not set the price: hidden and off
      stats.push({ key, kind: 'stat', tradeId: hit.id, tag: hit.type, text, value: v, tier: mod.tier, roll: mod.roll, enabled: false, min: r.min, max: r.max, hidden: isWaystone || undefined });
    }
  }
  const pseudo = isWaystone || isUnique ? [] : pseudoFilters(stats, range);
  const props = isWaystone ? mapFilters(item, range) : propertyFilters(item, range);
  plan.stats = [...pseudo, ...props, ...stats];
  // uniques with few mods: all on (the price depends on them)
  if (isUnique) { const visible = plan.stats.filter((s) => !s.hidden); if (visible.length && visible.length <= 3) for (const s of visible) s.enabled = true; }
  plan.unmatched = unmatched;
  return plan;
}

/** Body of POST /api/trade2/search (as EE2). */
export function buildSearchQuery(plan, listing, currencyOption) {
  const filters = {};
  const set = (group, key, value) => { (filters[group] ??= { filters: {} }).filters[key] = value; };
  const query = { status: { option: listing }, stats: [{ type: 'and', filters: [] }], filters };
  const f = plan.filters;
  if (plan.unique) { query.name = plan.unique.name; query.type = plan.unique.type; }
  else if (plan.gem) query.type = plan.gem;
  else if (f.byBase && plan.baseType) query.type = plan.baseType;
  else if (plan.category) set('type_filters', 'category', { option: plan.category });
  const range = (v, withMax = true) => { const r = {}; if (v.min) r.min = v.min; if (withMax && v.max) r.max = v.max; return r; };
  if (plan.unique) set('type_filters', 'rarity', { option: plan.foil ? 'uniquefoil' : 'unique' });
  else if (f.rarity.enabled) set('type_filters', 'rarity', { option: f.rarity.value });
  const setRange = (group, key, v) => { const r = range(v); if (v.enabled && Object.keys(r).length) set(group, key, r); };
  setRange('type_filters', 'ilvl', f.ilvl);
  setRange('type_filters', 'quality', f.quality);
  setRange('equipment_filters', 'rune_sockets', f.sockets);
  if (f.reqLevel.enabled && f.reqLevel.max) set('req_filters', 'lvl', { max: f.reqLevel.max });
  setRange('misc_filters', 'gem_level', f.gemLevel);
  setRange('map_filters', 'map_tier', f.tier);
  if (f.corrupted !== 'any') set('misc_filters', 'corrupted', { option: f.corrupted === 'yes' ? 'true' : 'false' });
  if (f.noMirrored) set('misc_filters', 'mirrored', { option: 'false' });
  if (f.twiceCorrupted && f.corrupted === 'yes') set('misc_filters', 'twice_corrupted', { option: 'true' });
  if (f.sanctified) set('misc_filters', 'sanctified', { option: 'true' });
  else if (f.noSanctified && f.corrupted !== 'yes') set('misc_filters', 'sanctified', { option: 'false' });
  const cur = f.currency || currencyOption;
  if (cur) set('trade_filters', 'price', { option: cur });
  if (f.listed) set('trade_filters', 'indexed', { option: f.listed });
  set('trade_filters', 'collapse', { option: 'true' });
  for (const s of plan.stats) {
    if (!s.enabled) continue;
    const value = {};
    if (s.option !== undefined) value.option = s.option;
    if (s.min !== null) value.min = s.min;
    if (s.max !== null) value.max = s.max;
    if (s.kind === 'stat') query.stats[0].filters.push({ id: s.tradeId, value, disabled: false });
    else if (s.kind === 'prop') set('equipment_filters', s.propKey, value);
    else set('map_filters', s.propKey, value);
  }
  return { query, sort: { price: 'asc' } };
}

/** Body of POST /api/trade2/exchange (currency market). */
export const buildExchangeQuery = (want, have, listing, minimum) => ({
  engine: 'new',
  query: { status: { option: listing === 'any' ? 'any' : 'online' }, have, want: [want], ...(minimum ? { minimum } : {}) },
  sort: { have: 'asc' },
});

/** Rare items: median of the cheapest matching listings (in Divine) and a confidence level; computed locally. */
export function estimate(plan, divs, total) {
  if (!plan || plan.mode !== 'search' || plan.rarity !== 'Rare' || plan.unique) return null;
  const d = divs.slice(0, 10).filter((x) => x !== null).sort((a, b) => a - b);
  if (d.length < 2) return null;
  return { low: d[0], mid: d[Math.floor(d.length / 2)], high: d[d.length - 1], n: d.length, level: total >= 20 && d.length >= 8 ? 'high' : total >= 5 ? 'mid' : 'low' };
}

/** Same seller at the same price: one row with a count. */
export function groupRows(rows) {
  const out = [];
  for (const r of rows) {
    const same = out.find((o) => o.account === r.account && o.currency === r.currency && o.amount === r.amount);
    if (same) same.count++; else out.push({ ...r, count: 1 });
  }
  return out;
}

// ---------------------------------------------------------------- listing preview (GdE price-tip.ts)

/** "[Resistances|Fire Resistance]" -> "Fire Resistance"; "[Armour]" -> "Armour". */
export const cleanMarkup = (t) => String(t ?? '').replace(/\[([^\]|]*)\|([^\]]*)\]/g, '$2').replace(/\[([^\]]*)\]/g, '$1').trim();

function rarityOf(it) {
  const r = String(it.rarity ?? '').toLowerCase();
  if (['magic', 'rare', 'unique', 'gem', 'currency'].includes(r)) return r;
  return { 1: 'magic', 2: 'rare', 3: 'unique', 4: 'gem', 5: 'currency' }[it.frameType] ?? 'normal';
}
function propLine(p, kind) {
  const vals = (p.values ?? []).map((v) => cleanMarkup(String(v[0])));
  // the site's colour code (a small number); anything else is dropped, it ends up in a class name
  const tone = Number(p.values?.find((v) => v[1] !== 0)?.[1]);
  const toneOk = Number.isInteger(tone) && tone > 0 && tone < 100 ? tone : undefined;
  const name = cleanMarkup(p.name);
  if (p.displayMode === 3) return { kind, text: name.replace(/\{(\d+)\}/g, (_m, i) => vals[Number(i)] ?? ''), tone: toneOk };
  if (!vals.length) return name ? { kind, text: name } : null;
  if (p.displayMode === 1) return { kind, text: vals.join(', '), label: ' ' + name, tone: toneOk };
  return { kind, label: name + ': ', text: vals.join(', '), tone: toneOk };
}

/** Preview of a listing's item (from /api/trade2/fetch); null when there is nothing to show. */
export function toTip(it) {
  if (!it) return null;
  const rarity = rarityOf(it);
  const title = [it.name, it.typeLine || it.baseType].filter((x) => !!x && !!String(x).trim()).map(cleanMarkup);
  if (!title.length) return null;
  const sections = [];
  const push = (lines) => { const l = lines.filter((x) => !!x && !!x.text); if (l.length) sections.push(l); };
  const props = (it.properties ?? []).map((p) => propLine(p, 'prop'));
  if (it.stackSize) props.push({ kind: 'prop', label: 'Stack Size: ', text: `${it.stackSize}${it.maxStackSize ? '/' + it.maxStackSize : ''}` });
  push(props);
  if ((it.requirements ?? []).length) push([{ kind: 'req', label: 'Requires: ', text: it.requirements.map((p) => `${cleanMarkup(p.name)} ${(p.values ?? []).map((v) => cleanMarkup(String(v[0]))).join(', ')}`.trim()).join(', ') }]);
  if (it.ilvl) push([{ kind: 'prop', label: 'Item Level: ', text: String(it.ilvl) }]);
  if (it.sockets?.length) {
    const socketed = (it.socketedItems ?? []).map((s) => cleanMarkup(s.typeLine || s.baseType || '')).filter(Boolean);
    push([{ kind: 'socket', label: 'Sockets: ', text: `${it.sockets.length}${socketed.length ? ' (' + socketed.join(', ') + ')' : ''}` }]);
  }
  const mods = (list, kind) => (list ?? []).map((m) => {
    if (typeof m === 'string') return { kind, text: cleanMarkup(m) };
    const tier = (m.mods ?? []).map((x) => x.tier).filter(Boolean).join(' + ');
    return { kind, text: cleanMarkup(String(m.description ?? m.text ?? '')), ...(tier ? { tier } : {}) };
  });
  push(mods(it.enchantMods, 'enchant'));
  push(mods(it.runeMods, 'rune'));
  push(mods(it.implicitMods, 'implicit'));
  push([...mods(it.fracturedMods, 'fractured'), ...mods(it.desecratedMods, 'desecrated'), ...mods(it.mutatedMods, 'desecrated'), ...mods(it.explicitMods, 'explicit'), ...mods(it.craftedMods, 'crafted')]);
  push([it.descrText ? { kind: 'desc', text: cleanMarkup(it.descrText) } : null, it.secDescrText ? { kind: 'desc', text: cleanMarkup(it.secDescrText) } : null]);
  push((it.flavourText ?? []).map((f) => ({ kind: 'flavour', text: cleanMarkup(f) })));
  const states = [];
  if (it.corrupted) states.push({ kind: 'state', text: 'Corrupted', tone: 9 });
  if (it.sanctified) states.push({ kind: 'state', text: 'Sanctified', tone: 9 });
  if (it.mirrored) states.push({ kind: 'state', text: 'Mirrored', tone: 1 });
  if (it.identified === false) states.push({ kind: 'state', text: 'Unidentified', tone: 9 });
  push(states);
  const icon = typeof it.icon === 'string' && it.icon.startsWith('https://web.poecdn.com/') ? it.icon : '';
  return { icon, title, rarity, sections };
}
