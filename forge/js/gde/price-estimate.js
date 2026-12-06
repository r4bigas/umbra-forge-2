// Rare item value from similar listings, after StashSage's nearest-neighbour model (idea only; no code or data taken).
// When no listing matches the rare exactly, one player click runs a short ladder of looser searches on the trade site:
// the same item category with at least k of the item's own mods, each at least its value minus a margin. Each step
// widens the margin and lowers k, and the ladder stops as soon as there are enough priced listings. The estimate takes
// the closest steps first (nearestRows) and counts them more. Before any number is shown, the prices are cleaned (cleanPrices): one listing per seller, listings far older
// than the rest dropped, and prices far from the others (troll or price fixing listings) dropped.
// Budget: at most 3 searches and 5 pages of 10 per click, inside Buscar upgrade's (4 + 5), each request waiting for the
// site's limits (native/trade.rs). Pure functions: tools/gde_price_check.mjs.
import { buildSearchQuery, statIds } from './price-build.js';

export const EST_MAX_SEARCHES = 3;
export const EST_MAX_PAGES = 5;
/** Priced listings that end the ladder early: a looser step only runs when the closer ones found fewer. */
export const EST_ENOUGH = 6;
/** Listings the estimate wants before it reaches into a looser step's results. */
const NEAREST = 5;
/** A listing older than this, when there are enough newer ones, is left out (it did not sell at that price). */
export const STALE_DAYS = 14;
const DAY = 86400000;
/** Steps: margin below each value, mods that may be missing, weight of what the step finds. */
const STEPS = [
  { margin: 0.15, missing: 0, weight: 3 },
  { margin: 0.25, missing: 1, weight: 2 },
  { margin: 0.35, missing: 2, weight: 1 },
];
const MIN_MODS = 2;
// summed lines (life, resistances) are hidden behind their visible pseudo total, which is what buyers search for
const SIM_TAGS = new Set(['pseudo', 'explicit', 'fractured', 'desecrated', 'crafted', 'implicit']);

/** The item's value mods a similar item should share: the visible pseudo totals and stat lines with a number. */
export function similarMods(plan) {
  if (!plan || plan.mode !== 'search' || plan.rarity !== 'Rare' || plan.unique || !plan.category) return [];
  const mods = plan.stats.filter((s) => s.kind === 'stat' && s.tradeId && !s.hidden && SIM_TAGS.has(s.tag) && typeof s.value === 'number' && s.value !== 0);
  // a pseudo total made of one visible line ("+18 total to Intelligence" and "+18 to Intelligence") counts once
  const pseudo = mods.filter((s) => s.tag === 'pseudo');
  return mods.filter((s) => s.tag === 'pseudo' || !pseudo.some((p) => p.value === s.value && words(p) === words(s)));
}
/** The words that name a stat, without numbers, signs, "total", "to" or the origin tag. */
const words = (s) => String(s.text).toLowerCase().replace(/\((implicit|crafted|fractured|desecrated|enchant)\)/g, '')
  .replace(/[+\-#%\d.]/g, ' ').split(/\s+/).filter((w) => w && w !== 'total' && w !== 'to').join(' ');

/** Whether a rare can be valued from similar listings. */
export const canEstimate = (plan) => similarMods(plan).length >= MIN_MODS;

/**
 * Mods a similar item must keep in every step: the ones the player checked, "+# to Level of all ... Skills" and spirit
 * (the mods that move a rare's price most, per StashSage's published feature ranking) and tier 1 lines when the copy
 * shows tiers. The others may be missing in the looser steps.
 */
export function keyMod(s) {
  return !!s.enabled || /to level of all .*skills|to spirit\b/i.test(String(s.text)) || (s.tag !== 'pseudo' && s.tier === 1);
}

/** Minimum of a value `margin` looser (a negative value goes further down, as in withRange). */
function loose(v, margin) {
  return { min: Math.floor(v >= 0 ? v * (1 - margin) : v * (1 + margin)) };
}

/** The ladder's search bodies, closest first: each step widens the margin and lets more optional mods be missing. */
export function ladder(plan, listing) {
  const mods = similarMods(plan);
  if (mods.length < MIN_MODS) return [];
  const must = mods.filter(keyMod), may = mods.filter((m) => !keyMod(m));
  return STEPS.slice(0, EST_MAX_SEARCHES).map((st) => {
    // at least MIN_MODS mods in all, and never fewer optional ones than that floor needs
    const k = Math.max(Math.min(may.length, MIN_MODS - must.length), may.length - st.missing, 0);
    return build(plan, listing, must, may, k, st);
  });
}

function build(plan, listing, must, may, k, st) {
  // the category and the player's trade options (currency, listed); no mod, base, ilvl or quality filter of the plan
  const bare = {
    ...plan,
    stats: [],
    filters: { ...plan.filters, byBase: false, ilvl: { ...plan.filters.ilvl, enabled: false }, quality: { ...plan.filters.quality, enabled: false },
      sockets: { ...plan.filters.sockets, enabled: false }, rarity: { enabled: true, value: 'nonunique' } },
  };
  const body = buildSearchQuery(bare, listing, undefined, true);
  const group = (list) => list.flatMap((m) => statIds(m).map((id) => ({ id, value: loose(m.value, st.margin), disabled: false })));
  // a key mod: any of its ids (local, fractured...) in its own "count 1" group; the optional ones: at least k of them
  body.query.stats = [...must.map((m) => ({ type: 'count', value: { min: 1 }, filters: group([m]) })),
    ...(may.length && k ? [{ type: 'count', value: { min: k }, filters: group(may) }] : [])];
  return { query: body, k: must.length + k, of: must.length + may.length, must: must.length, margin: st.margin, weight: st.weight };
}

/** The closest listings: whole steps, closest first, until there are NEAREST of them (rows carry their step's weight). */
export function nearestRows(rows) {
  const priced = rows.filter((r) => typeof r.div === 'number' && r.div > 0);
  const weights = [...new Set(priced.map((r) => r.weight ?? 1))].sort((a, b) => b - a);
  const out = [];
  for (const w of weights) {
    out.push(...priced.filter((r) => (r.weight ?? 1) === w));
    if (out.length >= NEAREST) break;
  }
  return out;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Troll and stale guard. rows: [{ id, div, account, at (ms), weight? }]. Keeps one listing per seller (the cheapest),
 * leaves out listings older than STALE_DAYS when at least 5 newer ones remain, and drops prices whose log is more than 3
 * scaled median absolute deviations from the median (at least x4 / ÷4 away).
 * Returns { rows, dropped: { seller, stale, outlier } }.
 */
export function cleanPrices(rows, now = Date.now()) {
  const dropped = { seller: 0, stale: 0, outlier: 0 };
  let list = rows.filter((r) => typeof r.div === 'number' && r.div > 0);
  const bySeller = new Map();
  for (const r of list) {
    const key = r.account || r.id;
    const had = bySeller.get(key);
    if (!had) bySeller.set(key, r);
    else { dropped.seller++; if (r.div < had.div || (r.div === had.div && (r.weight ?? 1) > (had.weight ?? 1))) bySeller.set(key, r); }
  }
  list = [...bySeller.values()];
  const fresh = list.filter((r) => !r.at || now - r.at <= STALE_DAYS * DAY);
  if (fresh.length >= 5 && fresh.length < list.length) { dropped.stale = list.length - fresh.length; list = fresh; }
  if (list.length >= 4) {
    const logs = list.map((r) => Math.log(r.div));
    const med = median(logs);
    const mad = median(logs.map((x) => Math.abs(x - med))) * 1.4826;
    const lim = Math.max(3 * mad, Math.log(4));
    const kept = list.filter((r) => Math.abs(Math.log(r.div) - med) <= lim);
    dropped.outlier = list.length - kept.length;
    list = kept;
  }
  return { rows: list, dropped };
}

/** Weighted quantile (q in 0..1) of rows' div. */
function wq(rows, q) {
  const s = [...rows].sort((a, b) => a.div - b.div);
  const total = s.reduce((t, r) => t + (r.weight ?? 1), 0);
  let acc = 0;
  for (const r of s) { acc += r.weight ?? 1; if (acc >= q * total) return r.div; }
  return s[s.length - 1].div;
}

/**
 * Value from cleaned rows: { low (25%), mid (weighted median), high (75%), n, level } or null under 3 rows.
 * `close`: rows from the closest step (all of the item's mods); the confidence needs some of them.
 */
export function summarize(rows, close = rows.length) {
  if (rows.length < 3) return null;
  const level = rows.length >= 10 && close >= 3 ? 'high' : rows.length >= 5 ? 'mid' : 'low';
  return { low: wq(rows, 0.25), mid: wq(rows, 0.5), high: wq(rows, 0.75), n: rows.length, level };
}
