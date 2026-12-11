// Item text the game puts on the clipboard (Ctrl+C basic, Ctrl+Alt+C advanced with tiers and ranges).
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/item/item-parser.ts); TypeScript types stripped.
/**
 * Reads the text PoE2 puts in the clipboard when an item is copied.
 * - Ctrl+C: basic text (no tiers).
 * - Ctrl+Alt+C: advanced text, with { Prefix Modifier "Name" (Tier: N) — Tags } headers and 45(40-49) ranges.
 */

const SEP = /^-{8}$/;
/**
 * Modifier header of Ctrl+Alt+C, in any combination:
 * { Prefix Modifier "Name" (Tier: 1) — Tags }, { Crafted Suffix Modifier "of X" }, { Desecrated Prefix Modifier ... },
 * { Fractured Prefix Modifier ... }, { Implicit Modifier — Charm }, { Unique Modifier }...
 */
const HEADER = /^\{\s*([A-Za-z ]*?)\s*Modifier(?:\s+"([^"]+)")?(?:\s*\((?:Tier|Rank):\s*(\d+)\))?(?:\s*—\s*(.+?))?\s*\}$/i;

function headerKind(words) {
  const w = words.toLowerCase();
  const origin = /crafted|master/.test(w) ? 'crafted' : /desecrated/.test(w) ? 'desecrated' : /fractured/.test(w) ? 'fractured' : /essence/.test(w) ? 'essence' : /corrupted/.test(w) ? 'corrupted' : null;
  const kind = /prefix/.test(w) ? 'prefix' : /suffix/.test(w) ? 'suffix' : /implicit/.test(w) ? 'implicit' : /unique/.test(w) ? 'unique' : /rune/.test(w) ? 'rune' : /enchant/.test(w) ? 'enchant' : origin === 'desecrated' ? 'desecrated' : 'explicit';
  return { kind, origin };
}
/**
 * Header without the word "Modifier": { Corruption Enhancement — Life } (corruption enhancement) and { Enhancement }.
 * Both are of type "enchant" on the trade site (as in PoE Overlay II).
 */
const ENHANCEMENT = /^\{\s*(Corruption Enhancement|Enhancement)\s*(?:—\s*(.+?))?\s*\}$/i;

// "179(170-179)" or, when the roll has a single base value, "50(40)" (same as EE2: max = min). GdE 0.8.4.
const RANGE = /([+-]?\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)(?:[-–](-?\d+(?:\.\d+)?))?\)/g;

/**
 * Quality that increases modifiers (e.g. "Caster Modifiers +40%"): Ctrl+Alt+C brings the value BEFORE the bonus and marks the
 * header with "— 40% Increased". The game (and the trade site) show the value after the bonus: 28 becomes 39, +3 becomes +4.
 * The tier range is scaled too; the roll position (bar) stays as it came.
 */
function scaleByQuality(parts, tags) {
  const m = /(\d+(?:\.\d+)?)%\s*Increased/i.exec(tags ?? '');
  if (!m) return;
  scaleParts(parts, parseFloat(m[1]));
}

/** Increases the numbers of a modifier line by `pct`% (rounding like the game). */
export function scaleParts(parts, pct) {
  const k = 1 + pct / 100;
  const scale = (v, dp) => {
    const f = 10 ** dp;
    return Math.round(v * k * f) / f;
  };
  // Line without a range ("+3 to Level of all Spell Skills"): the number is in the text itself.
  if (!parts.some((x) => x.value !== undefined)) {
    for (const p of parts) {
      if (p.text === undefined) continue;
      p.text = p.text.replace(/\d+(?:\.\d+)?/g, (n) => {
        const dp = (/\.(\d+)/.exec(n)?.[1] ?? '').length;
        return String(scale(parseFloat(n), dp));
      });
    }
    return;
  }
  for (const p of parts) {
    if (p.value === undefined) continue;
    const dp = (/\.(\d+)/.exec(p.shown ?? '')?.[1] ?? '').length;
    const v = scale(p.value, dp);
    p.value = v;
    if (p.min !== undefined) p.min = scale(p.min, dp);
    if (p.max !== undefined) p.max = scale(p.max, dp);
    p.shown = (p.shown?.startsWith('+') && v >= 0 ? '+' : '') + String(v);
  }
}

function parseLine(line) {
  const parts = [];
  const rolls = [];
  let last = 0;
  for (const m of line.matchAll(RANGE)) {
    if (m.index > last) parts.push({ text: line.slice(last, m.index) });
    const value = parseFloat(m[1]);
    const min = parseFloat(m[2]);
    const max = m[3] === undefined ? min : parseFloat(m[3]);
    parts.push({ value, min, max, shown: m[1] });
    if (max !== min) rolls.push(Math.max(0, Math.min(1, (Math.abs(value) - Math.abs(min)) / (Math.abs(max) - Math.abs(min)))));
    last = m.index + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  return { parts, rolls };
}

/** "Legacy of Silver(Amethyst-Topaz)": the color range of the Mage's Legacy is not part of the modifier text. */
const LEGACY_RANGE = /\s*\((?:[^\d()\s]+)-(?:[^\d()\s]+)\)/;

function cleanSuffix(line) {
  const m = /\s\((implicit|rune|enchant|desecrated|crafted|fractured)\)$/i.exec(line);
  if (!m) return { text: line };
  const k = m[1].toLowerCase();
  return { text: line.slice(0, m.index), kind: k === 'crafted' || k === 'fractured' ? 'explicit' : (k) };
}

export function parseItem(raw) {
  const text = raw.replace(/\r/g, '').trim();
  if (!/^Item Class: /m.test(text)) return null;
  const sections = text.split('\n').reduce (
    (acc, line) => {
      if (SEP.test(line.trim())) acc.push([]);
      else acc[acc.length - 1].push(line.trim());
      return acc;
    },
    [[]],
  ).filter((s) => s.length);

  const head = sections[0] ?? [];
  const get = (k) => head.find((l) => l.startsWith(k + ': '))?.slice(k.length + 2) ?? '';
  const names = head.filter((l) => !/^(Item Class|Rarity): /.test(l));
  const item = {
    itemClass: get('Item Class'),
    rarity: get('Rarity'),
    name: names[0] ?? '',
    base: names[1] ?? '',
    attrs: [],
    properties: [],
    mods: [],
    corrupted: false,
    twiceCorrupted: false,
    sanctified: false,
    unidentified: false,
    mirrored: false,
    foil: false,
    advanced: false,
    prefixes: 0,
    suffixes: 0,
    maxAffixes: 0,
  };

  let afterItemLevel = false;
  for (const sec of sections.slice(1)) {
    const first = sec[0];
    if (sec.length === 1 && /^(Corrupted|Twice Corrupted|Unidentified|Mirrored|Sanctified|Foil Unique)$/.test(first)) {
      if (first === 'Corrupted') item.corrupted = true;
      if (first === 'Twice Corrupted') item.corrupted = item.twiceCorrupted = true;
      if (first === 'Unidentified') item.unidentified = true;
      if (first === 'Mirrored') item.mirrored = true;
      if (first === 'Sanctified') item.sanctified = true;
      if (first === 'Foil Unique') item.foil = true;
      continue;
    }
    if (first.startsWith('Item Level: ')) {
      item.itemLevel = parseInt(first.slice(12), 10);
      afterItemLevel = true;
      continue;
    }
    if (first === 'Requirements:' || first.startsWith('Requires ')) {
      for (const l of sec.slice(1)) {
        const m = /^(Level|Str|Dex|Int|Strength|Dexterity|Intelligence): (\d+)/.exec(l);
        if (!m) continue;
        if (m[1] === 'Level') item.levelReq = Number(m[2]);
        else item.attrs.push({ label: m[1].slice(0, 3), value: m[2] });
      }
      continue;
    }
    // PoE2 single line format: "Requires: Level 55, 30 Str, 20 Int"
    if (first.startsWith('Requires: ')) {
      for (const part of first.slice(10).split(',')) {
        const lv = /Level (\d+)/.exec(part);
        const at = /(\d+)\s+(Str|Dex|Int)/.exec(part);
        if (lv) item.levelReq = Number(lv[1]);
        else if (at) item.attrs.push({ label: at[2], value: at[1] });
      }
      continue;
    }
    if (first.startsWith('Sockets: ')) {
      item.sockets = first.slice(9).trim();
      continue;
    }
    if (first.startsWith('Note: ')) continue;

    // Advanced modifiers section (Ctrl+Alt+C)
    if (sec.some((l) => l.startsWith('{'))) {
      item.advanced = true;
      let cur = null;
      for (const l of sec) {
        const en = ENHANCEMENT.exec(l);
        if (en) {
          cur = { kind: 'enchant', origin: /^corruption/i.test(en[1]) ? 'corrupted' : undefined, tags: en[2], lines: [] };
          item.mods.push(cur);
          continue;
        }
        const h = HEADER.exec(l);
        if (h) {
          const { kind, origin } = headerKind(h[1] || '');
          cur = { kind, origin, name: h[2], tier: h[3] ? Number(h[3]) : undefined, tags: h[4], lines: [] };
          item.mods.push(cur);
          continue;
        }
        if (l.startsWith('{') && l.endsWith('}')) {
          // Header in a format we do not know yet: keeps the text from leaking into the previous mod.
          cur = { kind: 'explicit', lines: [] };
          item.mods.push(cur);
          continue;
        }
        if (l.startsWith('(') && l.endsWith(')')) continue; // explanatory game text
        if (!cur) {
          // Modifier line before any header: not discarded.
          cur = { kind: 'explicit', lines: [] };
          item.mods.push(cur);
        }
        const { text: t } = cleanSuffix(l.replace(/\s+—\s+Unscalable Value$/, '').replace(LEGACY_RANGE, ''));
        const { parts, rolls } = parseLine(t);
        const incr = /(\d+(?:\.\d+)?)%\s*Increased/i.exec(cur.tags ?? '');
        if (incr) {
          (cur.baseLines ??= []).push(JSON.parse(JSON.stringify(parts)));
          cur.incr = parseFloat(incr[1]);
        }
        scaleByQuality(parts, cur.tags);
        cur.lines.push(parts);
        if (rolls.length) {
          // Averaged over the lines that have a range only: a fixed line must not pull the roll down (GdE 0.8.4).
          const n = (cur.rollLines ?? 0) + 1;
          cur.roll = ((cur.roll ?? 0) * (n - 1) + rolls.reduce((a, b) => a + b, 0) / rolls.length) / n;
          cur.rollLines = n;
        }
      }
      continue;
    }

    // Properties (before Item Level): "Armour: 120 (augmented)"
    if (!afterItemLevel) {
      for (const l of sec) {
        const m = /^([^:]+):\s*(.+)$/.exec(l);
        if (!m) continue;
        const label = m[1];
        const value = m[2].replace(/\s*\((augmented|unmet)\)/g, '');
        if (label === 'Quality') item.quality = parseInt(value.replace(/[^\d]/g, ''), 10);
        else item.properties.push({ label, value });
      }
      continue;
    }

    // Basic Ctrl+C: modifier lines without a header
    if (sec.every((l) => /\d|\(implicit\)|\(rune\)|\(enchant\)/.test(l))) {
      for (const l of sec) {
        const { text: t, kind } = cleanSuffix(l.replace(LEGACY_RANGE, ''));
        const { parts } = parseLine(t);
        item.mods.push({ kind: kind ?? (item.rarity === 'Unique' ? 'unique' : 'explicit'), lines: [parts] });
      }
    }
  }

  item.prefixes = item.mods.filter((m) => m.kind === 'prefix').length;
  item.suffixes = item.mods.filter((m) => m.kind === 'suffix').length;
  item.maxAffixes = item.rarity === 'Rare' ? 3 : item.rarity === 'Magic' ? 1 : 0;
  if (!item.base && (item.rarity === 'Normal' || item.unidentified)) item.base = singleLineBase(item.name);
  else if (item.rarity === 'Magic' && !item.base) item.base = magicBase(item);
  return item;
}

/**
 * Normal and unidentified items have a single name line, and it is the base. "Superior" (quality) and "Exceptional"
 * only show in the name, not in the base the trade site knows (GdE 0.8.0, like Exiled Exchange 2).
 */
function singleLineBase(name) {
  return String(name ?? '').replace(/^(Superior|Exceptional) /, '').trim();
}

/** A magic item has a single name line ("Prefix Base of Suffix"): strips the affix names. */
function magicBase(item) {
  let base = item.name;
  for (const m of item.mods) {
    if (!m.name) continue;
    if (m.kind === 'prefix' && base.startsWith(m.name + ' ')) base = base.slice(m.name.length + 1);
    if (m.kind === 'suffix' && base.endsWith(' ' + m.name)) base = base.slice(0, -(m.name.length + 1));
  }
  return base.trim();
}

/** Classes whose poe2db page is split by the defense attribute (Body_Armours_str_int etc.). */
const DEFENCE_CLASSES = /^(Body Armours|Helmets|Gloves|Boots|Shields|Tower Shields|Crest Shields|Targes)$/;
/** 1.0 shield classes still live on PoE2DB's Shields_<attr> pages. */
const SHIELD_CLASSES = /^(Tower Shields|Crest Shields|Targes)$/;

/**
 * Classes whose modifiers are listed on the page of each base, and how that base appears in the item name.
 * A magic item copied without modifier headers keeps its affixes in the name, so only the base itself is taken.
 */
const BASE_PAGES = [
  [/^Tablets?$/, /[A-Za-z]+ Tablet\b/],
  [/^Relics?$/, /[A-Za-z]+ Relic\b/],
  [/^Jewels?$/, /(Time-Lost )?\b(Ruby|Emerald|Sapphire|Diamond)\b/],
];

/**
 * poe2db modifier page for the item: "Body_Armours_dex", "Helmets_str_int", "Bows", "Overseer Tablet"...
 * The defense tells the attribute: Armour = str, Evasion = dex, Energy Shield = int.
 */
export function modifiersPage(item) {
  const cls = item.itemClass.trim();
  if (!cls) return '';
  const pattern = BASE_PAGES.find(([c]) => c.test(cls))?.[1];
  // A normal item has no separate base line: its name is the base.
  const base = pattern?.exec(item.base || item.name)?.[0];
  if (base) return base;
  if (!DEFENCE_CLASSES.test(cls)) return cls;
  const has = (re) => item.properties.some((p) => re.test(p.label));
  const attrs = [
    has(/^Armour/i) ? 'str' : '',
    has(/^Evasion/i) ? 'dex' : '',
    has(/^Energy Shield/i) ? 'int' : '',
  ].filter(Boolean);
  const page = SHIELD_CLASSES.test(cls) ? 'Shields' : cls;
  return attrs.length ? page + '_' + attrs.join('_') : page;
}
