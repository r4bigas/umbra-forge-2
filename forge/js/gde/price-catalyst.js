// Catalyst editor of the price check: quality on rings, amulets and jewels scales their modifiers.
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/price/price-catalyst.ts); TypeScript types stripped.
import { scaleParts } from './item-parser.js';

/**
 * Catalyst types (as in Exiled Exchange 2): each one increases the modifiers with its tags.
 * `normal` and `refined` are the item ids on the trade site (rings and amulets use the normal one; jewels, the refined one).
 */

export const CATALYSTS = [
  { id: 'life', tags: ['Life'], normal: 'flesh-catalyst', refined: 'refined-flesh-catalyst' },
  { id: 'mana', tags: ['Mana'], normal: 'neural-catalyst', refined: 'refined-neural-catalyst' },
  { id: 'defences', tags: ['Armour', 'Evasion', 'Energy Shield'], normal: 'carapace-catalyst', refined: 'refined-carapace-catalyst' },
  { id: 'physical', tags: ['Physical'], normal: 'uul-netols-catalyst', refined: 'refined-uul-netols-catalyst' },
  { id: 'fire', tags: ['Fire'], normal: 'xophs-catalyst', refined: 'refined-xophs-catalyst' },
  { id: 'cold', tags: ['Cold'], normal: 'tuls-catalyst', refined: 'refined-tuls-catalyst' },
  { id: 'lightning', tags: ['Lightning'], normal: 'eshs-catalyst', refined: 'refined-eshs-catalyst' },
  { id: 'chaos', tags: ['Chaos'], normal: 'chayulas-catalyst', refined: 'refined-chayulas-catalyst' },
  { id: 'attack', tags: ['Attack'], normal: 'reaver-catalyst', refined: 'refined-reaver-catalyst' },
  { id: 'caster', tags: ['Caster'], normal: 'sibilant-catalyst', refined: 'refined-sibilant-catalyst' },
  { id: 'speed', tags: ['Speed'], normal: 'skittering-catalyst', refined: 'refined-skittering-catalyst' },
  { id: 'attribute', tags: ['Attribute'], normal: 'adaptive-catalyst', refined: 'refined-adaptive-catalyst' },
  { id: 'minion', tags: ['Minion'], normal: 'necrotic-catalyst', refined: 'refined-necrotic-catalyst' },
];

/** Quality amounts the editor offers (jewels only 0 or 20). */
export function catalystAmounts(itemClass) {
  return itemClass === 'Jewels' ? [0, 20] : [0, 20, 30, 40, 50];
}

/** The item accepts a catalyst (EE2): ring, amulet or jewel, not unique and still modifiable. */
export function canCatalyst(item) {
  return /^(Rings|Amulets|Jewels)$/.test(item.itemClass) && item.rarity !== 'Unique' && item.rarity !== 'Normal' && !item.corrupted && !item.mirrored && !item.sanctified && !item.unidentified;
}

/** Tags of the modifier header ("Damage, Fire — 40% Increased" → ["Damage", "Fire"]). */
function tagsOf(mod) {
  return new Set(
    (mod.tags ?? '')
      .split(/[,—]/)
      .map((t) => t.trim())
      .filter((t) => t && !/%\s*Increased/i.test(t)),
  );
}

/**
 * Simulates another catalyst on the item (like the Exiled Exchange 2 quality editor): removes the current catalyst bonus
 * (back to the base value) and applies `amount`% to the modifiers that have one of the tags of the chosen type.
 * A null `type` or `amount` 0 leaves the item without a bonus.
 */
export function applyCatalyst(item, type, amount) {
  const out = JSON.parse(JSON.stringify(item));
  const wanted = new Set(type?.tags ?? []);
  for (const mod of out.mods) {
    const base = JSON.parse(JSON.stringify(mod.baseLines ?? mod.lines));
    const hit = amount > 0 && [...tagsOf(mod)].some((t) => wanted.has(t));
    if (hit) for (const parts of base) scaleParts(parts, amount);
    mod.lines = base;
    mod.incr = hit ? amount : 0;
  }
  out.quality = amount > 0 ? amount : undefined;
  return out;
}
