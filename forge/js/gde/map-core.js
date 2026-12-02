// Waystone logic of the Mapas tab, ported from Guia do Exilado (MIT): src/app/core/map-mods-pt.ts, map-parser.ts,
// map-regex.ts, map-info.service.ts (ranks, interest, profiles, search) and item-parser.ts (only what a waystone
// needs). Pure functions over plain objects, no DOM, so tools/gde_maps_check.mjs can test them in node.
//
// mi (the saved "mapInfo" config): { ranks, hidden, profile, profiles, interest, mins, farmProfile, farmProfiles, hideNeutral }
// Ranks: 0 neutral, 1 calm, 2 attention, 3 dangerous, 4 avoid. Interest: 0..3 stars.

import { t, getLang } from '../i18n.js';

export const SEARCH_LIMIT = 250;
export const RANK_COUNT = 5;
export const STAR_COUNT = 3;

/** Short pt-BR labels by mod id (GdE map-mods-pt.ts), shown in mode 'pt'; other modes show the English game text. */
export const MAP_MOD_LABELS = {
  '000': 'mods desconhecidos', '001': 'quantidade de itens (mod antigo)', '002': 'raridade de itens (mod antigo)', '003': 'ouro',
  '004': 'experiência', '005': 'tamanho dos packs (mod antigo)', '006': 'packs extras', '007': 'baús extras', '008': 'monstros mágicos',
  '010': 'baús mágicos', '011': 'baús raros', '012': 'tamanho de packs mágicos', '013': 'mods extras em raros', '014': 'santuário extra',
  '015': 'baú-forte extra', '016': 'essência extra', '017': 'packs de mortos-vivos', '018': 'packs de bestas', '019': 'packs ezomitas',
  '020': 'packs faridun', '021': 'packs vaal', '022': 'packs da Guarda de Ferro', '023': 'packs pestilentos', '024': 'packs transcendidos',
  '025': 'packs de espinhos', '026': 'dano extra de fogo', '027': 'dano extra de gelo', '028': 'dano extra de raio', '029': 'dano dos monstros',
  '030': 'velocidade dos monstros', '031': 'crítico dos monstros', '032': 'mais vida dos monstros', '033': 'resist. elementais dos monstros',
  '034': 'monstros com armadura', '035': 'monstros evasivos', '036': 'vida como escudo de energia', '037': 'chance de veneno',
  '038': 'chance de sangramento', '039': 'limiar de stun/ailment', '040': 'quebra de armadura', '041': 'precisão dos monstros',
  '042': 'dano extra de caos', '043': 'acúmulo de stun', '044': 'aplicação de ailments', '045': 'projéteis extras',
  '046': 'área de efeito dos monstros', '047': 'maldição: Enfeeble', '048': 'maldição: Temporal Chains', '049': 'maldição: Elemental Weakness',
  '050': 'chão em chamas', '051': 'chão congelante', '052': 'chão eletrificado', '053': 'penetração elemental', '054': 'resist. máxima do jogador',
  '055': 'menos cargas de frasco', '056': 'menos recuperação de vida/ES', '057': 'menos recarga de habilidades', '058': 'resist. a crítico dos monstros',
  '059': 'menos efeito de maldições', '060': 'roubo de cargas', '201': 'delírio', '202': 'waystones (mod antigo)',
  'p-rarity': 'raridade de itens', 'p-quantity': 'quantidade de itens', 'p-pack': 'tamanho dos packs', 'p-monsterRarity': 'monstros raros',
  'p-waystones': 'chance de waystones', 'p-effectiveness': 'efetividade dos monstros',
  '203': 'tablets', '204': 'fragmentos de simulacro', '205': 'chance de mod extra em raros', '206': 'mods extras em únicos',
};
export const MAP_MOD_DEFAULT_RANKS = { '000': 3, '048': 4 };
export const MAP_MOD_TYPES = ['props', 'player', 'monsters', 'bosses', 'area'];
const TYPE_KEYS = { props: 'map.type.props', player: 'map.type.player', monsters: 'map.type.monsters', bosses: 'map.type.bosses', area: 'map.type.area' };
export const TYPE_LABELS = Object.fromEntries(Object.entries(TYPE_KEYS).map(([k, key]) => [k, null]));
for (const [k, key] of Object.entries(TYPE_KEYS)) Object.defineProperty(TYPE_LABELS, k, { get: () => t(key), enumerable: true });

/** Mods that roll on current waystones (poe2db). The rest are from older versions ("legacy"), hidden by default. */
const CURRENT_WAYSTONE_MODS = new Set(['013', '026', '027', '028', '029', '030', '031', '032', '033', '034', '035', '036', '037', '038', '039',
  '040', '041', '042', '043', '044', '045', '046', '047', '048', '049', '050', '051', '052', '053', '054', '055', '056', '057', '058', '059']);

/** Waystone properties treated as interest items (star + minimum value). */
export const MAP_PROP_MODS = [
  { id: 'p-rarity', key: 'rarity' }, { id: 'p-quantity', key: 'quantity' }, { id: 'p-pack', key: 'pack' },
  { id: 'p-monsterRarity', key: 'monsterRarity' }, { id: 'p-waystones', key: 'waystones' }, { id: 'p-effectiveness', key: 'effectiveness' },
];
/** Properties that can have a minimum: label on the item (Ctrl+C) and the start of the search term. */
// ptPrefix: the same in the Portuguese client's text (GdE 0.6.6)
export const MAP_PROPS = [
  { key: 'rarity', label: 'Item Rarity', prefix: 'em rarity: \\+?', ptPrefix: 'raridade de itens: \\+?' },
  { key: 'quantity', label: 'Item Quantity', prefix: 'tity: \\+?', ptPrefix: 'quantidade de itens: \\+?' },
  { key: 'pack', label: 'Monster Pack Size', prefix: 'ck size: \\+?', ptPrefix: 'grupos de monstros: \\+?' },
  { key: 'monsterRarity', label: 'Monster Rarity', prefix: 'er rarity: \\+?', ptPrefix: 'raridade de monstros: \\+?' },
  { key: 'waystones', label: 'Waystone Drop Chance', prefix: 'op chance: \\+?', ptPrefix: 'o de pedra-guia: \\+?' },
  { key: 'effectiveness', label: 'Monster Effectiveness', prefix: 'ness: \\+?', ptPrefix: 'efetividade do monstro: \\+?' },
];

/** Farm presets (3 stars = priority, 2 = desirable, 1 = interesting). */
const preset = (id, key, interest) => ({ id, get label() { return t(key); }, interest, mins: {} });
export const FARM_PRESETS = [
  preset('currency', 'map.preset.currency', { 'p-quantity': 3, 'p-rarity': 2, 'p-monsterRarity': 2 }),
  preset('sustain', 'map.preset.sustain', { 'p-waystones': 3, 'p-pack': 2 }),
  preset('rares', 'map.preset.rares', { 'p-monsterRarity': 3, '013': 3, 'p-pack': 2 }),
  preset('custom', 'map.preset.custom', {}),
];

/** GdE ConfigService defaults (CONFIG_VERSION 8): Currency farm with 3/2/2 stars. Overlay flags dropped. */
export const DEFAULT_MAPINFO = () => ({
  ranks: {}, hidden: {}, hideNeutral: false, profile: 'Padrão', profiles: {},
  interest: { 'p-quantity': 3, 'p-rarity': 2, 'p-monsterRarity': 2 }, mins: {}, farmProfile: 'Currency', farmProfiles: {},
});

/** Skulls in the UI: rank 2 = ☠, 3 = ☠☠, 4 = ☠☠☠; rank 1 ("calm") counts as none. */
export const skullsOf = (rank) => (rank >= 2 ? Math.min(3, rank - 1) : 0);
export const rankOfSkulls = (skulls) => (skulls > 0 ? skulls + 1 : 0);

/** map-mods.json + the property pseudo-mods, legacy flag set (GdE DataService.load). */
export function defsFrom(json) {
  return [
    ...MAP_PROP_MODS.map((p) => ({ id: p.id, type: 'props', patterns: [], prop: p.key })),
    ...(json.mods || []).map((m) => ({ ...m, legacy: m.id !== '000' && !CURRENT_WAYSTONE_MODS.has(m.id) })),
  ];
}

export const rankOf = (mi, id) => mi.ranks[id] ?? MAP_MOD_DEFAULT_RANKS[id] ?? 0;
export const interestOf = (mi, id) => mi.interest?.[id] ?? 0;
export const isHidden = (mi, id) => !!mi.hidden[id];
// map-mods.json defs, registered by maps.js once loaded: the English labels come from them (GdE MapInfoService.label)
let DEFS = null;
export const useDefs = (defs) => { DEFS = defs; };
export function labelOf(id) {
  if (getLang() === 'pt' || !DEFS) return MAP_MOD_LABELS[id] ?? id;
  const def = DEFS.find((m) => m.id === id);
  if (def?.prop) return MAP_PROPS.find((p) => p.key === def.prop)?.label ?? id;
  return def?.patterns[0]?.join(' / ') ?? (id === '000' ? 'Unknown modifiers' : id);
}
/** English game text of a mod (catalog example). */
export const exampleOf = (def) => (def.prop ? MAP_PROPS.find((p) => p.key === def.prop)?.label ?? '' : def.patterns[0]?.join(' / ') ?? '');

// ---------------------------------------------------------------- item text (GdE item-parser.ts, waystone subset)

const SEP = /^-{8}$/;
// shortcut: GdE's mod-section rule needs a digit in every line; waystone lines like "Monsters are Armoured" have none,
// so a section also counts when one of its lines is a known map mod. Flavour text has neither and stays out.
/** Ctrl+C / Ctrl+Alt+C waystone text -> { itemClass, rarity, name, base, properties, mods: [{ kind, lines }], corrupted }. */
export function parseItemText(raw, defs = []) {
  const text = String(raw || '').replace(/\r/g, '').trim();
  if (!/^Item Class: /m.test(text)) return null;
  const sections = text.split('\n').reduce((acc, line) => {
    if (SEP.test(line.trim())) acc.push([]);
    else acc[acc.length - 1].push(line.trim());
    return acc;
  }, [[]]).filter((s) => s.length);
  const head = sections[0] ?? [];
  const get = (k) => head.find((l) => l.startsWith(k + ': '))?.slice(k.length + 2) ?? '';
  const names = head.filter((l) => !/^(Item Class|Rarity): /.test(l));
  const item = { itemClass: get('Item Class'), rarity: get('Rarity'), name: names[0] ?? '', base: names[1] ?? '', properties: [], mods: [], corrupted: false };
  const known = (l) => { const n = normalizeModLine(l); return defs.some((d) => d.patterns.some((p) => p.some((part) => lineMatches(n, part)))); };
  const clean = (l) => {
    const m = /\s\((implicit|rune|enchant|desecrated|crafted|fractured)\)$/i.exec(l);
    return m ? { text: l.slice(0, m.index), kind: m[1].toLowerCase() === 'implicit' ? 'implicit' : 'explicit' } : { text: l, kind: 'explicit' };
  };
  let afterItemLevel = false;
  for (const sec of sections.slice(1)) {
    const first = sec[0];
    if (sec.length === 1 && /^(Corrupted|Unidentified|Mirrored)$/.test(first)) { if (first === 'Corrupted') item.corrupted = true; continue; }
    if (first.startsWith('Item Level: ')) { afterItemLevel = true; continue; }
    if (first === 'Requirements:' || first.startsWith('Requires') || first.startsWith('Note: ')) continue;
    if (sec.some((l) => l.startsWith('{'))) {
      // Ctrl+Alt+C: { Prefix Modifier "Name" (Tier: 1) } headers group the lines of one mod
      let cur = null;
      for (const l of sec) {
        if (l.startsWith('{') && l.endsWith('}')) { cur = { kind: /implicit/i.test(l) ? 'implicit' : 'explicit', lines: [] }; item.mods.push(cur); continue; }
        if (l.startsWith('(') && l.endsWith(')')) continue; // game reminder text
        if (!cur) { cur = { kind: 'explicit', lines: [] }; item.mods.push(cur); }
        cur.lines.push(clean(l.replace(/\s+—\s+Unscalable Value$/, '')).text);
      }
      continue;
    }
    if (!afterItemLevel) {
      for (const l of sec) {
        const m = /^([^:]+):\s*(.+)$/.exec(l);
        if (m && m[1] !== 'Quality') item.properties.push({ label: m[1], value: m[2].replace(/\s*\((augmented|unmet)\)/g, '') });
      }
      continue;
    }
    if (sec.every((l) => /\d|\(implicit\)|\(rune\)|\(enchant\)/.test(l)) || sec.some(known)) {
      for (const l of sec) { const c = clean(l); item.mods.push({ kind: c.kind, lines: [c.text] }); }
    }
  }
  return item;
}

export const isMap = (item) => !!item && (/waystone/i.test(item.itemClass) || /waystone/i.test(item.base));

// ---------------------------------------------------------------- map parser (GdE map-parser.ts)

const SUMMARY = {
  'Item Quantity': 'map.x.quantity', 'Item Rarity': 'map.x.rarity', 'Monster Pack Size': 'map.x.packSize', 'Pack Size': 'map.x.packSize',
  'Monster Rarity': 'map.x.rareMonsters', 'Monster Effectiveness': 'map.x.monsterEffectiveness', 'Waystone Drop Chance': 'map.x.waystones', 'Revives Available': 'map.x.revives',
};
const RANGE = /\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g;

/** "21% increased Pack size" -> "# increased pack size" */
export function normalizeModLine(line) {
  return line.toLowerCase().replace(RANGE, '').replace(/[+-]?\d+(?:\.\d+)?%?/g, '#').replace(/\s+/g, ' ').trim();
}
const numbers = (line) => [...line.replace(RANGE, '').matchAll(/[+-]?\d+(?:\.\d+)?%?/g)].map((m) => m[0]);
function lineMatches(norm, pattern) {
  const p = normalizeModLine(pattern);
  return norm === p || (!p.includes('#') && norm.includes(p));
}

/** Recognises the map mods of a parsed waystone. rank(id) 0..4; hidden(id): mods the player chose to hide. */
export function parseMap(item, defs, rank, hidden, label = labelOf) {
  const tierProp = item.properties.find((p) => p.label === 'Waystone Tier');
  const tierMatch = /Tier (\d+)/.exec(item.base || item.name);
  const info = {
    name: item.name,
    tier: tierProp ? parseInt(tierProp.value, 10) : tierMatch ? Number(tierMatch[1]) : undefined,
    summary: item.properties.filter((p) => SUMMARY[p.label]).map((p) => ({ label: t(SUMMARY[p.label]), value: p.value, prop: p.label })),
    mods: [], unknown: [], corrupted: item.corrupted, danger: 0,
  };
  const found = new Map();
  for (const mod of item.mods) {
    if (mod.kind === 'implicit') continue;
    const lines = mod.lines;
    const norms = lines.map(normalizeModLine);
    let matched = false;
    for (const def of defs) {
      for (const pat of def.patterns) {
        // multi-line pattern: every part must be in the mod
        const idx = pat.map((part) => norms.findIndex((n) => lineMatches(n, part)));
        if (idx.some((i) => i < 0)) continue;
        const value = idx.map((i) => numbers(lines[i])[0] ?? '').filter(Boolean).join('/');
        if (!hidden(def.id)) {
          const prev = found.get(def.id);
          found.set(def.id, { id: def.id, type: def.type, label: label(def.id), value: prev?.value && value ? prev.value + ' + ' + value : value || prev?.value || '', rank: rank(def.id) });
        }
        matched = true;
        break;
      }
      if (matched) break;
    }
    if (!matched && lines.length) info.unknown.push(lines.join(' / '));
  }
  info.mods = [...found.values()].sort((a, b) => b.rank - a.rank || a.label.localeCompare(b.label));
  if (info.unknown.length && !hidden('000')) info.danger = Math.max(info.danger, rank('000'));
  for (const m of info.mods) info.danger = Math.max(info.danger, m.rank);
  return info;
}

/** MapInfoService.parse: player ranks/interest, plus starred properties that meet their minimum. */
export function mapInfoOf(mi, defs, item) {
  const info = parseMap(item, defs, (id) => rankOf(mi, id), (id) => isHidden(mi, id));
  for (const m of info.mods) m.interest = interestOf(mi, m.id);
  const mins = mi.mins ?? {};
  for (const sm of info.summary) {
    const key = MAP_PROPS.find((p) => p.label === sm.prop)?.key;
    if (!key) continue;
    const id = 'p-' + key;
    const star = interestOf(mi, id);
    const min = mins[key] ?? 0;
    if (!star && !min) continue;
    const val = parseInt(sm.value.replace(/[^\d-]/g, ''), 10) || 0;
    sm.ok = val >= Math.max(1, min);
    if (star && sm.ok) info.mods.push({ id, type: 'props', label: labelOf(id), value: sm.value, rank: 0, interest: star });
  }
  return info;
}

/** GdE item-info verdict: status Bom / Risco baixo / médio / alto, key mods, wanted, rest, farm hits, 3 headline stats. */
export function verdictOf(mp, hideNeutral = false) {
  const cut = mp.mods.some((m) => m.rank >= 3) ? 3 : 2;
  const key = mp.mods.filter((m) => m.rank >= cut);
  const wanted = mp.mods.filter((m) => (m.interest ?? 0) > 0 && m.rank < cut).sort((x, y) => (y.interest ?? 0) - (x.interest ?? 0));
  const rest = mp.mods.filter((m) => m.rank < cut && !(m.interest ?? 0) && !(hideNeutral && m.rank === 0));
  const kind = mp.danger >= 4 ? 'high' : mp.danger === 3 ? 'mid' : mp.danger === 2 ? 'low' : 'good';
  const farmHits = mp.mods.filter((m) => (m.interest ?? 0) > 0).length;
  const stats = [['Item Rarity', 'map.st.rarity'], ['Monster Rarity', 'map.st.rares'], ['Waystone Drop Chance', 'map.st.waystones']]
    .map(([prop, key]) => ({ s: mp.summary.find((x) => x.prop === prop), label: t(key) })).filter((x) => x.s)
    .map((x) => ({ label: x.label, value: x.s.value, ok: x.s.ok }));
  return { kind, key, wanted, rest, farmHits, stats };
}

// ---------------------------------------------------------------- stash search (GdE map-regex.ts)

/** Text on (almost) every waystone that a token must not hit by mistake. */
const COMMON = ['waystone tier', 'waystone drop chance', 'item quantity', 'item rarity', 'monster pack size', 'monster rarity',
  'monster effectiveness', 'revives available', 'item level', 'corrupted', 'unidentified', 'waystone', 'can be used in a map device',
  'allowing you to enter a map',
  // extra lines of the current mods (poe2db, Waystones)
  '# more waystones found in area', '# more rarity of items found in this area', '# more pack size', '# more magic and rare monsters',
  'rare monsters have # more chance of monster modifiers', 'monsters have # more effectiveness', '# increased rare monsters', '# increased waystones found in area'];
const plain = (p) => p.toLowerCase().replace(/\s+/g, ' ').trim();
const segments = (line) => line.split('#').map((p) => p.trim()).filter(Boolean);

/** The common waystone lines in the Portuguese client's text (only so a token does not hit them by mistake). */
const COMMON_PT = ['nível da pedra-guia', 'chance de obtenção de pedra-guia', 'quantidade de itens', 'raridade de itens', 'tamanho de grupos de monstros',
  'raridade de monstros', 'efetividade do monstro', 'renascimentos disponíveis', 'nível do item', 'corrompido', 'não identificado', 'pedra-guia',
  'pedras-guia encontradas na área', 'raridade de itens encontrados nesta área', 'tamanho de grupos', 'monstros mágicos e raros', 'modificadores de monstros',
  'efetividade', 'monstros raros'];

/** Portuguese client (GdE 0.6.6): tokens from ptPatterns; accented letters become "." (the game search is a regex). */
function buildMapTokensPt(defs) {
  const texts = defs.map((d) => ({ id: d.id, lines: (d.ptPatterns ?? []).map((p) => p.map(plain)).flat() }));
  const out = new Map();
  const dotted = (seg) => seg.replace(/[^a-z' #-]/g, '.');
  for (const { id, lines } of texts) {
    if (!lines.length) continue;
    const banned = [...texts.filter((x) => x.id !== id).flatMap((x) => x.lines), ...COMMON_PT].map((b) => b.replace(/#/g, ' '));
    const ok = (tok) => {
      if (!/^[a-z][a-z.' -]*[a-z]$/.test(tok) || (tok.match(/\./g) ?? []).length > 2) return false;
      if (tok.split(' ').some((w) => w.length === 1)) return false;
      const rx = new RegExp(tok);
      return lines.every((l) => segments(l).some((s) => rx.test(s))) && !banned.some((b) => rx.test(b));
    };
    const segs = segments(lines[0]);
    const pick = (allowSpace) => {
      for (let len = 4; len <= 24; len++) {
        for (const seg of segs) {
          const d = dotted(seg);
          for (let i = 0; i + len <= d.length; i++) {
            const tok = d.slice(i, i + len);
            if (!allowSpace && tok.includes(' ')) continue;
            if (ok(tok)) return tok;
          }
        }
      }
      return '';
    };
    const best = pick(false) || pick(true);
    if (best) out.set(id, best);
  }
  return out;
}

/** Token per mod (id -> short substring found in no other mod nor common line). Mods without one are left out. */
export function buildMapTokens(defs, lang = 'en') {
  if (lang === 'pt') return buildMapTokensPt(defs);
  const texts = defs.map((d) => ({ id: d.id, lines: d.patterns.map((p) => p.map(plain)).flat() }));
  const out = new Map();
  for (const { id, lines } of texts) {
    if (!lines.length) continue;
    const banned = [...texts.filter((t) => t.id !== id).flatMap((t) => t.lines), ...COMMON].map((b) => b.replace(/#/g, ' '));
    const ok = (tok) => /^[a-z][a-z' ]*[a-z]$/.test(tok) &&
      lines.every((l) => segments(l).some((s) => s.includes(tok))) && // in every variant of the mod
      !banned.some((b) => b.includes(tok));
    const segs = segments(lines[0]);
    const pick = (allowSpace) => {
      for (let len = 3; len <= 24; len++) {
        for (const seg of segs) {
          for (let i = 0; i + len <= seg.length; i++) {
            const tok = seg.slice(i, i + len);
            if (!allowSpace && tok.includes(' ')) continue;
            if (ok(tok)) return tok;
          }
        }
      }
      return '';
    };
    // a piece of one word first ("enf"); else across a space ("re ch")
    const best = pick(false) || pick(true);
    if (best) out.set(id, best);
  }
  return out;
}

/** Integers >= n (1..199), 3 digits included: 45 -> "(4[5-9]|[5-9]\d|\d{3})". */
export function atLeastNum(n) {
  n = Math.max(1, Math.min(199, Math.floor(n)));
  const parts = [];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    if (t === 0) parts.push(u === 1 ? '[1-9]' : `[${u}-9]`, '[1-9]\\d');
    else {
      parts.push(u === 0 ? `${t}\\d` : u === 9 ? `${t}9` : `${t}[${u}-9]`);
      if (t < 9) parts.push(t + 1 === 9 ? '9\\d' : `[${t + 1}-9]\\d`);
    }
    parts.push('\\d{3}');
  } else {
    const r = n - 100;
    const t = Math.floor(r / 10);
    const u = r % 10;
    parts.push(u === 0 ? `1${t}\\d` : u === 9 ? `1${t}9` : `1${t}[${u}-9]`);
    if (t < 9) parts.push(t + 1 === 9 ? '19\\d' : `1[${t + 1}-9]\\d`);
    parts.push('[2-9]\\d\\d');
  }
  return parts.length === 1 ? parts[0] : `(${parts.join('|')})`;
}

/** {avoid, want, findMode: 'any'|'all', mins, useAvoid, useFind} -> { text, avoidUsed, wantUsed, noToken, cut, minsUsed } */
export function buildMapSearch(input, tokens, lang = 'en') {
  const res = { text: '', avoidUsed: [], wantUsed: [], noToken: [], cut: [], minsUsed: [] };
  const terms = [];
  const total = (extra) => [...terms, ...extra].filter(Boolean).join(' ').length;
  if (input.useFind) {
    for (const p of MAP_PROPS) {
      const min = input.mins[p.key] ?? 0;
      const t = min > 0 ? `"${lang === 'pt' ? p.ptPrefix : p.prefix}${atLeastNum(min)}%"` : '';
      if (!t || total([t]) > SEARCH_LIMIT) continue;
      terms.push(t);
      res.minsUsed.push(p.key);
    }
  }
  if (input.useAvoid) {
    const parts = [];
    for (const id of input.avoid) {
      const tok = tokens.get(id);
      if (!tok) { res.noToken.push(id); continue; }
      if (total(['"!' + [...parts, tok].join('|') + '"']) > SEARCH_LIMIT) { res.cut.push(id); continue; }
      parts.push(tok);
      res.avoidUsed.push(id);
    }
    if (parts.length) terms.push('"!' + parts.join('|') + '"');
  }
  if (input.useFind) {
    const parts = [];
    const fits = (cand) => total(input.findMode === 'all' ? cand.map((p) => `"${p}"`) : cand.length ? ['"' + cand.join('|') + '"'] : []) <= SEARCH_LIMIT;
    for (const id of input.want) {
      const tok = tokens.get(id);
      if (!tok) { res.noToken.push(id); continue; }
      if (!fits([...parts, tok])) { res.cut.push(id); continue; }
      parts.push(tok);
      res.wantUsed.push(id);
    }
    if (parts.length) {
      if (input.findMode === 'all') terms.push(...parts.map((p) => `"${p}"`));
      else terms.push('"' + parts.join('|') + '"');
    }
  }
  res.text = terms.join(' ');
  return res;
}

/** MapInfoService.searchBy: avoid from N skulls and/or find from N stars ("all" = every wanted mod). */
export function searchBy(mi, defs, tokens, o, lang = 'en') {
  const mods = defs.filter((m) => m.id !== '000' && !m.legacy);
  const avoidMin = rankOfSkulls(Math.max(1, o.avoidSkulls));
  const avoid = mods.filter((m) => !m.prop && rankOf(mi, m.id) >= avoidMin).sort((a, b) => rankOf(mi, b.id) - rankOf(mi, a.id)).map((m) => m.id);
  const want = mods.filter((m) => interestOf(mi, m.id) >= Math.max(1, o.minStars)).sort((a, b) => interestOf(mi, b.id) - interestOf(mi, a.id)).map((m) => m.id);
  // starred properties become "value >= minimum" (no minimum: any positive value)
  const map = new Map(tokens);
  for (const p of MAP_PROP_MODS) {
    const prop = MAP_PROPS.find((x) => x.key === p.key);
    map.set(p.id, (lang === 'pt' ? prop.ptPrefix : prop.prefix) + atLeastNum(Math.max(1, mi.mins?.[p.key] ?? 0)) + '%');
  }
  return buildMapSearch({ avoid, want, findMode: o.all ? 'all' : 'any', mins: {}, useAvoid: o.avoid, useFind: o.find }, map, lang);
}

// ---------------------------------------------------------------- profiles (MapInfoService), pure: mi -> new mi

/** Risk profiles keep ranks + hidden; farm profiles keep interest + mins. */
export const KINDS = {
  build: { cur: 'profile', list: 'profiles', def: 'Padrão', fields: ['ranks', 'hidden'], kind: 'map-profile' },
  farm: { cur: 'farmProfile', list: 'farmProfiles', def: 'Currency', fields: ['interest', 'mins'], kind: 'farm-profile' },
};
export const activeName = (mi, k) => mi[KINDS[k].cur] || KINDS[k].def;
export function profileNames(mi, k) {
  const K = KINDS[k];
  const cur = activeName(mi, k);
  return [cur, ...Object.keys(mi[K.list] ?? {}).filter((n) => n !== cur)].sort((a, b) => a.localeCompare(b));
}
const snapshot = (mi, K) => Object.fromEntries(K.fields.map((f) => [f, mi[f]]));
/** Stores the active values under its name and loads `name` (or `data`) as the active one. */
function activate(mi, k, name, data) {
  const K = KINDS[k];
  const list = { ...(mi[K.list] ?? {}), [activeName(mi, k)]: snapshot(mi, K) };
  const next = data ?? list[name] ?? Object.fromEntries(K.fields.map((f) => [f, {}]));
  delete list[name];
  return { ...mi, [K.cur]: name, [K.list]: list, ...Object.fromEntries(K.fields.map((f) => [f, next[f] ?? {}])) };
}
export function switchProfile(mi, k, name) {
  return name === activeName(mi, k) ? mi : activate(mi, k, name);
}
/** New risk profile = copy of the current one; new farm profile = a preset or a copy ("copy"). */
export function createProfile(mi, k, name, preset) {
  name = String(name).trim().slice(0, 40);
  if (!name || profileNames(mi, k).includes(name)) return mi;
  const K = KINDS[k];
  const p = k === 'farm' ? FARM_PRESETS.find((x) => x.id === preset) : null;
  const data = p ? { interest: { ...p.interest }, mins: { ...p.mins } } : structuredClone(snapshot(mi, K));
  return activate(mi, k, name, data);
}
export function renameProfile(mi, k, from, to) {
  to = String(to).trim().slice(0, 40);
  const K = KINDS[k];
  if (!to || to === from || profileNames(mi, k).includes(to)) return mi;
  if (activeName(mi, k) === from) return { ...mi, [K.cur]: to };
  const list = { ...(mi[K.list] ?? {}) };
  if (!list[from]) return mi;
  list[to] = list[from];
  delete list[from];
  return { ...mi, [K.list]: list };
}
/** Deletes a profile by name; one always stays. Deleting the active one loads the first other. */
export function deleteProfile(mi, k, name) {
  const names = profileNames(mi, k);
  const K = KINDS[k];
  if (names.length < 2) return mi;
  if (activeName(mi, k) !== name) {
    const list = { ...(mi[K.list] ?? {}) };
    delete list[name];
    return { ...mi, [K.list]: list };
  }
  const other = names.find((n) => n !== name);
  const list = { ...(mi[K.list] ?? {}) };
  const next = list[other];
  delete list[other];
  return { ...mi, [K.cur]: other, [K.list]: list, ...Object.fromEntries(K.fields.map((f) => [f, next[f] ?? {}])) };
}
export function exportProfile(mi, k) {
  const K = KINDS[k];
  return JSON.stringify({ app: 'guia-do-exilado', kind: K.kind, ...(k === 'farm' ? { v: 2 } : {}), name: activeName(mi, k), ...snapshot(mi, K) });
}
/** Imports an exported profile (GdE format, validated). Returns { mi, name } or null for invalid text. */
export function importProfile(mi, k, text) {
  let o;
  try { o = JSON.parse(String(text).trim()); } catch { return null; }
  const K = KINDS[k];
  const pick = (r, ok) => Object.fromEntries(Object.entries(r && typeof r === 'object' ? r : {}).filter(([key, v]) => ok(key, v)));
  let data;
  if (k === 'build') {
    if (o?.kind !== K.kind || typeof o.ranks !== 'object' || !o.ranks) return null;
    data = {
      ranks: pick(o.ranks, (key, v) => /^\d{3}$/.test(key) && Number.isInteger(v) && v >= 0 && v < RANK_COUNT),
      hidden: pick(o.hidden, (key, v) => /^\d{3}$/.test(key) && typeof v === 'boolean'),
    };
  } else {
    if (o?.kind !== K.kind || typeof o.interest !== 'object' || !o.interest) return null;
    const legacy = o.v !== 2; // before the 3-star scale: 1 = desirable, 2 = priority
    data = {
      interest: Object.fromEntries(Object.entries(pick(o.interest, (key, v) => /^(\d{3}|p-[A-Za-z]+)$/.test(key) && [0, 1, 2, 3].includes(v)))
        .map(([key, v]) => [key, legacy && v > 0 ? Math.min(3, v + 1) : v])),
      mins: pick(o.mins, (key, v) => MAP_PROPS.some((p) => p.key === key) && Number.isInteger(v) && v >= 0 && v < 200),
    };
  }
  let name = String(o.name || 'Importado').slice(0, 40);
  while (profileNames(mi, k).includes(name)) name += ' (2)';
  return { mi: activate(mi, k, name, data), name };
}

/** Which farm preset the current interest follows ("custom" once edited). */
export function farmPresetId(mi) {
  const cur = Object.fromEntries(Object.entries(mi.interest ?? {}).filter(([, v]) => v > 0));
  for (const p of FARM_PRESETS) {
    if (p.id === 'custom') continue;
    const a = Object.keys(p.interest);
    if (a.length === Object.keys(cur).length && a.every((key) => cur[key] === p.interest[key])) return p.id;
  }
  return 'custom';
}

// ---------------------------------------------------------------- Umbra merge: PoB2 affixes -> GdE mod ids

/** PoB2 Data/ModMap.lua tooltip lines ("(%d to %d)%% more Monster Life") -> the GdE mod id they describe, or null. */
export function gdeIdOfPob(lines, defs) {
  const sample = (l) => l.replace(/\^\d/g, '').replace(/minus /g, '-').replace(/\+?\(%d to %d\)%%/g, '10%').replace(/%d%%/g, '10%').replace(/%d/g, '10').replace(/%%/g, '%');
  const norms = lines.map((l) => normalizeModLine(sample(l)));
  const def = defs.find((d) => !d.prop && d.patterns.some((p) => p.every((part) => norms.some((n) => lineMatches(n, part)))));
  return def?.id ?? null;
}
