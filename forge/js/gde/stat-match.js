// Ways an item line can be written on the trade site: numbers as "#", fixed numbers kept, and the game's alternate wordings.
// Ported from Guia do Exilado 0.8.4 (MIT: renderer/src/web/price-check/trade/stat-match.ts).

const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
// Like EE2: up to 4 numbers try every mix of "#" and fixed ("per 10 Strength", "for 60 seconds").
const MAX_FIXED_NUMBERS = 4;

// The site only lists "increased"/"more"; the game writes "reduced"/"less" with the value turned positive.
const NEGATED = [
  [/\breduced\b/i, 'increased'],
  [/\bless\b/i, 'more'],
];

/** Key of a trade site stat text ("+#% to Fire Resistance" -> "#% to fire resistance"). */
export const tradeKey = (t) => t.replace(/\+#/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Site id of a key in the stat index (key -> type -> {id, text}), preferring the types in order.
 * The site has "Has # Charm Slot" in singular; the item has "Has 2 Charm Slots": if not found, tries each word in singular.
 */
export function findStat(index, key, types) {
  const words = key.split(' ');
  const tries = [key];
  words.forEach((w, i) => {
    if (w.length > 3 && w.endsWith('s') && !w.includes('#')) tries.push([...words.slice(0, i), w.slice(0, -1), ...words.slice(i + 1)].join(' '));
  });
  for (const k of tries) {
    const m = index.get(k);
    if (!m) continue;
    for (const t of types) {
      const hit = m.get(t);
      if (hit) return { ...hit, type: t };
    }
  }
  return null;
}

function wordings(text) {
  const out = [{ text, negate: false }];
  for (const [from, to] of NEGATED) if (from.test(text)) out.push({ text: text.replace(from, to), negate: true });
  // "Bow Attacks fire an additional Arrow" is "Bow Attacks fire # additional Arrows" with 1.
  const one = /\ban additional (\w+)/i;
  if (one.test(text)) {
    out.push({ text: text.replace(one, '1 additional $1s'), negate: false });
    out.push({ text: text.replace(one, '1 additional $1'), negate: false });
  }
  return out;
}

function bits(n) {
  let c = 0;
  for (let x = n; x; x >>= 1) c += x & 1;
  return c;
}

function placeholders(text, negate) {
  const nums = [...text.matchAll(NUMBER)].map((m) => m[0]);
  const sign = negate ? -1 : 1;
  const masks = nums.length && nums.length <= MAX_FIXED_NUMBERS ? 2 ** nums.length : 1;
  const order = [...Array(masks).keys()].sort((a, b) => bits(a) - bits(b));
  return order.map((fixed) => {
    const values = [];
    let i = -1;
    const key = text.replace(NUMBER, (n) => {
      i++;
      if (fixed & (1 << i)) return n.replace(/^\+/, '');
      values.push(sign * parseFloat(n));
      return '#';
    });
    return { key: tradeKey(key), values };
  });
}

/** First every wording with all numbers as "#", then with fewer "#" (fixed numbers kept). */
export function statCandidates(text) {
  const all = wordings(text).map((w) => placeholders(w.text, w.negate));
  const seen = new Set();
  const out = [];
  const longest = Math.max(...all.map((l) => l.length));
  for (let step = 0; step < longest; step++) {
    for (const list of all) {
      const c = list[step];
      if (c && !seen.has(c.key)) {
        seen.add(c.key);
        out.push(c);
      }
    }
  }
  return out;
}
