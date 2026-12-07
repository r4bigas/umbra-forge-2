// Ferramentas → Runas: the runeshape rewards with their poe.ninja price, to pick the one worth more. Ported from Guia
// do Exilado 0.8.0 (MIT: renderer/src/web/runes/runes-logic.ts). Pure, no DOM, so selfcheck can run it. The reward
// list (assets/gde/runeshape-rewards.json) comes from GdE too (poe2db game data).

export const MAX_QTY = 999;
export const MAX_PICKS = 8;

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function clampQty(n) {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v >= 1 ? Math.min(v, MAX_QTY) : 1;
}

/** As the game writes it: "3x Name", "3 x aug", "x3 aug", "aug x3" or "aug" (quantity 1). */
export function parseQuick(input) {
  const s = String(input ?? '').trim().replace(/\s+/g, ' ');
  const lead = /^(\d{1,3})\s*[x×*]?\s+(.*)$/i.exec(s) ?? /^(\d{1,3})[x×*](.*)$/i.exec(s) ?? /^[x×*]\s*(\d{1,3})\s+(.*)$/i.exec(s);
  if (lead) return { qty: clampQty(lead[1]), text: lead[2].trim() };
  const tail = /^(.*?)\s+[x×*]\s*(\d{1,3})$/i.exec(s);
  if (tail) return { qty: clampQty(tail[2]), text: tail[1].trim() };
  return { qty: 1, text: s };
}

const key = (cat, name) => `${cat}\n${name.toLowerCase()}`;

/** Reward rows with their Divine price; other priced items of the same categories follow (known: false). */
export function buildRows(defs, lines) {
  const priced = new Map();
  for (const l of lines) if (Number.isFinite(l.div) && l.div > 0) priced.set(key(l.cat, l.name), l);
  const seen = new Set();
  const rows = [];
  for (const d of defs) {
    const k = key(d.cat, d.name);
    if (seen.has(k)) continue;
    seen.add(k);
    const p = priced.get(k);
    rows.push({ name: d.name, cat: d.cat, qty: [...d.qty], div: p ? p.div : null, image: p?.image ?? '', known: true });
  }
  const cats = new Set(defs.map((d) => d.cat));
  for (const [k, p] of priced) {
    if (seen.has(k) || !cats.has(p.cat)) continue;
    seen.add(k);
    rows.push({ name: p.name, cat: p.cat, qty: [1], div: p.div, image: p.image, known: false });
  }
  return rows;
}

function matches(row, query, gameName = (en) => en) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plain(row.name + '\n' + gameName(row.name));
  return words.every((w) => hay.includes(w));
}

function sortByUnit(rows) {
  return [...rows].sort((a, b) => {
    if (a.div !== null && b.div !== null) return b.div - a.div || a.name.localeCompare(b.name);
    if (a.div !== null) return -1;
    if (b.div !== null) return 1;
    if (a.known !== b.known) return a.known ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Without a search only known rewards; most expensive first, unpriced last by name. */
export function visibleRows(rows, query, gameName) {
  const text = parseQuick(query).text;
  const list = text ? rows.filter((r) => matches(r, text, gameName)) : rows.filter((r) => r.known);
  return sortByUnit(list);
}

/** The one row a typed reward means, or null when ambiguous ("aug" = Orb, Greater or Perfect). */
export function quickMatch(rows, query, gameName = (en) => en) {
  const text = parseQuick(query).text;
  if (!text) return null;
  const list = visibleRows(rows, query, gameName);
  if (list.length === 1) return list[0];
  const typed = plain(text);
  const exact = list.find((r) => plain(r.name) === typed || plain(gameName(r.name)) === typed);
  if (exact) return exact;
  const known = list.filter((r) => r.known);
  return known.length === 1 ? known[0] : null;
}

/** Oldest picks drop past MAX_PICKS. */
export function addPick(picks, name, qty) {
  const q = clampQty(qty);
  if (picks.some((p) => p.name === name)) return picks.map((p) => (p.name === name ? { name, qty: q } : p));
  return [...picks, { name, qty: q }].slice(-MAX_PICKS);
}
export const setPickQty = (picks, name, qty) => picks.map((p) => (p.name === name ? { name, qty: clampQty(qty) } : p));
export const removePick = (picks, name) => picks.filter((p) => p.name !== name);

/** Known rows win over other items with the same name. */
export function pickTotals(picks, rows) {
  const byName = new Map();
  for (const r of rows) if (!byName.has(r.name) || (r.known && !byName.get(r.name).known)) byName.set(r.name, r);
  return picks.map((p) => {
    const row = byName.get(p.name) ?? null;
    const unit = row?.div ?? null;
    return { ...p, row, unit, total: unit === null ? null : unit * p.qty };
  });
}

export function bestPick(totals) {
  let best = null;
  for (const t of totals) if (t.total !== null && (best === null || t.total > best.total)) best = t;
  return best ? best.name : null;
}

/** `rates` = units of each currency per Divine; unknown rate = null (shown in Divine). */
export function toCore(div, rates, core) {
  if (div === null || !Number.isFinite(div)) return null;
  if (core === 'divine') return div;
  const rate = rates?.[core];
  return Number.isFinite(rate) && rate > 0 ? div * rate : null;
}

/** Two significant digits under 0.01, two decimals under 10, one under 100, whole numbers above. */
export function formatAmount(n, locale) {
  if (n > 0 && n < 0.01) return n.toLocaleString(locale, { maximumSignificantDigits: 2 });
  const r = n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
  return r.toLocaleString(locale);
}
