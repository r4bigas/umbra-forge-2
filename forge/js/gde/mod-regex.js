// Searches for tablets, relics and item bases, ported from Guia do Exilado 0.6.6 (MIT: src/app/features/regex/
// mod-regex.ts). Same game syntax as the vendor search: quoted terms separated by a space = AND; "a|b" = OR.
// Data: assets/gde/regex/<id>.json (GdE scripts/import-poe2db-regex.mjs, from PoE2DB): bases, modifier lines per tier
// group, and the extra lines items show. The search tokens are computed here: the shortest piece of each line that hits
// no other line of the same item kind, so a search never matches by mistake.
import { SEARCH_LIMIT } from './vendor-regex.js';

/** Item classes of the base builder that only exist as drops (the vendor ones come from VENDOR_CLASSES). */
export const DROP_CLASSES = [
  { id: 'jewels', en: 'Jewels', pt: 'Joias', pattern: 's: je', ptPattern: 'm: jo' },
  { id: 'lflasks', en: 'Life Flasks', pt: 'Frascos de Vida', pattern: 's: life f', ptPattern: 'm: frascos de v' },
  { id: 'mflasks', en: 'Mana Flasks', pt: 'Frascos de Mana', pattern: 's: mana f', ptPattern: 'm: frascos de m' },
  { id: 'charms', en: 'Charms', pt: 'Patuás', pattern: 's: char', ptPattern: 'm: patu' },
];
export const ATTRS = ['str', 'dex', 'int', 'str_dex', 'str_int', 'dex_int'];

/**
 * Every equipment modifier on top of the chosen class (its own come first and keep their prefix/suffix side); bases
 * stay the class's (GdE 0.8.4 "all equipment").
 */
export function mergeModData(own, others) {
  const uniq = (lang) => [...new Set([own, ...others].flatMap((d) => d.extra?.[lang] ?? []))];
  return { ...own, mods: [...own.mods, ...others.filter((d) => d !== own).flatMap((d) => d.mods)], extra: { en: uniq('en'), pt: uniq('pt') } };
}

/** The game search works line by line, so hybrid modifiers become their individual lines. */
export function statLines(data) {
  const out = new Map();
  for (const m of data.mods) {
    m.en.forEach((en, i) => {
      const cur = out.get(en);
      const dec = !!m.dec?.includes(i);
      if (!cur) {
        out.set(en, { key: en, en, pt: m.pt[i] ?? en, gen: m.gen, max: i === 0 ? m.max : 0, subs: [...m.subs], dec, alt: i === 0 ? (m.alt ?? []) : [] });
        return;
      }
      cur.dec ||= dec;
      if (i === 0) cur.max = Math.max(cur.max, m.max);
      cur.subs = cur.subs.length && m.subs.length ? [...new Set([...cur.subs, ...m.subs])] : [];
    });
  }
  return [...out.values()];
}

/** Lines every item shows: a token must not hit them by mistake. */
const COMMON = {
  en: ['item class: #', 'rarity: normal', 'rarity: magic', 'rarity: rare', 'item level: #', 'requires: level #', 'quality: +#%', 'corrupted', 'unidentified', 'sockets: s', 'can be used in a map device', 'take this item to the relic altar'],
  pt: ['classe do item: #', 'raridade: normal', 'raridade: mágico', 'raridade: raro', 'nível do item: #', 'requer: nível #', 'qualidade: +#%', 'corrompido', 'não identificado', 'encaixes: s'],
};
const clean = (line) => line.toLowerCase().replace(/\s+/g, ' ').trim();
/** Portuguese: accented letters become "." (the game search is a regex, so the token does not depend on accents). */
const dotted = (line, lang) => (lang === 'pt' ? line.replace(/[^a-z0-9 #%+,:'-]/g, '.') : line);

/** Every regex character but "." (which stands for any character, see dotted) (GdE 0.8.4). */
const escapeRx = (piece) => piece.replace(/[\\+()[\]{}*?|^$]/g, '\\$&');
/** Is the piece present in the other lines? A "." in it stands for any character. */
function occurs(others, piece, before = '', after = '') {
  if (!piece.includes('.')) return others.includes(before + piece + after);
  return new RegExp(before + escapeRx(piece) + after).test(others);
}
const toRegex = (token, dec = false) => escapeRx(token).replace(/#/g, dec ? '[\\d.]+' : '\\d+');
const render = (line, tk, dec = false) => (tk.start ? '^' : '') + toRegex(line.slice(tk.from, tk.to), dec) + (tk.end ? '$' : '');

/**
 * Shortest piece of `line` that appears in no other line of `others` ("\n" joined and wrapped).
 * `anchors` allows "^" and "$" (not for names, which share their line with affix names).
 */
function shortestToken(line, others, min, anchors, must = '') {
  const at = must ? line.indexOf(must) : -1;
  let best = null;
  let bestCost = Infinity;
  for (let len = Math.min(min, line.length); len <= line.length && len < bestCost; len++) {
    for (let from = 0; from + len <= line.length; from++) {
      const to = from + len;
      if (at >= 0 && (from > at || to < at + must.length)) continue;
      const piece = line.slice(from, to);
      if (!/[a-z]{2}/.test(piece) || (piece.match(/\./g)?.length ?? 0) > 2) continue;
      const forms = [];
      const edgeSpace = piece.startsWith(' ') || piece.endsWith(' ');
      if (!edgeSpace && !occurs(others, piece)) forms.push({ from, to, start: false, end: false });
      if (anchors && to === line.length && !piece.startsWith(' ') && !occurs(others, piece, '', '\n')) forms.push({ from, to, start: false, end: true });
      if (anchors && from === 0 && !piece.endsWith(' ') && !occurs(others, piece, '\n', '')) forms.push({ from, to, start: true, end: false });
      for (const f of forms) {
        // anchored forms pay one extra so a plain piece of the same size wins
        const cost = render(line, f).length + (f.start || f.end ? 1 : 0);
        if (cost < bestCost) { best = f; bestCost = cost; }
      }
    }
  }
  return best ?? (anchors ? { from: 0, to: line.length, start: true, end: true } : null);
}
const wrap = (lines) => '\n' + lines.join('\n') + '\n';

/** Position of the number a minimum applies to: the only "#" of the line, or the only "#%". */
function valueSlot(line) {
  const first = line.indexOf('#');
  if (first === line.lastIndexOf('#')) return first;
  const percent = line.indexOf('#%');
  return percent === line.lastIndexOf('#%') ? percent : -1;
}

/** Regex for integers >= n, any number of digits: 45 -> "(4[5-9]|[5-9]\d|\d{3,})". */
export function numberAtLeast(n) {
  n = Math.max(0, Math.min(99999, Math.floor(n)));
  if (n <= 0) return '\\d+';
  const s = String(n);
  const len = s.length;
  const digits = (k) => (k === 0 ? '' : k === 1 ? '\\d' : `\\d{${k}}`);
  const range = (a) => (a === 9 ? '9' : `[${a}-9]`);
  const parts = [s.slice(0, len - 1) + range(Number(s[len - 1]))];
  for (let i = len - 2; i >= 0; i--) {
    const d = Number(s[i]);
    if (d < 9) parts.push(s.slice(0, i) + range(d + 1) + digits(len - 1 - i));
  }
  parts.push(`\\d{${len + 1},}`);
  return `(${parts.join('|')})`;
}

/** Builds (lazily) the tokens of one data file in the client language: { term(key, min), base(en) }. */
export function modTokens(data, lang) {
  const lines = statLines(data);
  const text = (l) => clean(lang === 'pt' ? l.pt : l.en);
  const extra = [...data.extra[lang], ...COMMON[lang]].map(clean);
  const names = data.bases.map((b) => clean(lang === 'pt' ? b.pt : b.en));
  const forms = (l) => [text(l), ...l.alt.map((a) => clean(a[lang]))];
  const all = lines.flatMap(forms);
  const cache = new Map();
  const find = (raw, own) => {
    if (!cache.has(raw)) {
      const line = dotted(raw, lang);
      const others = wrap([...all.filter((o) => !own.includes(o)), ...extra.filter((o) => !own.includes(o)), ...names]);
      const token = shortestToken(line, others, lang === 'pt' ? 4 : 3, true);
      cache.set(raw, token ? { line, token } : null);
    }
    return cache.get(raw) ?? null;
  };
  // "dec": the value can have decimals, so the digits after the point must not count as a number of their own
  const withMin = ({ line, token }, min, dec) => {
    const base = render(line, token, dec);
    const hash = valueSlot(line);
    if (min <= 0 || hash < 0) return base;
    const num = numberAtLeast(min);
    const whole = '(^|[^.\\d])';
    if (hash >= token.from && hash < token.to) {
      const before = toRegex(line.slice(token.from, hash), dec);
      const lead = dec && !before && !token.start ? whole : '';
      const fraction = dec ? '(\\.\\d+)?' : '';
      return (token.start ? '^' : '') + before + lead + num + fraction + toRegex(line.slice(hash + 1, token.to), dec) + (token.end ? '$' : '');
    }
    if (hash < token.from) return `${dec ? whole : ''}${num}.*${base}`;
    if (!dec) return `${base}.*${num}`;
    return hash === token.to ? base + num : `${base}.*[^.\\d]${num}`;
  };
  return {
    term(key, min = 0) {
      const l = lines.find((x) => x.key === key);
      if (!l) return '';
      const own = forms(l);
      // a minimum above 1 leaves the singular out: it always means one
      if (min > 1) {
        const hit = find(own[0], own);
        return hit ? withMin(hit, min, l.dec) : '';
      }
      const terms = [];
      for (const raw of own) {
        if (terms.some((tk) => new RegExp(tk, 'i').test(raw.replace(/#/g, '7')))) continue; // one token often covers both wordings
        const hit = find(raw, own);
        if (hit) terms.push(render(hit.line, hit.token, l.dec));
      }
      return terms.join('|');
    },
    base(en) {
      const i = data.bases.findIndex((b) => b.en === en);
      if (i < 0) return '';
      const name = dotted(names[i], lang);
      const others = wrap([...names.filter((_, j) => j !== i), ...all, ...extra]);
      const token = shortestToken(name, others, 4, false, data.word?.[lang]);
      return token ? render(name, token) : toRegex(name);
    },
  };
}

/** Can the stat take a minimum value (exactly one whole number on the line)? */
export const hasMin = (l) => l.en.split('#').length === 2 && l.max >= 2;

/** input: { required: ["a|b" groups that must always match], picked: [{ key, gen, min }], mode: any | all | affix } */
export function buildModSearch(input, tokens) {
  const terms = input.required.filter(Boolean);
  const of = (list) => list.map((p) => tokens.term(p.key, p.min)).filter(Boolean);
  if (input.mode === 'all') terms.push(...of(input.picked));
  else if (input.mode === 'affix') terms.push(of(input.picked.filter((p) => p.gen === 1)).join('|'), of(input.picked.filter((p) => p.gen === 2)).join('|'));
  else terms.push(of(input.picked).join('|'));
  const text = terms.filter(Boolean).map((tk) => `"${tk}"`).join(' ');
  return { text, over: text.length > SEARCH_LIMIT };
}

/** Data files, loaded once each (null while loading; { error } when it failed). */
const files = new Map();
export function modData(id, onLoad) {
  if (files.has(id)) return files.get(id);
  files.set(id, null);
  fetch(`../assets/gde/regex/${encodeURIComponent(id)}.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
    .then((d) => { files.set(id, d); onLoad?.(); })
    .catch(() => { files.set(id, { error: true }); onLoad?.(); });
  return null;
}
export const retryData = (id) => files.delete(id);
