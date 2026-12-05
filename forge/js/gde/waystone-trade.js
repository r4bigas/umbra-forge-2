// "Buscar no Trade" for waystones, ported from Guia do Exilado 0.7.0 (MIT: renderer/src/web/map-check/waystone-trade.ts
// and waystone-trade.service.ts). Builds the trade site's query and the URL that opens the ready search in the browser
// (https://www.pathofexile.com/trade2/search/poe2/{league}?q={json}). No request is made here: the site reads the
// query from the URL, which holds only the search criteria (nothing about the player). Pure module: tools/gde_maps_check.mjs.
import { MAP_PROP_MODS, interestOf, rankOf, rankOfSkulls } from './map-core.js';

export const TRADE_SEARCH_BASE = 'https://www.pathofexile.com/trade2/search/poe2/';
/** "Players in area are #% delirious" filter (waystone enchantment). */
export const DELIRIOUS_STAT = 'enchant.stat_1715784068';
export const TIER_MIN = 1;
export const TIER_MAX = 16;
export const RARITIES = ['any', 'normal', 'magic', 'rare'];
export const FLAGS = ['corrupted', 'delirious', 'sanctified'];

export const DEFAULT_TRADE_FILTERS = { tierMin: 1, tierMax: 16, rarity: 'any', corrupted: 'any', delirious: 'any', sanctified: 'any', priceCurrency: 'chaos', priceMin: 0, priceMax: 0 };
/** Used until the site data loads (or offline). */
export const FALLBACK_CURRENCIES = [{ id: 'chaos', text: 'Chaos Orb' }, { id: 'exalted', text: 'Exalted Orb' }, { id: 'divine', text: 'Divine Orb' }];

/** Starred waystone property -> trade minimum filter. Item Quantity has no filter on the site. */
const PROP_FILTER = { 'p-rarity': 'itemRarity', 'p-pack': 'packSize', 'p-waystones': 'dropChance', 'p-monsterRarity': 'monsterRarity', 'p-effectiveness': 'effectiveness' };

const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const unique = (ids) => [...new Set((ids ?? []).filter(Boolean))];

/** Trade site query with only the filters the player filled in. */
export function buildWaystoneTradeQuery(o = {}) {
  const filters = {};
  const typeFilters = { category: { option: 'map.waystone' } };
  if (o.rarity && o.rarity !== 'any') typeFilters.rarity = { option: o.rarity };
  filters.type_filters = { disabled: false, filters: typeFilters };

  const mapFilters = {};
  const tier = {};
  if (positive(o.tierMin) && o.tierMin > TIER_MIN) tier.min = Math.min(TIER_MAX, Math.floor(o.tierMin));
  if (positive(o.tierMax) && o.tierMax < TIER_MAX) tier.max = Math.max(TIER_MIN, Math.floor(o.tierMax));
  if (tier.min !== undefined || tier.max !== undefined) mapFilters.map_tier = tier;
  if (positive(o.itemRarity)) mapFilters.map_iir = { min: o.itemRarity };
  if (positive(o.packSize)) mapFilters.map_packsize = { min: o.packSize };
  if (positive(o.dropChance)) mapFilters.map_bonus = { min: o.dropChance };
  if (positive(o.monsterRarity)) mapFilters.map_rare_monsters = { min: o.monsterRarity };
  // the site shows map_magic_monsters as "Monster Effectiveness"
  if (positive(o.effectiveness)) mapFilters.map_magic_monsters = { min: o.effectiveness };
  if (Object.keys(mapFilters).length) filters.map_filters = { disabled: false, filters: mapFilters };

  const misc = {};
  for (const key of ['corrupted', 'sanctified']) {
    const v = o[key];
    if (v === 'yes' || v === 'no') misc[key] = { option: v === 'yes' ? 'true' : 'false' };
  }
  if (Object.keys(misc).length) filters.misc_filters = { disabled: false, filters: misc };

  if (o.price && (positive(o.price.min) || positive(o.price.max))) {
    const price = { option: o.price.currency };
    if (positive(o.price.min)) price.min = o.price.min;
    if (positive(o.price.max)) price.max = o.price.max;
    filters.trade_filters = { filters: { price } };
  }

  const stats = [];
  const want = unique(o.want);
  if (want.length) {
    const f = want.map((id) => ({ id }));
    stats.push(o.wantMode === 'all' ? { type: 'and', filters: f } : { type: 'count', value: { min: 1 }, filters: f });
  }
  const avoid = unique([...(o.avoid ?? []), ...(o.delirious === 'no' ? [DELIRIOUS_STAT] : [])]);
  if (avoid.length) stats.push({ type: 'not', filters: avoid.map((id) => ({ id })) });
  if (o.delirious === 'yes') stats.push({ type: 'and', filters: [{ id: DELIRIOUS_STAT }] });

  const query = { status: { option: o.status ?? 'securable' }, filters };
  if (stats.length) query.stats = stats;
  return { query, sort: { price: 'asc' } };
}

/** URL of the ready search on the trade site (league and query URL-encoded; compact JSON). */
export function buildWaystoneTradeUrl(league, o = {}) {
  const q = JSON.stringify(buildWaystoneTradeQuery(o));
  return TRADE_SEARCH_BASE + encodeURIComponent(String(league ?? '').trim() || 'Standard') + '?q=' + encodeURIComponent(q);
}

// ---------------------------------------------------------------- Guide modifiers -> trade ids

/** Modifier text for comparison: numbers (and "#") become "#", without "+" or "%", lowercase. */
export const statKey = (text) => text.toLowerCase().replace(/[+-]?(?:\d+(?:\.\d+)?|#)%?/g, '#').replace(/\s+/g, ' ').trim();
const OPPOSITE = { less: 'more', more: 'less', reduced: 'increased', increased: 'reduced' };
/** Swaps less<->more and reduced<->increased (the site keeps some stats in the opposite form, with a negative value). */
const flipWords = (key) => key.replace(/\b(less|more|reduced|increased)\b/g, (w) => OPPOSITE[w]);

/**
 * Links each waystone modifier of the Guide to its trade id ("explicit" group): { ids: Map(mod -> variants of ids),
 * missing }. First by the whole text; a line without numbers also accepts a single stat that contains it.
 * Properties (rarity, pack...) are left out.
 */
export function matchWaystoneStats(defs, groups) {
  const explicit = groups.find((g) => g.id === 'explicit')?.entries ?? [];
  const byKey = new Map();
  for (const e of explicit) { const k = statKey(e.text); if (!byKey.has(k)) byKey.set(k, e.id); }
  const find = (line) => {
    const k = statKey(line);
    // "#% less X" in the game can be "#% more X" (negative) on the site
    const hit = byKey.get(k) ?? byKey.get(flipWords(k));
    if (hit || k.includes('#')) return hit;
    const partial = [...byKey.entries()].filter(([key]) => key.includes(k));
    return partial.length === 1 ? partial[0][1] : undefined;
  };
  const ids = new Map();
  const missing = [];
  for (const d of defs) {
    if (d.prop || !d.patterns?.length) continue;
    const variants = d.patterns.map((lines) => lines.map(find)).filter((v) => v.length > 0 && v.every(Boolean));
    if (variants.length) ids.set(d.id, variants);
    else missing.push({ id: d.id, text: d.patterns.map((p) => p.join(' / ')).join(' | ') });
  }
  return { ids, missing };
}

/** Trade ids for the chosen modifiers. Wanted: one id per modifier (first line of the first variant). Unwanted: every line. */
export function tradeIdsFor(modIds, match, kind) {
  const ids = [];
  const missing = [];
  for (const id of modIds) {
    const v = match.ids.get(id);
    if (!v) { missing.push(id); continue; }
    if (kind === 'want') ids.push(v[0][0]); else ids.push(...v.flat());
  }
  return { ids: [...new Set(ids)], missing };
}

/**
 * Trade options from the criteria (skulls to avoid, stars to find: the same modifiers as the quick search) and the
 * trade filters. Property minimums are always required on the site (no "one or another"): in "any" mode only the
 * properties with the most stars become filters, the others are reported in `skipped`.
 */
export function tradeOptions(mi, defs, match, o, f, listing = 'securable') {
  const mods = defs.filter((m) => m.id !== '000' && !m.legacy);
  const avoidMin = rankOfSkulls(Math.max(1, o.avoidSkulls));
  const avoidIds = mods.filter((m) => !m.prop && rankOf(mi, m.id) >= avoidMin).map((m) => m.id);
  const wantIds = mods.filter((m) => interestOf(mi, m.id) >= Math.max(1, o.minStars)).map((m) => m.id);
  const mins = mi.mins ?? {};
  const opts = {
    tierMin: f.tierMin, tierMax: f.tierMax, rarity: f.rarity, corrupted: f.corrupted, delirious: f.delirious, sanctified: f.sanctified,
    price: { currency: f.priceCurrency, min: f.priceMin, max: f.priceMax }, wantMode: o.all ? 'all' : 'any', status: listing,
  };
  const known = match ?? { ids: new Map(), missing: [] };
  const skipped = [];
  if (o.find) {
    const plain = [];
    const props = [];
    for (const id of wantIds) {
      const prop = MAP_PROP_MODS.find((p) => p.id === id)?.key ?? defs.find((m) => m.id === id)?.prop;
      if (prop) props.push({ id, prop }); else plain.push(id);
    }
    const usable = props.filter((p) => PROP_FILTER[p.id]);
    const top = Math.max(0, ...usable.map((p) => interestOf(mi, p.id)));
    for (const { id, prop } of props) {
      const required = o.all || interestOf(mi, id) === top;
      if (required && PROP_FILTER[id]) opts[PROP_FILTER[id]] = Math.max(1, mins[prop] ?? 0);
      else skipped.push(id);
    }
    const r = tradeIdsFor(plain, known, 'want');
    opts.want = r.ids;
    // before the site data loads every modifier looks unmatched: only real misses are reported
    if (match) skipped.push(...r.missing);
  }
  if (o.avoid) {
    const r = tradeIdsFor(avoidIds, known, 'avoid');
    opts.avoid = r.ids;
    if (match) skipped.push(...r.missing);
  }
  return { opts, skipped };
}

/** Saved filters checked field by field (an old or hand-edited value falls back to the default). */
export function normalizeTradeFilters(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_TRADE_FILTERS;
  const num = (v, def, min, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
  const flag = (v) => (v === 'yes' || v === 'no' ? v : 'any');
  const tierMin = Math.round(num(r.tierMin, d.tierMin, TIER_MIN, TIER_MAX));
  return {
    tierMin,
    tierMax: Math.max(tierMin, Math.round(num(r.tierMax, d.tierMax, TIER_MIN, TIER_MAX))),
    rarity: RARITIES.includes(r.rarity) ? r.rarity : d.rarity,
    corrupted: flag(r.corrupted), delirious: flag(r.delirious), sanctified: flag(r.sanctified),
    priceCurrency: typeof r.priceCurrency === 'string' && r.priceCurrency ? r.priceCurrency : d.priceCurrency,
    priceMin: num(r.priceMin, 0, 0, Number.MAX_SAFE_INTEGER), priceMax: num(r.priceMax, 0, 0, Number.MAX_SAFE_INTEGER),
  };
}
export const nextFlag = (v) => (v === 'any' ? 'yes' : v === 'yes' ? 'no' : 'any');
