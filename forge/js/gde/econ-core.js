// Economia logic without DOM (ported from Guia do Exilado: pages/economy/economy.component.ts and
// electron/trade.cjs ninja(), MIT). Kept apart so tools/gde_economy_check.mjs can test it in node.
import { term, locale } from '../i18n.js';

/** poe.ninja categories with exchange prices. slug = part of the item address on poe.ninja. label: pt-BR name (the
 * shown name comes from i18n/terms.js 'kind.<id>', Portuguese only in mode 'pt'). */
export const KINDS = [
  { id: 'Currency', label: 'Moedas', slug: 'currency' },
  { id: 'Fragments', label: 'Fragmentos', slug: 'fragments' },
  { id: 'Runes', label: 'Runas', slug: 'runes' },
  { id: 'SoulCores', label: 'Núcleos de alma', slug: 'soul-cores' },
  { id: 'Essences', label: 'Essências', slug: 'essences' },
  { id: 'Idols', label: 'Ídolos', slug: 'idols' },
  { id: 'UncutGems', label: 'Gemas brutas', slug: 'uncut-gems' },
  { id: 'LineageSupportGems', label: 'Gemas de linhagem', slug: 'lineage-support-gems' },
  { id: 'Abyss', label: 'Abismo', slug: 'abyssal-bones' },
  { id: 'Ritual', label: 'Ritual', slug: 'ritual' },
  { id: 'Expedition', label: 'Expedição', slug: 'expedition' },
  { id: 'Delirium', label: 'Delírio', slug: 'delirium' },
  { id: 'Breach', label: 'Brecha', slug: 'breach' },
];
export const kindLabel = (id) => term('kind.' + id, id);

const NINJA = 'https://poe.ninja/poe2';
const CDN = 'https://web.poecdn.com';
export const leaguesUrl = () => `${NINJA}/api/data/index-state`;
export const overviewUrl = (league, kind) => `${NINJA}/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(kind)}`;
/** Item page on poe.ninja; `leagueUrl` is the league's `url` from index-state (e.g. "runesofaldurhc"). */
export const itemUrl = (leagueUrl, kind, detailsId) => `${NINJA}/economy/${leagueUrl}/${KINDS.find((k) => k.id === kind)?.slug ?? 'currency'}/${detailsId}`;

/**
 * League list from index-state economyLeagues and the one to show: the saved one if still listed, else the
 * current league (first indexed softcore that is not Standard), else the first softcore.
 */
export function pickLeague(economyLeagues, wanted) {
  const list = (economyLeagues || []).map((l) => ({ id: l.name, text: l.displayName || l.name, url: l.url || l.name.toLowerCase().replace(/[^a-z0-9]/g, '') }));
  if (wanted && list.some((l) => l.id === wanted)) return { list, league: wanted };
  const raw = economyLeagues || [];
  const cur = raw.find((l) => l.indexed && !l.hardcore && l.name !== 'Standard') || raw.find((l) => !l.hardcore);
  return { list, league: cur?.name || list[0]?.id || 'Standard' };
}

/** poe.ninja gives each day's cumulative change; turn it back into the Divine price of each day. */
export function series(now, total, spark) {
  if (!spark?.length || total === null || total === undefined || total <= -100) return [];
  const base = now / (1 + total / 100);
  return spark.map((p) => base * (1 + p / 100));
}

/** Rows of one category from an exchange overview response (values in the primary currency, Divine). */
export function parseOverview(kind, j) {
  const names = new Map((j.items || []).map((i) => [i.id, i]));
  const exRate = j.core?.rates?.exalted;
  const row = (id, it, value, change, spark) => ({
    kind, id, name: it?.name || id, icon: typeof it?.image === 'string' && it.image.startsWith('/') ? CDN + it.image : '', div: value,
    ex: exRate ? value * exRate : null, change, series: series(value, change, spark), detailsId: it?.detailsId || '',
  });
  const rows = (j.lines || []).map((l) => row(l.id, names.get(l.id), l.primaryValue, l.sparkline?.totalChange ?? null, Array.isArray(l.sparkline?.data) ? l.sparkline.data : []));
  // the primary currency (Divine) has no line of its own: it enters with value 1 for the converter and the cards
  const primary = j.core?.primary || 'divine';
  if (names.has(primary) && !rows.some((r) => r.id === primary)) rows.push(row(primary, names.get(primary), 1, null, []));
  return { rows, rates: j.core?.rates || {} };
}

/** Rows shown: a search looks in every loaded category; else the favourites or one category. */
export function visibleRows(data, view, favs, query, busy = false) {
  const q = query.trim().toLowerCase();
  let list;
  if (q) list = Object.values(data).flat().filter((r) => r.name.toLowerCase().includes(q));
  else if (view === 'fav') list = favRows(data, favs, busy);
  else list = data[view] ?? [];
  return list;
}

/**
 * Favourites: the priced rows, plus a "no price" row for a favourite poe.ninja does not list in this league or whose
 * category failed to load (GdE 0.7.0; before, it counted in the menu but never showed up). A category still loading waits.
 */
export function favRows(data, favs, busy = false) {
  const out = [];
  for (const f of favs) {
    const list = data[f.k];
    if (!list && busy) continue;
    const row = list?.find((r) => r.id === f.id);
    out.push(row ?? { kind: f.k, id: f.id, name: f.n || f.id, icon: '', div: 0, ex: null, change: null, series: [], noPrice: true });
  }
  return out;
}

export function sortRows(list, key, desc) {
  const dir = desc ? -1 : 1;
  const val = (r) => (key === 'div' ? r.div : key === 'ex' ? (r.ex ?? 0) : (r.change ?? -Infinity));
  return [...list].sort((a, b) => {
    if (key === 'name') return a.name.localeCompare(b.name) * dir; // GdE had * -dir: Z..A under the "ascending" arrow
    const x = val(a); const y = val(b);
    return x === y ? 0 : (x - y) * dir; // -Infinity - -Infinity is NaN
  });
}

/** Clicking a column: same column flips the order; a new one starts descending, except the name. */
export const nextSort = (cur, key) => (cur.key === key ? { key, desc: !cur.desc } : { key, desc: key !== 'name' });

/** `amount` of currency `from` in currency `to`, through their Divine values (null if unknown). */
export function convert(currency, from, to, amount) {
  const a = currency.find((r) => r.id === from);
  const b = currency.find((r) => r.id === to);
  if (!a || !b || !b.div) return null;
  return (amount * a.div) / b.div;
}

/** Quick quote cards: Divine and Chaos in Exalted, Mirror in Divine. */
export function quotes(currency, rates) {
  const find = (id) => currency.find((r) => r.id === id);
  const exRate = rates.exalted ?? 0;
  const out = [];
  const div = find('divine');
  if (div && exRate) out.push({ name: div.name, icon: div.icon, text: `${fmt(exRate)} ex` });
  const chaos = find('chaos');
  if (chaos && exRate) out.push({ name: chaos.name, icon: chaos.icon, text: `${fmt(chaos.div * exRate)} ex` });
  const mirror = currency.find((r) => /^mirror/i.test(r.id));
  if (mirror) out.push({ name: mirror.name, icon: mirror.icon, text: `${fmt(mirror.div)} div` });
  return out;
}

export function fmt(n) {
  // tiny prices keep two significant digits ("0.0039"), so they never show up as 0 (GdE 0.7.0)
  if (n > 0 && n < 0.01) return n.toLocaleString(locale(), { maximumSignificantDigits: 2 });
  const r = n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
  return r.toLocaleString(locale());
}
export const pctText = (c) => (c === null ? '—' : `${c > 0 ? '+' : ''}${c.toFixed(0)}%`);

/** Row sparkline path (70x22 box). */
export function sparkPath(s) {
  if (s.length < 2) return '';
  const lo = Math.min(...s);
  const span = Math.max(...s) - lo || 1;
  return s.map((v, i) => `${i ? 'L' : 'M'}${((i / (s.length - 1)) * 70).toFixed(1)} ${(20 - ((v - lo) / span) * 18 - 1).toFixed(1)}`).join(' ');
}

/** 7-day chart of the details panel. `today` is a Date (the last point). */
export function chartModel(r, today = new Date()) {
  if (!r || r.series.length < 2) return null;
  const W = 520; const H = 190; const padL = 8; const padR = 54; const padT = 12; const padB = 8;
  const s = r.series;
  const lo = Math.min(...s); const hi = Math.max(...s);
  const span = hi - lo || hi * 0.02 || 1;
  const min = lo - span * 0.15; const max = hi + span * 0.15;
  const x = (i) => padL + (i / (s.length - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
  const pts = s.map((v, i) => [x(i), y(v)]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H - padB} L${pts[0][0].toFixed(1)} ${H - padB} Z`;
  const grid = [0, 1, 2, 3].map((g) => { const v = max - ((max - min) * g) / 3; return { y: y(v), label: fmt(v) }; });
  const day = (i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (s.length - 1 - i));
    return d.toLocaleDateString(locale(), { day: '2-digit', month: 'short' }).replace('.', '');
  };
  const labels = [0, Math.floor((s.length - 1) / 2), s.length - 1].map((i) => ({ x: x(i), text: day(i) }));
  return { W, H, padL, padR, line, area, grid, last: pts[pts.length - 1], labels, up: (r.change ?? 0) >= 0 };
}
