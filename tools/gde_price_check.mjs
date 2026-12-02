// Price check logic (forge/js/gde/item-parser.js and price-core.js, ported from Guia do Exilado): item text parsing
// (Ctrl+C and Ctrl+Alt+C), plan building against a small fake of the trade site's data, and the request bodies.
import assert from 'node:assert/strict';
import { parseItem, modifiersPage } from '../forge/js/gde/item-parser.js';
import * as P from '../forge/js/gde/price-core.js';

const RARE_ADV = `Item Class: Helmets
Rarity: Rare
Grim Visor
Expert Leather Cap
--------
Quality: +20% (augmented)
Evasion Rating: 412 (augmented)
--------
Requires: Level 65, 79 Dex
--------
Sockets: S S
--------
Item Level: 81
--------
{ Implicit Modifier }
+12% to Chaos Resistance (implicit)
--------
{ Prefix Modifier "Sprinter's" (Tier: 2) — Life }
+85(80-89) to maximum Life
{ Prefix Modifier "Agile" (Tier: 3) — Defences }
42(39-50)% increased Evasion Rating
{ Suffix Modifier "of the Kiln" (Tier: 1) — Elemental, Fire, Resistance }
+44(41-45)% to Fire Resistance
{ Crafted Suffix Modifier "of the Ice" (Tier: 4) — Elemental, Cold, Resistance }
+30(26-30)% to Cold Resistance
(Resistances are reduced in later difficulties)
{ Suffix Modifier "of Mystery" }
Some unknown future line 7
--------
Corrupted`;

const it = parseItem(RARE_ADV);
assert.ok(it, 'parsed');
assert.equal(it.itemClass, 'Helmets'); assert.equal(it.rarity, 'Rare');
assert.equal(it.name, 'Grim Visor'); assert.equal(it.base, 'Expert Leather Cap');
assert.equal(it.quality, 20); assert.equal(it.itemLevel, 81); assert.equal(it.levelReq, 65);
assert.deepEqual(it.attrs, [{ label: 'Dex', value: '79' }]);
assert.equal(it.sockets, 'S S');
assert.equal(it.corrupted, true); assert.equal(it.advanced, true);
assert.equal(it.prefixes, 2); assert.equal(it.suffixes, 3); assert.equal(it.maxAffixes, 3);
const life = it.mods.find((m) => m.name === "Sprinter's");
assert.equal(life.tier, 2); assert.equal(life.tags, 'Life');
assert.deepEqual(life.lines[0][0], { value: 85, min: 80, max: 89, shown: '+85' });
assert.ok(life.roll > 0.5 && life.roll < 0.6, 'roll quality inside the range');
assert.equal(it.mods.find((m) => m.name === 'of the Ice').origin, 'crafted');
assert.equal(it.mods.find((m) => m.kind === 'implicit').lines[0].map((p) => p.text ?? p.shown).join(''), '+12% to Chaos Resistance', '(implicit) suffix dropped');
assert.equal(modifiersPage(it), 'Helmets_dex');
assert.equal(parseItem('hello'), null, 'not an item');

// basic Ctrl+C of a magic item: no headers, base recovered from the name
const magic = parseItem(`Item Class: Rings
Rarity: Magic
Sapphire Ring of the Penguin
--------
Item Level: 30
--------
+20% to Cold Resistance (implicit)
--------
+18% to Cold Resistance`);
assert.equal(magic.advanced, false);
assert.equal(magic.mods.length, 2);
assert.equal(magic.mods[0].kind, 'implicit');
assert.equal(magic.base, 'Sapphire Ring of the Penguin', 'no affix names in basic text: base stays the name');

// ---------------------------------------------------------------- plan against a fake trade data
const data = P.indexTradeData({
  stats: [
    { id: 'explicit', entries: [
      { id: 'explicit.stat_life', text: '# to maximum Life' }, { id: 'explicit.stat_eva', text: '#% increased Evasion Rating' },
      { id: 'explicit.stat_fire', text: '+#% to Fire Resistance' }, { id: 'explicit.stat_cold', text: '+#% to Cold Resistance' },
      { id: 'explicit.stat_chaos', text: '+#% to Chaos Resistance' }] },
    { id: 'implicit', entries: [{ id: 'implicit.stat_chaos', text: '+#% to Chaos Resistance' }] },
    { id: 'crafted', entries: [{ id: 'crafted.stat_cold', text: '+#% to Cold Resistance' }] },
    { id: 'enchant', entries: [{ id: 'enchant.stat_anoint', text: 'Allocates #', option: { options: [{ id: 42, text: 'Heart of Flame' }] } }] },
  ],
  items: [{ entries: [{ name: 'Starkonja\'s Head', type: 'Expert Leather Cap', flags: { unique: true } }, { name: 'Other', type: 'Expert Leather Cap', flags: { unique: true } }] }],
  static: [{ id: 'Currency', label: 'Currency', entries: [{ id: 'exalted', text: 'Exalted Orb', image: '/i/ex.png' }, { id: 'divine', text: 'Divine Orb' }] }],
});
assert.deepEqual(P.normalizeStat('+85 to maximum Life'), { key: '# to maximum life', values: [85] });
assert.equal(data.statId('# to maximum life', ['explicit']).id, 'explicit.stat_life');
assert.equal(data.optionStat('Allocates Heart of Flame', ['enchant']).option, 42);
assert.deepEqual(data.uniquesOf('expert leather cap'), ["Starkonja's Head", 'Other']);
assert.equal(data.currency('exalted orb').image, 'https://web.poecdn.com/i/ex.png');

const plan = P.buildPlan(it, data, 10);
assert.equal(plan.mode, 'search');
assert.equal(plan.category, 'armour.helmet');
assert.equal(plan.canToggleBase, true);
assert.equal(plan.filters.corrupted, 'yes');
assert.equal(plan.filters.sockets.min, 2);
assert.equal(plan.sockets.empty, 2);
assert.equal(plan.augCategory, 'Helmet');
const pseudo = plan.stats.filter((s) => s.tag === 'pseudo');
assert.deepEqual(pseudo.map((s) => [s.tradeId, s.value, s.enabled]), [
  ['pseudo.pseudo_total_elemental_resistance', 74, true], ['pseudo.pseudo_total_chaos_resistance', 12, true], ['pseudo.pseudo_total_life', 85, true],
]);
const lifeStat = plan.stats.find((s) => s.key === '# to maximum life');
assert.equal(lifeStat.hidden, true, 'summed into a pseudo: hidden');
assert.equal(lifeStat.min, 84, 'min = value - 10% of the tier range (85 - 0.9 -> 84), floored at the tier min');
assert.equal(plan.stats.find((s) => s.key === '#% to cold resistance').tag, 'crafted', 'crafted mod matched as crafted');
const ev = plan.stats.find((s) => s.propKey === 'ev');
assert.equal(ev.enabled, true, 'single defence: on');
assert.deepEqual(plan.unmatched, ['Some unknown future line 7']);

// quality editor: 412 evasion at 20% quality with 42% increased -> at 0%
const q0 = P.applyQuality(plan, it, 0, 10);
assert.equal(q0.stats.find((s) => s.propKey === 'ev').value, 412 * (142 / 162));
assert.equal(q0.simQuality, 0);
assert.equal(P.applyQuality(plan, it, 20, 10).simQuality, null, 'same quality: no simulation');

// search body
const body = P.buildSearchQuery(plan, 'securable');
assert.equal(body.query.status.option, 'securable');
assert.deepEqual(body.query.filters.type_filters.filters.category, { option: 'armour.helmet' });
assert.deepEqual(body.query.filters.misc_filters.filters.corrupted, { option: 'true' });
assert.equal(body.query.filters.misc_filters.filters.sanctified, undefined, 'corrupted: no sanctified filter');
assert.deepEqual(body.query.filters.trade_filters.filters.collapse, { option: 'true' });
assert.deepEqual(body.query.stats[0].filters.map((f) => f.id), ['pseudo.pseudo_total_elemental_resistance', 'pseudo.pseudo_total_chaos_resistance', 'pseudo.pseudo_total_life']);
assert.deepEqual(body.query.filters.equipment_filters.filters.ev, { min: 370 });
assert.deepEqual(body.sort, { price: 'asc' });
plan.filters.byBase = true;
assert.equal(P.buildSearchQuery(plan, 'online').query.type, 'Expert Leather Cap');

// currency stack -> exchange market
const stack = parseItem(`Item Class: Stackable Currency
Rarity: Currency
Exalted Orb
--------
Stack Size: 7/20
--------
Augments a Rare item with a new random modifier`);
const bp = P.buildPlan(stack, data, 10);
assert.equal(bp.mode, 'bulk'); assert.equal(bp.bulk.id, 'exalted'); assert.equal(bp.bulk.stack, 7);
assert.deepEqual(P.buildExchangeQuery('exalted', ['divine', 'chaos'], 'securable'), { engine: 'new', query: { status: { option: 'online' }, have: ['divine', 'chaos'], want: ['exalted'] }, sort: { have: 'asc' } });

// unidentified unique -> base search + candidates
const unid = parseItem(`Item Class: Helmets
Rarity: Unique
Expert Leather Cap
--------
Evasion Rating: 200
--------
Item Level: 70
--------
Unidentified`);
const up = P.buildPlan(unid, data, 10);
assert.equal(up.reason, 'unidentified'); assert.equal(up.filters.byBase, true);
assert.deepEqual(up.candidates, ["Starkonja's Head", 'Other']);

// gem and waystone
const gem = P.buildPlan(parseItem(`Item Class: Skill Gems
Rarity: Gem
Fireball
--------
Level: 18
Quality: +15%
--------
Corrupted`), data, 10);
assert.equal(gem.gem, 'Fireball'); assert.equal(gem.gemLevel, 18);
assert.equal(gem.filters.gemLevel.enabled, true); assert.equal(gem.filters.quality.enabled, true); assert.equal(gem.filters.corrupted, 'yes');
const way = P.buildPlan(parseItem(`Item Class: Waystones
Rarity: Rare
Haunted Ground
Waystone (Tier 15)
--------
Waystone Tier: 15
Item Rarity: +52% (augmented)
Monster Rarity: +30% (augmented)
--------
Item Level: 79`), data, 10);
assert.equal(way.isWaystone, true); assert.equal(way.title, 'Waystone (Tier 15)');
assert.deepEqual(way.filters.tier, { enabled: true, min: 15, max: 15 });
assert.deepEqual(way.stats.map((s) => [s.propKey, s.enabled]), [['map_iir', true], ['map_rare_monsters', true]]);
assert.equal(way.filters.corrupted, 'any');
assert.equal(P.buildPlan(parseItem(`Item Class: Strange Things
Rarity: Rare
X
Y
--------
Item Level: 1`), data, 10).mode, 'unsupported');

// helpers
assert.deepEqual(P.withRange(100, 10), { min: 90, max: null });
assert.deepEqual(P.withRange(-20, 10), { min: -22, max: null });
assert.deepEqual(P.withRange(45, 10, { lo: 41, hi: 45 }), { min: 44, max: null });
const est = P.estimate({ mode: 'search', rarity: 'Rare' }, [3, 1, 2, null, 5], 30);
assert.deepEqual([est.low, est.mid, est.high, est.level], [1, 3, 5, 'mid']);
assert.equal(P.estimate({ mode: 'search', rarity: 'Unique' }, [1, 2], 30), null);
assert.deepEqual(P.groupRows([{ account: 'a', currency: 'ex', amount: 1 }, { account: 'a', currency: 'ex', amount: 1 }, { account: 'b', currency: 'ex', amount: 1 }]).map((r) => r.count), [2, 1]);
assert.equal(P.cleanMarkup('[Resistances|Fire Resistance] and [Armour]'), 'Fire Resistance and Armour');
const tip = P.toTip({ name: 'Grim Visor', typeLine: 'Expert Leather Cap', frameType: 2, ilvl: 81, explicitMods: ['+85 to maximum [Life]'], corrupted: true, icon: 'https://evil.example/x.png' });
assert.equal(tip.rarity, 'rare'); assert.equal(tip.icon, '', 'icons only from the GGG CDN');
assert.deepEqual(tip.title, ['Grim Visor', 'Expert Leather Cap']);
assert.equal(tip.sections.find((s) => s[0].kind === 'explicit')[0].text, '+85 to maximum Life');

// GdE 0.6.6 parser additions: Twice Corrupted, corruption enhancement (enchant), quality-scaled mods, Mage's Legacy range
{
  const tc = parseItem(`Item Class: Rings
Rarity: Rare
Grim Band
Ruby Ring
--------
Item Level: 80
--------
{ Corruption Enhancement — Life }
+20(15-25) to maximum Life
--------
{ Prefix Modifier "Hale" (Tier: 1) — Life, 40% Increased }
+50(40-60) to maximum Life
--------
Twice Corrupted`);
  assert.ok(tc.corrupted && tc.twiceCorrupted, 'twice corrupted');
  assert.equal(tc.mods[0].kind, 'enchant');
  assert.equal(tc.mods[0].origin, 'corrupted');
  assert.equal(tc.mods[1].incr, 40);
  assert.equal(tc.mods[1].lines[0].find((x) => x.value !== undefined).value, 70, '50 * 1.4 as the game shows it');
  assert.equal(tc.mods[1].baseLines[0].find((x) => x.value !== undefined).value, 50, 'base value kept');
  const q = P.buildSearchQuery(P.buildPlan(tc, data, 10), 'online');
  assert.equal((q.query ?? q).filters.misc_filters?.filters.twice_corrupted?.option, 'true', 'twice_corrupted sent');
  const legacy = parseItem(`Item Class: Jewels
Rarity: Unique
Legacy of Silver
Sapphire
--------
Item Level: 80
--------
Legacy of Silver(Amethyst-Topaz)
10% increased Mana Regeneration Rate`);
  assert.ok(!JSON.stringify(legacy.mods).includes('Amethyst'), 'colour range dropped');
  assert.equal(modifiersPage(legacy), 'Sapphire', 'jewel page is the base');
  assert.equal(modifiersPage({ itemClass: 'Tablets', base: '', name: 'Precursor Tablet of the Hunt', properties: [] }), 'Precursor Tablet');
  const foil = parseItem(`Item Class: Helmets
Rarity: Unique
Goldrim
Felt Cap
--------
Item Level: 80
--------
+30% to all Elemental Resistances
--------
Foil Unique`);
  assert.ok(foil.foil);
}

console.log('gde price check ok');
