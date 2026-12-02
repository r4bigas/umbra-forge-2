// Extraction value: runes and soul cores socketed in an item (is it worth buying it for them?).
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/price/price-extraction.ts); TypeScript types stripped.
import { augCategoryOf } from './price-build.js';
import { normalizeStat } from './price-data.js';

/** A rune (or soul core) socketed on the item and how many times it appears. */

/**
 * Finds which runes are socketed on the item (like the "Σ" of Exiled Exchange 2): each "(rune)" line of the item is compared with the
 * effects of the known runes for the equipment type. Two equal runes show up summed ("+18" instead of "+9" twice),
 * so the line value may be an integer multiple of the rune value.
 */
export function socketedAugments(item, augments) {
  const cat = augCategoryOf(item.itemClass);
  if (!cat) return [];
  const pool = augments.filter((a) => (a.kind === 'rune' || a.kind === 'soulcore') && a.effects.some((e) => e.cats.includes(cat)));
  const found = new Map ();
  for (const mod of item.mods) {
    if (mod.kind !== 'rune') continue;
    for (const parts of mod.lines) {
      const text = parts.map((p) => p.text ?? p.shown ?? '').join('');
      const { key, values } = normalizeStat(text);
      let best = null;
      for (const a of pool) {
        const effs = a.effects.filter((e) => e.cats.includes(cat));
        for (const e of effs) {
          // The data has ranges (min, max): only the first numbers, one per "#" of the text, count.
          const ev = e.values.slice(0, (e.text.match(/#/g) ?? []).length);
          if (normalizeStat(e.text).key !== key || ev.length !== values.length) continue;
          // How many equal runes explain the line value (1 = one rune).
          const k = ev.length ? Math.round(values[0] / (ev[0] || 1)) : 1;
          if (k < 1 || k > 6 || ev.some((v, i) => Math.abs(v * k - values[i]) > 0.01)) continue;
          if (!best || k < best.k) best = { aug: a, k, effects: effs.length };
        }
      }
      if (!best) continue;
      const cur = found.get(best.aug.name) ?? { lines: 0, effects: best.effects };
      cur.lines += best.k;
      found.set(best.aug.name, cur);
    }
  }
  // A core with several effects produces several lines: the number of runes is lines ÷ effects.
  return [...found.entries()].map(([name, v]) => ({ name, count: Math.max(1, Math.round(v.lines / v.effects)) }));
}
