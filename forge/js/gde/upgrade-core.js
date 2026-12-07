// "Buscar upgrade": the trade search for items that improve the build open in the Planner (PoB2's own method).
// Ported from Guia do Exilado 0.7.0 (MIT: main/src/pob/pob-trader.cjs normalizeAnonymousQuery, main/src/trade/trade.cjs
// searchUpgradesPaginated, renderer/src/web/tools/pob-upgrade.component.ts sorting). Pure functions:
// tools/gde_upgrade_check.mjs. The engine builds the query (app/engine/trader.lua generate_query), forge/js/gde/upgrade.js
// runs the requests through native/trade.rs and the engine tries every listing on the build (evaluate_results).

export const MAX_PAGES = 5;
export const DEFAULT_PAGES = 2;
/** Searches without login: the 12 mods that help the build the most, as a "count" group. */
const ANON_MAX_WEIGHT_FILTERS = 12;
const MIN_ABS_WEIGHT = 1e-4;
const MIN_MEAN_STAT_DIFF = 0.01;
/** Weighted search (signed in): at most this many searches to tune the minimum weight. */
const WEIGHT_STEPS = 4;
const TOO_MANY = 10000;
/** The longest wait for the site's limit before one request (GdE: 15 s); longer waits are reported. */
export const MAX_LIMIT_WAIT = 15;

/** PoB2's default: damage counts twice as much as the effective hit pool. */
export const DEFAULT_WEIGHTS = [
  { stat: 'FullDPS', label: 'Full DPS', weightMult: 1 },
  { stat: 'TotalEHP', label: 'Effective Hit Pool', weightMult: 0.5 },
];

function pickCountSort(filters) {
  const top = filters.find((f) => String(f?.id || '').startsWith('explicit.'))?.id ?? filters[0]?.id ?? '';
  return top ? { [`stat.${top}`]: 'desc' } : { price: 'asc' };
}

/**
 * Without login the site refuses weighted groups: the query becomes a "count" of the 12 mods with the biggest mean gain
 * (at least 3 of them, 2 for jewels). Weapons keep the engine's own anonymous query. Mutates and returns `result`.
 */
export function normalizeAnonymousQuery(result, maxFilters = ANON_MAX_WEIGHT_FILTERS) {
  if (!result || typeof result !== 'object' || result.is_weapon) return result;
  const anonQuery = result.anonymous_post_body?.query;
  if (!anonQuery || typeof anonQuery !== 'object') return result;
  let andFilters = [];
  let notFilters = [];
  let fallback = [];
  for (const grp of Array.isArray(anonQuery.stats) ? anonQuery.stats : []) {
    const list = Array.isArray(grp?.filters) ? grp.filters : [];
    if (grp?.type === 'and' && list.length) andFilters = list;
    else if (grp?.type === 'not' && list.length) notFilters = list;
    else if ((grp?.type === 'weight' || grp?.type === 'count') && !fallback.length) fallback = list;
  }
  const weights = Array.isArray(result.mod_weights) ? result.mod_weights : [];
  let ranked = [];
  for (const e of weights) {
    const id = String(e?.id || '').trim();
    const w = Math.abs(Number(e?.weight) || 0);
    const diff = Number(e?.mean_stat_diff) || 0;
    if (id && w > MIN_ABS_WEIGHT && diff > MIN_MEAN_STAT_DIFF) ranked.push([Math.abs(diff), w, id]);
  }
  if (ranked.length) ranked.sort((a, b) => (b[0] !== a[0] ? b[0] - a[0] : b[1] - a[1]));
  else {
    for (const e of fallback) {
      const id = String(e?.id || '').trim();
      const raw = e?.value?.weight;
      const w = typeof raw === 'number' ? Math.abs(raw) : 1;
      if (id && w > MIN_ABS_WEIGHT) ranked.push([w, w, id]);
    }
    ranked.sort((a, b) => b[0] - a[0]);
  }
  const limit = Math.max(1, Math.min(maxFilters, maxFilters - andFilters.length - notFilters.length));
  const ids = [...new Set(ranked.map((r) => r[2]))].slice(0, limit);
  if (!ids.length) return result;
  const count = ids.map((id) => ({ id }));
  const jewel = String(result.category_query || '').startsWith('jewel');
  const stats = [{ type: 'count', value: { min: Math.max(1, Math.min(jewel ? 2 : 3, count.length)) }, filters: count }];
  if (andFilters.length) stats.push({ type: 'and', filters: andFilters });
  if (notFilters.length) stats.push({ type: 'not', filters: notFilters });
  anonQuery.stats = stats;
  result.anonymous_post_body.sort = pickCountSort(count);
  result.anon_filter_count = count.length;
  const picked = new Set(ids);
  for (const e of weights) if (e && typeof e === 'object') e.included_in_anon = picked.has(String(e.id || '').trim());
  return result;
}

/** Copy of a query body with a new minimum on its first stat group. */
export function withMin(body, min) {
  const next = structuredClone(body);
  next.query.stats[0].value = { ...next.query.stats[0].value, min };
  return next;
}

/** Weight the site gave a fetched listing (weighted searches sort by it). */
export function entryWeight(entry) {
  const pm = entry?.item?.pseudoMods?.[0];
  const line = typeof pm === 'string' ? pm : pm?.description || '';
  const m = /Sum:\s*([+-]?\d+(?:\.\d+)?)/.exec(String(line));
  return m ? Number(m[1]) : 0;
}

/** Text of a native trade error ({"tradeError": "..."} or plain). */
export function errText(e) {
  try { return String(JSON.parse(String(e?.message ?? e))?.tradeError ?? e?.message ?? e); } catch { return String(e?.message ?? e); }
}

/** The first stat group cut to its `n` first mods (a count asks for at most that many); null when already small. */
export function reduceStatFilters(body, n) {
  const g = body?.query?.stats?.[0];
  if (!g || !Array.isArray(g.filters) || g.filters.length <= n) return null;
  const next = structuredClone(body);
  const first = next.query.stats[0];
  first.filters = first.filters.slice(0, n);
  if (first.type === 'count' && Number(first.value?.min) > n) first.value = { ...first.value, min: n };
  return next;
}

/** A trade error that only asks to wait: seconds to wait, or 0. */
export function limitWait(e) {
  let j = null;
  try { j = JSON.parse(String(e?.message ?? e)); } catch { /* plain text */ }
  const m = /^(wait|limit):(\d+)$/.exec(String(j?.tradeError ?? ''));
  return m ? Number(m[2]) : 0;
}

/**
 * PoB2's upgrade search: the weighted query when signed in (`authed`), else the anonymous "count" query; the minimum is
 * tuned until the result fits the pages asked for, then up to `pages` x 10 listings are fetched.
 * `req(cmd, args)` calls native trade (price_search / price_fetch) and waits for the site's limit when it asks;
 * `progress({ stage, page, pages })` reports. Returns { res, body, items }.
 */
export async function searchUpgrades({ gen, league, pages, authed, req, progress = () => {}, adjust = true }) {
  const maxFetch = Math.max(1, Math.min(MAX_PAGES, Number(pages) || DEFAULT_PAGES)) * 10;
  let body = structuredClone(authed && gen.post_body ? gen.post_body : gen.anonymous_post_body || gen.post_body);
  if (!body?.query) throw new Error('empty query');
  let res;
  // one search; the site's complaints about the sort or the size of the query are fixed and tried again (GdE _upgradeSearch)
  const search = async (b) => {
    let cur = b;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const r = await req('price_search', { league, query: cur });
        body = cur;
        return r;
      } catch (e) {
        const msg = errText(e);
        if (!authed && gen.is_weapon && cur?.sort?.['total.dps']) { cur = { ...structuredClone(cur), sort: { dps: 'desc' } }; continue; }
        if (/unknown sort/i.test(msg) && Object.keys(cur?.sort ?? {}).some((k) => k.startsWith('stat.'))) { cur = { ...structuredClone(cur), sort: { price: 'asc' } }; continue; }
        const smaller = /too complex|complexity|exceeds|too many/i.test(msg) ? reduceStatFilters(cur, 6) : null;
        if (smaller) { cur = smaller; continue; }
        throw e;
      }
    }
    throw new Error('query too complex');
  };
  progress({ stage: 'searching' });
  res = await search(body);
  const type0 = body.query.stats?.[0]?.type;
  let broad = null;
  if (!adjust) { /* a pasted trade link is searched as it is (GdE evaluate-url) */ } else if (type0 === 'count') {
    // too few listings: one mod less, up to three times
    const target = Math.min(20, maxFetch);
    for (let step = 0; step < 3; step++) {
      const cur = Number(body.query.stats[0].value?.min) || 1;
      if ((Number(res.total) || 0) >= target || cur <= 1) break;
      body = withMin(body, cur - 1);
      res = await search(body);
    }
  } else if (type0 === 'weight') {
    // halve the minimum while too few, or raise it halfway to the best listing while 10000+ (SearchWithQueryWeightAdjusted)
    for (let step = 1; step < WEIGHT_STEPS; step++) {
      const total = Number(res.total) || 0;
      const cur = Number(body.query.stats[0].value?.min) || 0;
      if (total > maxFetch && total < TOO_MANY) break;
      if (total < maxFetch) {
        if (cur <= 0.5) break;
        body = withMin(body, cur / 2);
        res = await search(body);
        if ((res.total || 0) >= maxFetch) break;
        continue;
      }
      if (!res.result?.length) break;
      const top = await req('price_fetch', { ids: res.result.slice(0, 10), queryId: res.id });
      broad = { id: res.id, ids: res.result, items: top };
      const highest = entryWeight(top[0]);
      if (!(highest > cur)) break;
      body = withMin(body, (highest + cur) / 2);
      res = await search(body);
    }
  }
  const items = [];
  const batches = (ids, id) => {
    const out = [];
    for (let i = 0; i < ids.length && i < maxFetch; i += 10) out.push({ ids: ids.slice(i, Math.min(i + 10, maxFetch)), id });
    return out;
  };
  const plan = batches(res.result ?? [], res.id);
  for (let i = 0; i < plan.length; i++) {
    progress({ stage: 'fetching', page: i + 1, pages: plan.length });
    items.push(...(await req('price_fetch', { ids: plan[i].ids, queryId: plan[i].id })));
  }
  // the last minimum overshot: fill up with the broader search seen before
  if (broad && items.length < maxFetch) {
    const seen = new Set(items.map((x) => x?.id));
    for (const it of broad.items) if (items.length < maxFetch && it?.id && !seen.has(it.id)) { seen.add(it.id); items.push(it); }
    const rest = broad.ids.filter((id) => !seen.has(id)).slice(0, maxFetch - items.length);
    for (const b of batches(rest, broad.id)) items.push(...(await req('price_fetch', { ids: b.ids, queryId: b.id })));
  }
  return { res, body, items };
}

/** A trade search link of the PoE2 site (www or br), the only kind the "paste a link" box accepts (GdE 0.8.0). */
export const isTradeSearchUrl = (url) => /^https:\/\/(www\.|br\.)?pathofexile\.com\/trade2\/search\//i.test(String(url ?? '').trim());

/** Required / blocked mods: at most 5 of each, like PoB2; a mod is never in both lists (GdE 0.8.0). */
export const MAX_CONSTRAINTS = 5;
export function addConstraint(lists, kind, mod, min) {
  const other = kind === 'required' ? 'blocked' : 'required';
  const cur = lists[kind] ?? [];
  if (!mod?.id || cur.length >= MAX_CONSTRAINTS || cur.some((m) => m.id === mod.id)) return lists;
  const n = Number(min);
  const entry = { id: mod.id, text: mod.text || mod.id, min: min === '' || min === null || min === undefined || !Number.isFinite(n) ? null : n };
  return { ...lists, [kind]: [...cur, entry], [other]: (lists[other] ?? []).filter((m) => m.id !== mod.id) };
}

/** Stat weights kept between 0 and 5, at least one; unknown entries dropped (GdE setWeight / removeWeight). */
export function cleanWeights(list) {
  const out = (Array.isArray(list) ? list : []).filter((w) => w && typeof w.stat === 'string' && w.stat)
    .map((w) => ({ stat: w.stat, label: String(w.label || w.stat), weightMult: Math.max(0, Math.min(5, Number(w.weightMult) || 0)) }));
  const seen = new Set();
  const uniq = out.filter((w) => !seen.has(w.stat) && seen.add(w.stat));
  return uniq.length ? uniq : DEFAULT_WEIGHTS.map((w) => ({ ...w }));
}

/** Listings sorted for the chosen view (PoB2's sort modes). */
export function sortItems(list, mode) {
  const out = [...(list ?? [])];
  switch (mode) {
    case 'weight': return out;
    case 'dps': return out.sort((a, b) => b.dps_pct - a.dps_pct || b.stat_value - a.stat_value);
    case 'ehp': return out.sort((a, b) => b.ehp_pct - a.ehp_pct || b.stat_value - a.stat_value);
    case 'price': return out.sort((a, b) => (a.price_div ?? Infinity) - (b.price_div ?? Infinity) || b.stat_value - a.stat_value);
    case 'statValuePrice': {
      // PoB2's "value for money": a small penalty per order of magnitude of the price (in Divine Orbs)
      const score = (x) => (x.price_div && x.price_div > 0 ? x.stat_value - 0.1 * Math.log10(Math.max(x.price_div, 1e-4)) : x.stat_value - 10);
      return out.sort((a, b) => score(b) - score(a));
    }
    default: return out.sort((a, b) => b.stat_value - a.stat_value);
  }
}
export const SORT_MODES = ['statValue', 'statValuePrice', 'price', 'dps', 'ehp', 'weight'];

/** Verdict tone of a listing from its weighted score. */
export const scoreTone = (s) => (s > 0.05 ? 'good' : s < -0.05 ? 'bad' : 'mid');

/** Currency rates in Divine Orbs from the poe.ninja answer of native price_ninja (Currency). */
export function divineRates(ninja) {
  const rates = { divine: 1 };
  for (const [id, e] of Object.entries(ninja?.lines ?? {})) if (typeof e?.value === 'number' && e.value > 0) rates[id] = e.value;
  return rates;
}
