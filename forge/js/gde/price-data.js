// Trade site data for the price check (English lists from native price_data, kept on disk for 12 h by trade.rs).
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/price/price-data.service.ts).
// createPriceData(lists) -> { statId, optionStat, hasType, uniquesOf, currency, augments(), anoints() }

/** Normalizes a modifier text: numbers become "#", without a leading "+". Same for the item and for the site. */
export function normalizeStat(text) {
  const values = [];
  const t = text
    .replace(/[+-]?\d+(?:\.\d+)?/g, (m) => {
      values.push(parseFloat(m));
      return '#';
    })
    .replace(/\+#/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return { key: t, values };
}
const normalizeTrade = (text) => text.replace(/\+#/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

let augmentList = null;
let anointData = null;

/** Indexes the site lists ({ stats, items, static }). */
export function createPriceData(raw) {
  const statByKey = new Map();
  const staticByText = new Map();
  const staticById = new Map();
  const optionStats = [];
  const uniqueByBase = new Map();
  const baseTypes = new Set();
  // global id -> id of the same modifier marked "(Local)" on the site (weapon and armour versions), same type (GdE 0.7.0)
  const localById = new Map();
  const locals = [];
  for (const g of raw.stats ?? []) {
    for (const e of g.entries ?? []) {
      const key = normalizeTrade(e.text);
      let m = statByKey.get(key);
      if (!m) statByKey.set(key, (m = new Map()));
      if (!m.has(g.id)) m.set(g.id, { id: e.id, text: e.text });
      // "#% increased Attack Speed (Local)": the version found on weapons (and armour for defences)
      const local = / \(local\)$/i.exec(e.text);
      if (local) locals.push({ type: g.id, base: normalizeTrade(e.text.slice(0, local.index)), id: e.id });
      if (e.option?.options?.length && e.text.includes('#')) {
        const [pre, post] = e.text.split('#');
        optionStats.push({ id: e.id, type: g.id, pre: pre.toLowerCase(), post: (post ?? '').toLowerCase(), options: new Map(e.option.options.map((o) => [String(o.text).toLowerCase().trim(), o.id])) });
      }
    }
  }
  for (const l of locals) {
    const global = statByKey.get(l.base)?.get(l.type);
    if (global) localById.set(global.id, l.id);
  }
  for (const g of raw.items ?? []) {
    for (const e of g.entries ?? []) {
      if (e.type) baseTypes.add(e.type.toLowerCase());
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
    /** Site id for a normalized text, preferring the types in the given order. */
    statId(key, types) {
      // the site has "Has # Charm Slot" in singular; the item "Has 2 Charm Slots": tries each word in singular too
      const words = key.split(' ');
      const tries = [key];
      words.forEach((w, i) => {
        if (w.length > 3 && w.endsWith('s') && !w.includes('#')) tries.push([...words.slice(0, i), w.slice(0, -1), ...words.slice(i + 1)].join(' '));
      });
      for (const k of tries) {
        const m = statByKey.get(k);
        if (!m) continue;
        for (const t of types) {
          const hit = m.get(t);
          if (hit) return { ...hit, type: t };
        }
      }
      return null;
    },
    /** Id of the "(Local)" version of a modifier (the item text never says "Local"), or undefined. */
    localOf: (id) => localById.get(id),
    /** Modifier with an option (anoint "Allocates X"): the site id and the chosen option. */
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
    /** The trade site knows this base (any item it sells, even without a category of its own). */
    hasType: (base) => baseTypes.has(base.toLowerCase()),
    /** Possible uniques for a base (resolver of unidentified items). */
    uniquesOf: (base) => uniqueByBase.get(base.toLowerCase()) ?? [],
    currency: (textOrId) => staticByText.get(String(textOrId).toLowerCase()) ?? staticById.get(textOrId),
    /** Runes, soul cores and idols (loaded when the rune editor or the extraction value needs them). */
    augments() {
      augmentList ??= fetch('../assets/gde/augments.json').then((r) => r.json()).catch(() => []);
      return augmentList;
    },
    /** Anoints ("Allocates X" -> 3 oils in order); loaded once, when an anointed item shows up. */
    anoints() {
      anointData ??= fetch('../assets/gde/anoints.json').then((r) => r.json()).catch(() => ({ oils: [], map: {} }));
      return anointData;
    },
  };
}
