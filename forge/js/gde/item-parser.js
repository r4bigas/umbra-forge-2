// Item text the game puts on the clipboard, ported from Guia do Exilado (MIT: src/app/core/item-parser.ts).
// Ctrl+C: basic text (no tiers). Ctrl+Alt+C: advanced text with { Prefix Modifier "Name" (Tier: N) — Tags } headers and
// 45(40-49) ranges. The game client is assumed to be in English (as GdE).
//
// parseItem(raw) -> { itemClass, rarity, name, base, itemLevel, quality, levelReq, attrs, properties, sockets, mods,
//   corrupted, twiceCorrupted, sanctified, foil, unidentified, mirrored, advanced, prefixes, suffixes, maxAffixes } | null
// mods: [{ kind, origin, name, tier, tags, lines: [[{ text } | { value, min, max, shown }]], roll, baseLines, incr }]
// GdE 0.6.6 additions: Twice Corrupted / Sanctified / Foil Unique, { Corruption Enhancement } headers as enchants,
// modifiers scaled by "— N% Increased" quality (as the game shows them), the Mage's Legacy colour range dropped, and
// the poe2db page of tablets, relics and jewels.

const SEP = /^-{8}$/;
/** Header of a modifier in Ctrl+Alt+C, in any combination ({ Crafted Suffix Modifier "of X" }, { Implicit Modifier — Charm }...). */
const HEADER = /^\{\s*([A-Za-z ]*?)\s*Modifier(?:\s+"([^"]+)")?(?:\s*\((?:Tier|Rank):\s*(\d+)\))?(?:\s*—\s*(.+?))?\s*\}$/i;

function headerKind(words) {
  const w = words.toLowerCase();
  const origin = /crafted|master/.test(w) ? 'crafted' : /desecrated/.test(w) ? 'desecrated' : /fractured/.test(w) ? 'fractured' : /essence/.test(w) ? 'essence' : /corrupted/.test(w) ? 'corrupted' : null;
  const kind = /prefix/.test(w) ? 'prefix' : /suffix/.test(w) ? 'suffix' : /implicit/.test(w) ? 'implicit' : /unique/.test(w) ? 'unique' : /rune/.test(w) ? 'rune' : /enchant/.test(w) ? 'enchant' : origin === 'desecrated' ? 'desecrated' : 'explicit';
  return { kind, origin };
}
/** Header without "Modifier": { Corruption Enhancement — Life } and { Enhancement }; enchants on the trade site. */
const ENHANCEMENT = /^\{\s*(Corruption Enhancement|Enhancement)\s*(?:—\s*(.+?))?\s*\}$/i;
/** "Legacy of Silver(Amethyst-Topaz)": the colour range of the Mage's Legacy is not part of the modifier text. */
const LEGACY_RANGE = /\s*\((?:[^\d()\s]+)-(?:[^\d()\s]+)\)/;

/**
 * Quality that increases modifiers ("Caster Modifiers +40%"): Ctrl+Alt+C gives the value BEFORE the bonus and marks
 * the header "— 40% Increased"; the game and the trade site show it after the bonus (28 -> 39, +3 -> +4).
 */
export function scaleParts(parts, pct) {
  const k = 1 + pct / 100;
  const scale = (v, dp) => { const f = 10 ** dp; return Math.round(v * k * f) / f; };
  if (!parts.some((x) => x.value !== undefined)) {
    for (const p of parts) {
      if (p.text === undefined) continue;
      p.text = p.text.replace(/\d+(?:\.\d+)?/g, (n) => String(scale(parseFloat(n), (/\.(\d+)/.exec(n)?.[1] ?? '').length)));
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

const RANGE = /([+-]?\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g;

function parseLine(line) {
  const parts = [];
  const rolls = [];
  let last = 0;
  for (const m of line.matchAll(RANGE)) {
    if (m.index > last) parts.push({ text: line.slice(last, m.index) });
    const value = parseFloat(m[1]);
    const min = parseFloat(m[2]);
    const max = parseFloat(m[3]);
    parts.push({ value, min, max, shown: m[1] });
    if (max !== min) rolls.push(Math.max(0, Math.min(1, (Math.abs(value) - Math.abs(min)) / (Math.abs(max) - Math.abs(min)))));
    last = m.index + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  return { parts, rolls };
}

function cleanSuffix(line) {
  const m = /\s\((implicit|rune|enchant|desecrated|crafted|fractured)\)$/i.exec(line);
  if (!m) return { text: line };
  const k = m[1].toLowerCase();
  return { text: line.slice(0, m.index), kind: k === 'crafted' || k === 'fractured' ? 'explicit' : k };
}

export function parseItem(raw) {
  const text = String(raw ?? '').replace(/\r/g, '').trim();
  if (!/^Item Class: /m.test(text)) return null;
  const sections = text.split('\n').reduce((acc, line) => {
    if (SEP.test(line.trim())) acc.push([]);
    else acc[acc.length - 1].push(line.trim());
    return acc;
  }, [[]]).filter((s) => s.length);
  const head = sections[0] ?? [];
  const get = (k) => head.find((l) => l.startsWith(k + ': '))?.slice(k.length + 2) ?? '';
  const names = head.filter((l) => !/^(Item Class|Rarity): /.test(l));
  const item = { itemClass: get('Item Class'), rarity: get('Rarity'), name: names[0] ?? '', base: names[1] ?? '', attrs: [], properties: [], mods: [], corrupted: false, twiceCorrupted: false, sanctified: false, foil: false, unidentified: false, mirrored: false, advanced: false, prefixes: 0, suffixes: 0, maxAffixes: 0 };

  let afterItemLevel = false;
  for (const sec of sections.slice(1)) {
    const first = sec[0];
    if (sec.length === 1 && /^(Corrupted|Twice Corrupted|Unidentified|Mirrored|Sanctified|Foil Unique)$/.test(first)) {
      if (first === 'Corrupted') item.corrupted = true;
      if (first === 'Twice Corrupted') item.corrupted = item.twiceCorrupted = true;
      if (first === 'Sanctified') item.sanctified = true;
      if (first === 'Foil Unique') item.foil = true;
      if (first === 'Unidentified') item.unidentified = true;
      if (first === 'Mirrored') item.mirrored = true;
      continue;
    }
    if (first.startsWith('Item Level: ')) { item.itemLevel = parseInt(first.slice(12), 10); afterItemLevel = true; continue; }
    if (first === 'Requirements:' || first.startsWith('Requires ')) {
      for (const l of sec.slice(1)) {
        const m = /^(Level|Str|Dex|Int|Strength|Dexterity|Intelligence): (\d+)/.exec(l);
        if (!m) continue;
        if (m[1] === 'Level') item.levelReq = Number(m[2]);
        else item.attrs.push({ label: m[1].slice(0, 3), value: m[2] });
      }
      continue;
    }
    // PoE2 one-line format: "Requires: Level 55, 30 Str, 20 Int"
    if (first.startsWith('Requires: ')) {
      for (const part of first.slice(10).split(',')) {
        const lv = /Level (\d+)/.exec(part);
        const at = /(\d+)\s+(Str|Dex|Int)/.exec(part);
        if (lv) item.levelReq = Number(lv[1]);
        else if (at) item.attrs.push({ label: at[2], value: at[1] });
      }
      continue;
    }
    if (first.startsWith('Sockets: ')) { item.sockets = first.slice(9).trim(); continue; }
    if (first.startsWith('Note: ')) continue;

    // advanced modifier section (Ctrl+Alt+C)
    if (sec.some((l) => l.startsWith('{'))) {
      item.advanced = true;
      let cur = null;
      for (const l of sec) {
        const h = HEADER.exec(l);
        if (h) {
          const { kind, origin } = headerKind(h[1] || '');
          cur = { kind, origin, name: h[2], tier: h[3] ? Number(h[3]) : undefined, tags: h[4], lines: [] };
          item.mods.push(cur);
          continue;
        }
        const en = ENHANCEMENT.exec(l);
        if (en) {
          cur = { kind: 'enchant', origin: /^corruption/i.test(en[1]) ? 'corrupted' : undefined, tags: en[2], lines: [] };
          item.mods.push(cur);
          continue;
        }
        if (l.startsWith('{') && l.endsWith('}')) { cur = { kind: 'explicit', lines: [] }; item.mods.push(cur); continue; } // unknown header: keep its text apart
        if (l.startsWith('(') && l.endsWith(')')) continue; // game reminder text
        if (!cur) { cur = { kind: 'explicit', lines: [] }; item.mods.push(cur); }
        const { text: t } = cleanSuffix(l.replace(/\s+—\s+Unscalable Value$/, '').replace(LEGACY_RANGE, ''));
        const { parts, rolls } = parseLine(t);
        const incr = /(\d+(?:\.\d+)?)%\s*Increased/i.exec(cur.tags ?? '');
        if (incr) {
          (cur.baseLines ??= []).push(JSON.parse(JSON.stringify(parts)));
          cur.incr = parseFloat(incr[1]);
          scaleParts(parts, cur.incr);
        }
        cur.lines.push(parts);
        if (rolls.length) cur.roll = ((cur.roll ?? 0) * (cur.lines.length - 1) + rolls.reduce((a, b) => a + b, 0) / rolls.length) / cur.lines.length;
      }
      continue;
    }

    // properties (before Item Level): "Armour: 120 (augmented)"
    if (!afterItemLevel) {
      for (const l of sec) {
        const m = /^([^:]+):\s*(.+)$/.exec(l);
        if (!m) continue;
        const value = m[2].replace(/\s*\((augmented|unmet)\)/g, '');
        if (m[1] === 'Quality') item.quality = parseInt(value.replace(/[^\d]/g, ''), 10);
        else item.properties.push({ label: m[1], value });
      }
      continue;
    }

    // basic Ctrl+C: modifier lines without headers
    if (sec.every((l) => /\d|\(implicit\)|\(rune\)|\(enchant\)/.test(l))) {
      for (const l of sec) {
        const { text: t, kind } = cleanSuffix(l.replace(LEGACY_RANGE, ''));
        item.mods.push({ kind: kind ?? (item.rarity === 'Unique' ? 'unique' : 'explicit'), lines: [parseLine(t).parts] });
      }
    }
  }
  item.prefixes = item.mods.filter((m) => m.kind === 'prefix').length;
  item.suffixes = item.mods.filter((m) => m.kind === 'suffix').length;
  item.maxAffixes = item.rarity === 'Rare' ? 3 : item.rarity === 'Magic' ? 1 : 0;
  if (item.rarity === 'Magic' && !item.base) item.base = magicBase(item);
  return item;
}

/** A magic item has one name line ("Prefix Base of Suffix"): drop the affix names. */
function magicBase(item) {
  let base = item.name;
  for (const m of item.mods) {
    if (!m.name) continue;
    if (m.kind === 'prefix' && base.startsWith(m.name + ' ')) base = base.slice(m.name.length + 1);
    if (m.kind === 'suffix' && base.endsWith(' ' + m.name)) base = base.slice(0, -(m.name.length + 1));
  }
  return base.trim();
}

const DEFENCE_CLASSES = /^(Body Armours|Helmets|Gloves|Boots|Shields)$/;
/** Classes whose modifiers are on each base's own page, and how the base shows in the name (GdE 0.6.6). */
const BASE_PAGES = [
  [/^Tablets?$/, /[A-Za-z]+ Tablet\b/],
  [/^Relics?$/, /[A-Za-z]+ Relic\b/],
  [/^Jewels?$/, /(Time-Lost )?\b(Ruby|Emerald|Sapphire|Diamond)\b/],
];
/** poe2db modifiers page of the item: "Body_Armours_dex", "Helmets_str_int", "Bows", "Overseer Tablet"... */
export function modifiersPage(item) {
  const cls = item.itemClass.trim();
  if (!cls) return '';
  const pattern = BASE_PAGES.find(([c]) => c.test(cls))?.[1];
  const base = pattern?.exec(item.base || item.name)?.[0];
  if (base) return base;
  if (!DEFENCE_CLASSES.test(cls)) return cls;
  const has = (re) => item.properties.some((p) => re.test(p.label));
  const attrs = [has(/^Armour/i) ? 'str' : '', has(/^Evasion/i) ? 'dex' : '', has(/^Energy Shield/i) ? 'int' : ''].filter(Boolean);
  return attrs.length ? cls + '_' + attrs.join('_') : cls;
}
