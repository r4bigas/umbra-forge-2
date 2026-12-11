// Price check logic (forge/js/gde/item-parser.js, price-build.js, price-data.js, price-tip.js; Guia do Exilado 0.6.6): item text parsing
// (Ctrl+C and Ctrl+Alt+C), plan building against a small fake of the trade site's data, and the request bodies.
import assert from 'node:assert/strict';
import { parseItem, modifiersPage } from '../forge/js/gde/item-parser.js';
import * as B from '../forge/js/gde/price-build.js';
import * as D from '../forge/js/gde/price-data.js';
import * as T from '../forge/js/gde/price-tip.js';
import * as E from '../forge/js/gde/price-estimate.js';
const P = { ...B, ...D, ...T, indexTradeData: D.createPriceData };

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
      { id: 'explicit.stat_eva_local', text: '#% increased Evasion Rating (Local)' },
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
// GdE 0.6.6: corrupted, mirrored and sanctified start at "any"; the player turns a chip on
assert.equal(plan.filters.corrupted, 'any');
assert.equal(plan.filters.sockets.min, 2);
assert.equal(plan.sockets.empty, 2);
assert.equal(plan.augCategory, 'Helmet');
const pseudo = plan.stats.filter((s) => s.tag === 'pseudo' && !s.hidden);
assert.deepEqual(pseudo.map((s) => [s.tradeId, s.value, s.enabled]), [
  ['pseudo.pseudo_total_elemental_resistance', 74, true], ['pseudo.pseudo_total_chaos_resistance', 12, true], ['pseudo.pseudo_total_life', 85, true],
]);
const lifeStat = plan.stats.find((s) => s.key === '# to maximum life');
assert.equal(lifeStat.hidden, true, 'summed into a pseudo: hidden');
assert.equal(lifeStat.min, 76, 'broad search: min = value - 10% (GdE 0.6.6)');
assert.ok(plan.stats.some((s) => s.tradeId === 'pseudo.pseudo_total_fire_resistance' && s.hidden), 'per-element pseudo kept under Hidden');
const cold = plan.stats.find((s) => s.key === '#% to cold resistance');
assert.equal(cold.origin, 'crafted'); assert.equal(cold.alt, 'explicit.stat_cold', 'crafted mod: the normal id as the alternative');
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
assert.equal(body.query.filters.misc_filters?.filters.corrupted, undefined, 'corrupted: any');
assert.deepEqual(body.query.filters.trade_filters.filters.collapse, { option: 'true' });
assert.deepEqual(body.query.stats[0].filters.map((f) => [f.id, f.disabled]), [['pseudo.pseudo_total_elemental_resistance', false], ['pseudo.pseudo_total_chaos_resistance', false], ['pseudo.pseudo_total_life', false], ['explicit.stat_eva', true]],
  'unchecked visible filters stay in the search, disabled (the site link can turn them on, as EE2)');
assert.ok(!B.buildSearchQuery(plan, 'securable', undefined, true).query.stats[0].filters.some((f) => f.disabled), 'simple search (query too complex): no disabled filters');
assert.deepEqual(body.query.filters.equipment_filters.filters.ev, { min: 370 });
// GdE 0.7.0: armour and weapons carry the "(Local)" version of a modifier; the search accepts either
{
  const eva = plan.stats.find((s) => s.tradeId === 'explicit.stat_eva');
  assert.equal(eva.localId, 'explicit.stat_eva_local'); assert.equal(eva.preferLocal, true);
  assert.deepEqual(B.statIds(eva), ['explicit.stat_eva', 'explicit.stat_eva_local']);
  const on = { ...plan, stats: plan.stats.map((s) => (s === eva ? { ...s, enabled: true } : s)) };
  const grp = B.buildSearchQuery(on, 'securable').query.stats.find((g) => g.type === 'count');
  assert.deepEqual(grp?.filters.map((f) => f.id), ['explicit.stat_eva', 'explicit.stat_eva_local'], 'local OR global');
  assert.ok(B.buildSearchQuery(on, 'securable', undefined, true).query.stats[0].filters.some((f) => f.id === 'explicit.stat_eva_local'), 'simple search: the local id on armour');
}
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
assert.equal(up.reason, 'price.r.unidentified'); assert.equal(up.filters.byBase, true);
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
assert.equal(gem.gem, 'Fireball'); assert.equal(gem.subtitleLevel, 18);
// GdE 0.6.6: gem level counts from 19 and quality from 16; corrupted starts at any
assert.equal(gem.filters.gemLevel.enabled, false); assert.equal(gem.filters.gemLevel.min, 18); assert.equal(gem.filters.quality.enabled, false); assert.equal(gem.filters.corrupted, 'any');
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
assert.deepEqual(P.withRange(45, 10, { lo: 41, hi: 45 }), { min: 40, max: null }, 'GdE 0.6.6: the tier range no longer narrows the minimum');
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
  // GdE 0.6.6: twice corrupted items are priced by type (modifiers off); the chips send the filter when the player sets them
  const tcPlan = P.buildPlan(tc, data, 10);
  assert.ok(tcPlan.statsIgnored && !tcPlan.stats.some((x) => x.kind === 'stat' && x.enabled));
  tcPlan.filters = { ...tcPlan.filters, corrupted: 'yes', twiceCorrupted: 'yes' };
  assert.equal(P.buildSearchQuery(tcPlan, 'online').query.filters.misc_filters?.filters.twice_corrupted?.option, 'true', 'twice_corrupted sent');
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

// similar items estimate (price-estimate.js): the ladder of looser searches and the troll guard
{
  const mods = E.similarMods(plan);
  assert.deepEqual(mods.map((m) => m.tradeId), ['pseudo.pseudo_total_elemental_resistance', 'pseudo.pseudo_total_chaos_resistance', 'pseudo.pseudo_total_life', 'explicit.stat_eva'], 'visible pseudo totals and lines');
  assert.ok(E.canEstimate(plan));
  const steps = E.ladder(plan, 'securable');
  assert.equal(steps.length, E.EST_MAX_SEARCHES, 'at most 3 searches');
  assert.ok(steps.every((st, i) => !i || (st.k <= steps[i - 1].k && st.margin > steps[i - 1].margin && st.weight < steps[i - 1].weight)), 'each step looser');
  const q = steps[0].query.query;
  // the checked pseudo (elemental resistance) is a key mod: its own group; the other 3 are optional, all 3 in step 1
  const must = E.mustMods(mods, plan.category).map((m) => m.tradeId);
  assert.deepEqual(must, plan.stats.filter((x) => x.enabled && mods.includes(x)).map((x) => x.tradeId));
  assert.equal(q.stats.length, must.length + 1); assert.ok(q.stats.every((g) => g.type === 'count'));
  assert.equal(q.stats.at(-1).value.min, mods.length - must.length); assert.equal(steps[0].k, mods.length);
  assert.equal(steps[1].k, mods.length - 1, 'step 2: one optional mod may be missing'); assert.equal(steps[1].query.query.stats.length, must.length, 'no optional group left');
  assert.ok(E.keyMod({ text: '+3 to Level of all Spell Skills', tag: 'explicit' }) && E.keyMod({ text: '+30 to Spirit', tag: 'explicit' }));
  assert.ok(E.keyMod({ text: '+90 to maximum Life', tag: 'explicit', tier: 1 }) && !E.keyMod({ text: '+90 to maximum Life', tag: 'explicit', tier: 2 }));
  // key mods per category (our own list): shared ones everywhere, the category's own, at most MAX_AUTO_KEYS kept
  const m = (text, extra) => ({ text, tag: 'explicit', ...extra });
  assert.ok(E.keyMod(m('+1 Suffix Modifier allowed'), 'accessory.ring') && E.keyMod(m('-1 Prefix Modifier allowed'), 'armour.helmet'), 'allowed affixes everywhere');
  assert.ok(E.keyMod(m('30% increased Movement Speed'), 'armour.boots') && !E.keyMod(m('30% increased Movement Speed'), 'armour.helmet'), 'movement speed on boots only');
  assert.ok(E.keyMod(m('150% increased Physical Damage'), 'weapon.twomace') && E.keyMod(m('150% increased Physical Damage'), 'weapon.bow'), 'martial weapons share a list');
  assert.ok(!E.keyMod(m('150% increased Physical Damage'), 'weapon.wand') && E.keyMod(m('90% increased Spell Damage'), 'weapon.wand'), 'casters have their own');
  assert.ok(!E.keyMod(m('+90 to maximum Life'), 'accessory.amulet') && E.keyMod(m('+90 to maximum Life'), 'armour.chest'));
  const amu = [m('+40 to maximum Life'), m('20% increased Rarity of Items found'), m('+3 to Level of all Spell Skills'), m('+1 Suffix Modifier allowed'),
    m('+30 to Spirit'), m('+12 to Strength', { enabled: true })];
  const kept = E.mustMods(amu, 'accessory.amulet').map((x) => x.text);
  assert.deepEqual(kept, ['+3 to Level of all Spell Skills', '+1 Suffix Modifier allowed', '+30 to Spirit', '+12 to Strength'], 'checked mod plus the 3 most valued: skills, spirit, allowed affix; rarity left optional');
  assert.equal(E.mustMods(amu.slice(0, 2), 'accessory.amulet').length, 1, 'rarity alone is a key mod on an amulet');
  assert.equal(E.mustMods([m('+40 to maximum Life', { tier: 1 }), m('+3 to Level of all Spell Skills')], 'accessory.amulet')[0].text, '+40 to maximum Life', 'mods keep their order');
  assert.ok(!q.type && q.filters.type_filters.filters.category && !q.filters.type_filters.filters.ilvl, 'category, not base or ilvl');
  const lifeF = q.stats.flatMap((g) => g.filters).find((x) => x.id === 'pseudo.pseudo_total_life');
  assert.equal(lifeF.value.min, Math.floor(lifeStat.value * 0.85)); assert.equal(lifeF.value.max, undefined);
  assert.ok(steps[2].k >= 2 && steps[0].query.sort.price === 'asc');
  assert.deepEqual(E.ladder(P.buildPlan(magic, data, 10), 'securable'), [], 'magic items are not estimated');
  // troll guard
  const now = Date.UTC(2026, 11, 6), day = 86400000;
  const rows = [1, 1.1, 1.2, 1.3, 1.25, 0.9, 1.15].map((div, i) => ({ id: 'r' + i, div, account: 'a' + i, at: now - day }));
  rows.push({ id: 'troll', div: 0.01, account: 'fix', at: now - day }, { id: 'sky', div: 60, account: 'dream', at: now - day });
  rows.push({ id: 'dup', div: 1.05, account: 'a0', at: now - day }, { id: 'old', div: 1.2, account: 'old', at: now - 40 * day }, { id: 'none', div: null, account: 'n' });
  const c = E.cleanPrices(rows, now);
  assert.deepEqual(c.dropped, { seller: 1, stale: 1, outlier: 2 });
  assert.ok(!c.rows.some((r) => ['troll', 'sky', 'old', 'none'].includes(r.id)) && c.rows.find((r) => r.account === 'a0').div === 1, 'cheapest per seller');
  const sum = E.summarize(c.rows);
  assert.ok(sum.low <= sum.mid && sum.mid <= sum.high && sum.mid > 1 && sum.mid < 1.3, 'median of the clean prices');
  assert.equal(E.summarize(c.rows.slice(0, 2)), null, 'too few');
  // few listings: nothing dropped as stale or outlier
  assert.deepEqual(E.cleanPrices(rows.slice(0, 3), now).dropped, { seller: 0, stale: 0, outlier: 0 });
  // weights: a close match counts more than a loose one
  const w = E.summarize([{ div: 1, weight: 3 }, { div: 1, weight: 3 }, { div: 5, weight: 1 }, { div: 5, weight: 1 }]);
  assert.equal(w.mid, 1);
  // nearest first: the loose step joins only when the close ones are too few
  const close = [1, 2, 3, 4, 5].map((d) => ({ div: d, weight: 2 })), far = [0.1, 0.1, 0.1].map((d) => ({ div: d, weight: 1 }));
  assert.equal(E.nearestRows([...far, ...close]).length, 5);
  assert.equal(E.nearestRows([...far, ...close.slice(0, 2)]).length, 5, 'too few close ones: the loose step joins');
}

// Normal item (GdE 0.8.0): its single name line is the base ("Superior" dropped), no subtitle repeating it, and the
// stat filters start at 0 (100% margin) because the price is the base's
{
  const normal = parseItem(`Item Class: Body Armours
Rarity: Normal
Superior Expert Leather Vest
--------
Quality: +12% (augmented)
Evasion Rating: 600 (augmented)
--------
Item Level: 82`);
  assert.equal(normal.base, 'Expert Leather Vest');
  assert.equal(P.rangePctFor(normal, false), 100);
  assert.equal(P.rangePctFor(normal, true), 100);
  assert.equal(P.rangePctFor({ rarity: 'Rare' }, false), 10);
  assert.equal(P.rangePctFor({ rarity: 'Rare' }, true), 0);
  assert.equal(P.rangePctFor(null, false), 10);
  const np = P.buildPlan(parseItem(`Item Class: Body Armours
Rarity: Normal
Expert Leather Vest
--------
Evasion Rating: 400
--------
Item Level: 82`), data, P.NORMAL_ITEM_RANGE_PCT);
  assert.equal(np.subtitle, '', 'a normal item does not repeat its base as subtitle');
  assert.equal(parseItem(`Item Class: Body Armours
Rarity: Normal
Exceptional Expert Leather Vest
--------
Item Level: 82`).base, 'Expert Leather Vest');
}

// 1.0 shields (GdE 0.8.4): three classes, PoE2DB page still Shields_<attr>, one rune socket; "50(40)" = single base value
{
  const shield = parseItem(['Item Class: Tower Shields', 'Rarity: Rare', 'Doom Guard', 'Ancestral Tower Shield', '--------', 'Armour: 300', '--------', 'Item Level: 82', '--------', '+50(40) to maximum Life', '+30(25-35)% to Fire Resistance'].join('\n'));
  assert.equal(modifiersPage(shield), 'Shields_str');
  const life = shield.mods[0].lines[0].find((p) => p.value !== undefined);
  assert.deepEqual([life.value, life.min, life.max], [50, 40, 40]);
  for (const cls of ['Tower Shields', 'Crest Shields', 'Targes']) assert.equal(B.augCategoryOf(cls), 'Shield', cls);
}
// GdE 0.8.4: same stat on two mods is summed; fixed numbers, "reduced" and "an additional" wordings; Grants Skill; Relics
{
  const d2 = P.indexTradeData({
    stats: [
      { id: 'explicit', entries: [
        { id: 'explicit.stat_life', text: '# to maximum Life' }, { id: 'explicit.stat_ms', text: '#% increased Movement Speed' },
        { id: 'explicit.stat_arrow', text: 'Bow Attacks fire # additional Arrows' },
        { id: 'explicit.stat_per', text: '#% increased Damage per 10 Strength' }] },
      { id: 'fractured', entries: [{ id: 'fractured.stat_life', text: '# to maximum Life' }] },
      { id: 'skill', entries: [{ id: 'skill.stat_skill', text: 'Grants Skill: Level # Ember Fusillade' }] },
      { id: 'sanctum', entries: [{ id: 'sanctum.stat_honour', text: '#% increased Honour restored' }] },
    ],
    items: [], static: [],
  });
  const m = d2.matchStat('10% reduced Movement Speed', ['explicit']);
  assert.equal(m.hit.id, 'explicit.stat_ms');
  assert.deepEqual(m.values, [-10]);
  assert.equal(d2.matchStat('Bow Attacks fire an additional Arrow', ['explicit']).hit.id, 'explicit.stat_arrow');
  const per = d2.matchStat('5% increased Damage per 10 Strength', ['explicit']);
  assert.equal(per.hit.id, 'explicit.stat_per');
  assert.deepEqual(per.values, [5]);
  const ring = parseItem(['Item Class: Rings', 'Rarity: Rare', 'Doom Loop', 'Ruby Ring', '--------', 'Item Level: 80', '--------',
    '{ Prefix Modifier "Hale" (Tier: 3) }', '+40(35-44) to maximum Life', '{ Prefix Modifier "Healthy" (Tier: 5) }', '+20(15-24) to maximum Life'].join('\n'));
  const rp = P.buildPlan(ring, d2, 10);
  const lifeRows = rp.stats.filter((x) => x.kind === 'stat' && x.key === '# to maximum life' && x.tag !== 'pseudo');
  assert.equal(lifeRows.length, 1, 'two life mods become one filter');
  assert.equal(lifeRows[0].value, 60);
  assert.equal(lifeRows[0].text, '60 to maximum Life');
  assert.equal(lifeRows[0].tradeId, 'explicit.stat_life');
  assert.equal(lifeRows[0].tier, 3);
  const staff = parseItem(['Item Class: Staves', 'Rarity: Unique', 'Dusk Vigil', 'Ashen Staff', '--------', 'Item Level: 80', '--------', 'Grants Skill: Level 15 Ember Fusillade'].join('\n'));
  const sp = P.buildPlan(staff, d2, 10);
  assert.ok(sp.stats.some((x) => x.tradeId === 'skill.stat_skill' && !x.enabled), 'Grants Skill is a skill mod, not checked on uniques');
  const relic = parseItem(['Item Class: Relics', 'Rarity: Magic', 'Urn Relic of Honour', '--------', 'Item Level: 60', '--------', '10% increased Honour restored'].join('\n'));
  assert.ok(P.buildPlan(relic, d2, 10).stats.some((x) => x.tradeId === 'sanctum.stat_honour'), 'relic explicit is a sanctum mod');
}
console.log('gde price check ok');
