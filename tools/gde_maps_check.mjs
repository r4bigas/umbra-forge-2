// Self-check for the Mapas tab logic ported from Guia do Exilado (forge/js/gde/map-core.js). Run: node tools/gde_maps_check.mjs
// Cases follow the TS source (map-regex.ts, map-parser.ts, map-info.service.ts doc comments and behaviour).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as M from '../forge/js/gde/map-core.js';
import * as WT from '../forge/js/gde/waystone-trade.js';

const defs = M.defsFrom(JSON.parse(readFileSync(new URL('../assets/gde/map-mods.json', import.meta.url), 'utf8')));

// map-parser.ts doc: "21% increased Pack size" -> "# increased pack size"; ranges from Ctrl+Alt+C drop out
assert.equal(M.normalizeModLine('21% increased Pack size'), '# increased pack size');
assert.equal(M.normalizeModLine('Monsters deal 28(25-30)% of Damage as Extra Fire'), 'monsters deal # of damage as extra fire');

// map-regex.ts doc: 45 -> "(4[5-9]|[5-9]\d|\d{3})"; and every n matches exactly the integers >= n (0..999)
assert.equal(M.atLeastNum(45), '(4[5-9]|[5-9]\\d|\\d{3})');
for (let n = 1; n <= 199; n++) {
  const re = new RegExp(`^${M.atLeastNum(n)}$`);
  for (let v = 0; v < 1000; v++) assert.equal(re.test(String(v)), v >= n, `atLeastNum(${n}) on ${v}`);
}

// tokens: in all variants of their mod and in no other mod. Like GdE, 013 / 031 / 202 have no unique token (their words
// are all shared with 205 / 206 / common lines): the search reports them as left out
const tokens = M.buildMapTokens(defs);
const text = (d) => d.patterns.flat().map((p) => p.toLowerCase());
assert.deepEqual(defs.filter((d) => d.patterns.length && !tokens.has(d.id)).map((d) => d.id), ['013', '031', '202']);
for (const d of defs.filter((x) => tokens.has(x.id))) {
  const tok = tokens.get(d.id);
  assert.ok(text(d).every((l) => l.split('#').some((s) => s.includes(tok))), `${d.id}: "${tok}" not in every variant`);
  for (const o of defs) if (o.id !== d.id) assert.ok(text(o).every((l) => !l.replace(/#/g, ' ').includes(tok)), `${d.id}: "${tok}" also in ${o.id}`);
}
assert.ok(!tokens.has('000') && !tokens.has('p-rarity'), 'no token for unknown/property pseudo-mods');

// search: GdE defaults (Currency farm, Temporal Chains avoided) fit 250 chars and use GdE's syntax
const mi = M.DEFAULT_MAPINFO();
let s = M.searchBy(mi, defs, tokens, { avoid: true, avoidSkulls: 3, find: true, minStars: 1, all: false });
assert.deepEqual(s.avoidUsed, ['048']);
assert.deepEqual(s.wantUsed, ['p-quantity', 'p-rarity', 'p-monsterRarity']);
assert.equal(s.text, `"!${tokens.get('048')}" "tity: \\+?([1-9]|[1-9]\\d|\\d{3})%|em rarity: \\+?([1-9]|[1-9]\\d|\\d{3})%|er rarity: \\+?([1-9]|[1-9]\\d|\\d{3})%"`);
{
  // every current mod avoided still fits one search (legacy mods stay out); mods without a token are reported
  const all = { ...mi, ranks: Object.fromEntries(defs.filter((d) => !d.prop).map((d) => [d.id, 4])) };
  const r = M.searchBy(all, defs, tokens, { avoid: true, avoidSkulls: 1, find: false, minStars: 1, all: false });
  assert.ok(r.text.length <= M.SEARCH_LIMIT && !r.cut.length, `length ${r.text.length}, cut ${r.cut}`);
  assert.deepEqual(r.noToken.sort(), ['013', '031']);
  assert.equal(r.avoidUsed.length, defs.filter((d) => !d.prop && !d.legacy && tokens.has(d.id)).length);
  // over 250 characters: the rest is cut and reported
  const many = M.buildMapSearch({ avoid: [], want: [...tokens.keys()], findMode: 'all', mins: {}, useAvoid: false, useFind: true }, new Map([...tokens].map(([k]) => [k, 'x'.repeat(20)])));
  assert.ok(many.text.length <= M.SEARCH_LIMIT && many.cut.length > 0);
  assert.match(r.text, /^"!([a-z' ]+\|)*[a-z' ]+"$/);
  // minimum: rarity >= 50 (map-info.service.ts example)
  const m50 = M.buildMapSearch({ avoid: [], want: [], findMode: 'any', mins: { rarity: 50 }, useAvoid: false, useFind: true }, tokens);
  assert.equal(m50.text, '"em rarity: \\+?(5\\d|[6-9]\\d|\\d{3})%"');
}
// "all" mode: one quoted term per wanted mod
s = M.searchBy({ ...mi, interest: { '013': 3, '026': 3, '027': 2 } }, defs, tokens, { avoid: false, avoidSkulls: 3, find: true, minStars: 1, all: true });
assert.equal(s.text, `"${tokens.get('026')}" "${tokens.get('027')}"`);
assert.deepEqual(s.noToken, ['013']);

// a realistic PoE2 waystone (Ctrl+C): lines without digits are mods too, flavour text is not
const WAY = `Item Class: Waystones
Rarity: Rare
Grim Passage
Waystone (Tier 15)
--------
Waystone Tier: 15
Revives Available: 0
Monster Pack Size: +26% (augmented)
Item Rarity: +45% (augmented)
Waystone Drop Chance: +120% (augmented)
Monster Rarity: +30% (augmented)
--------
Item Level: 79
--------
Monsters deal 28% of Damage as Extra Fire
Area has patches of Ignited Ground
Players are periodically Cursed with Temporal Chains
Rare Monsters have 1 additional Modifier
Monsters have 30% increased Critical Hit Chance
Monsters have +30% Critical Damage Bonus
Monsters steal your soul
--------
Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.
--------
Corrupted`;
const item = M.parseItemText(WAY, defs);
assert.ok(M.isMap(item));
assert.equal(item.corrupted, true);
let info = M.mapInfoOf(mi, defs, item);
assert.equal(info.tier, 15);
assert.deepEqual(info.mods.filter((m) => !m.id.startsWith('p-')).map((m) => m.id).sort(), ['013', '026', '048', '050']);
assert.equal(info.mods.find((m) => m.id === '026').value, '28%');
// one line of "031" (crit chance) is not the whole two-line pattern under Ctrl+C: both lines stay unknown, like GdE
assert.deepEqual(info.unknown, ['Monsters have 30% increased Critical Hit Chance', 'Monsters have +30% Critical Damage Bonus', 'Monsters steal your soul']);
assert.equal(info.danger, 4, 'Temporal Chains is rank 4 by default');
let v = M.verdictOf(info);
assert.equal(v.kind, 'high');
assert.deepEqual(v.key.map((m) => m.id), ['048']);
assert.equal(v.farmHits, 2, 'rarity and rares stars met (any value > 0)');
assert.deepEqual(v.stats.map((x) => x.label), ['Raridade', 'Raros', 'Waystones']);
// Ctrl+Alt+C groups both crit lines under one header: "031" is recognised
const ADV = WAY.replace(/Monsters deal 28%[^]*?your soul/, [
  '{ Prefix Modifier "Burning" (Tier: 1) }', 'Monsters deal 28(25-30)% of Damage as Extra Fire',
  '{ Suffix Modifier "of Deadliness" (Tier: 1) }', 'Monsters have 30(25-35)% increased Critical Hit Chance', 'Monsters have +30(25-35)% Critical Damage Bonus',
  '{ Suffix Modifier "of Stasis" }', '(Reminder text in parentheses is skipped)', 'Players are periodically Cursed with Temporal Chains'].join('\n'));
info = M.mapInfoOf(mi, defs, M.parseItemText(ADV, defs));
assert.deepEqual(info.mods.filter((m) => !m.id.startsWith('p-')).map((m) => [m.id, m.value]).sort(), [['026', '28%'], ['031', '30%/+30%'], ['048', '']]);
assert.deepEqual(info.unknown, []);
// hidden mods and the unknown-mods rank; no skull at all = "Bom"
const calm = { ...mi, ranks: { '000': 0, '048': 0 }, hidden: {} };
assert.equal(M.verdictOf(M.mapInfoOf(calm, defs, item)).kind, 'good');
assert.equal(M.mapInfoOf({ ...mi, hidden: { '048': true } }, defs, item).mods.some((m) => m.id === '048'), false);
assert.equal(M.parseItemText('Rarity: Rare\nfoo', defs), null, 'not an item copy');

// profiles: new (copy), rename, export/import, delete; one profile always stays
let p = M.DEFAULT_MAPINFO();
p = { ...p, ranks: { '029': 3 } };
p = M.createProfile(p, 'build', 'Minha build');
assert.equal(M.activeName(p, 'build'), 'Minha build');
assert.deepEqual(p.ranks, { '029': 3 }, 'new risk profile copies the current one');
p = { ...p, ranks: { '029': 4 } };
p = M.switchProfile(p, 'build', 'Padrão');
assert.deepEqual(p.ranks, { '029': 3 });
p = M.renameProfile(p, 'build', 'Minha build', 'Tanque');
assert.deepEqual(M.profileNames(p, 'build'), ['Padrão', 'Tanque']);
const out = M.exportProfile(M.switchProfile(p, 'build', 'Tanque'), 'build');
assert.deepEqual(JSON.parse(out), { app: 'guia-do-exilado', kind: 'map-profile', name: 'Tanque', ranks: { '029': 4 }, hidden: {} });
const imp = M.importProfile(p, 'build', out.replace('"029":4', '"029":4,"bad":9,"030":7'));
assert.equal(imp.name, 'Tanque (2)');
assert.deepEqual(imp.mi.ranks, { '029': 4 }, 'import drops invalid keys and ranks');
assert.equal(M.importProfile(p, 'build', 'not json'), null);
assert.equal(M.importProfile(p, 'build', '{"kind":"farm-profile","interest":{}}'), null);
p = M.deleteProfile(imp.mi, 'build', 'Tanque (2)');
assert.equal(M.activeName(p, 'build'), 'Padrão');
p = M.deleteProfile(M.deleteProfile(p, 'build', 'Tanque'), 'build', 'Padrão');
assert.deepEqual(M.profileNames(p, 'build'), ['Padrão'], 'the last profile is never deleted');
// farm: presets, and v1 exports (1 = desirable, 2 = priority) move to the 3-star scale
let f = M.createProfile(M.DEFAULT_MAPINFO(), 'farm', 'Sustain', 'sustain');
assert.deepEqual(f.interest, { 'p-waystones': 3, 'p-pack': 2 });
assert.equal(M.farmPresetId(f), 'sustain');
f = M.importProfile(f, 'farm', '{"kind":"farm-profile","name":"Velho","interest":{"013":1,"p-rarity":2},"mins":{"rarity":40,"nope":3}}').mi;
assert.deepEqual([f.interest, f.mins], [{ '013': 2, 'p-rarity': 3 }, { rarity: 40 }]);
assert.equal(M.farmPresetId(f), 'custom');

// Umbra merge: PoB2 ModMap tooltip lines map to GdE ids when the wording is the same
assert.equal(M.gdeIdOfPob(['(%d to %d)%% more Monster Life'], defs), '032');
assert.equal(M.gdeIdOfPob(['Players have %d%% less Recovery Rate of Life and Energy Shield'], defs), '056');
assert.equal(M.gdeIdOfPob(['Monsters reflect %d%% of Physical Damage'], defs), null);

// Buscar no Trade (GdE 0.7.0 waystone-trade)
{
  const q = WT.buildWaystoneTradeQuery({ tierMin: 15, tierMax: 16, rarity: 'rare', corrupted: 'no', delirious: 'no', itemRarity: 30, monsterRarity: 20, effectiveness: 10,
    want: ['explicit.a', 'explicit.a', 'explicit.b'], wantMode: 'any', avoid: ['explicit.c'], price: { currency: 'exalted', max: 5 } }).query;
  assert.deepEqual(q.filters.type_filters.filters, { category: { option: 'map.waystone' }, rarity: { option: 'rare' } });
  assert.deepEqual(q.filters.map_filters.filters, { map_tier: { min: 15 }, map_iir: { min: 30 }, map_rare_monsters: { min: 20 }, map_magic_monsters: { min: 10 } }, 'tier 16 is no max; monster rarity and effectiveness (GdE 0.7.0 fix)');
  assert.deepEqual(q.filters.misc_filters.filters, { corrupted: { option: 'false' } });
  assert.deepEqual(q.filters.trade_filters.filters.price, { option: 'exalted', max: 5 });
  assert.deepEqual(q.stats, [{ type: 'count', value: { min: 1 }, filters: [{ id: 'explicit.a' }, { id: 'explicit.b' }] }, { type: 'not', filters: [{ id: 'explicit.c' }, { id: WT.DELIRIOUS_STAT }] }]);
  assert.equal(q.status.option, 'securable');
  const url = WT.buildWaystoneTradeUrl('Fate of the Vaal', {});
  assert.ok(url.startsWith('https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal?q=%7B'), 'league and query encoded');
  assert.deepEqual(JSON.parse(decodeURIComponent(url.split('?q=')[1])).query.filters, { type_filters: { disabled: false, filters: { category: { option: 'map.waystone' } } } }, 'nothing chosen: only the category');
  // guide modifiers -> trade ids ("less" in game can be "more" on the site)
  const groups = [{ id: 'explicit', entries: [{ id: 'explicit.x', text: '#% more Monster Life' }, { id: 'explicit.y', text: 'Monsters have #% increased Area of Effect' }, { id: 'explicit.z', text: 'Area has patches of Burning Ground' }] }];
  const fake = [{ id: '901', patterns: [['20% less Monster Life']] }, { id: '902', patterns: [['Monsters have 30% increased Area of Effect']] }, { id: '903', patterns: [['patches of Burning Ground']] }, { id: '904', patterns: [['Something unknown 5%']] }, { id: 'p-rarity', prop: 'rarity', patterns: [] }];
  const match = WT.matchWaystoneStats(fake, groups);
  assert.deepEqual([...match.ids.keys()], ['901', '902', '903'], 'flipped, exact and partial without numbers');
  assert.deepEqual(match.missing.map((m) => m.id), ['904']);
  // criteria -> options: skulls avoid, stars want; only the top-starred property in "any" mode
  const mi = { ranks: { '901': M.rankOfSkulls(3) }, interest: { '902': 2, 'p-rarity': 3, 'p-pack': 1 }, mins: { rarity: 40 }, hidden: {} };
  const o = { avoid: true, avoidSkulls: 3, find: true, minStars: 1, all: false };
  const r = WT.tradeOptions(mi, fake.concat([{ id: 'p-pack', prop: 'pack', patterns: [] }]), match, o, WT.DEFAULT_TRADE_FILTERS);
  assert.deepEqual(r.opts.avoid, ['explicit.x']); assert.deepEqual(r.opts.want, ['explicit.y']);
  assert.equal(r.opts.itemRarity, 40, 'starred property with its minimum'); assert.equal(r.opts.packSize, undefined);
  assert.deepEqual(r.skipped, ['p-pack'], 'fewer stars in "any" mode: left out and reported');
  assert.equal(WT.tradeOptions(mi, fake, match, { ...o, all: true }, WT.DEFAULT_TRADE_FILTERS).opts.wantMode, 'all');
  assert.deepEqual(WT.normalizeTradeFilters({ tierMin: 20, tierMax: 3, rarity: 'x', corrupted: 'maybe', priceMin: -5 }), { ...WT.DEFAULT_TRADE_FILTERS, tierMin: 16, tierMax: 16 }, 'saved filters checked field by field');
  assert.deepEqual(['any', 'yes', 'no'].map(WT.nextFlag), ['yes', 'no', 'any']);
}
console.log('gde maps check ok:', defs.length, 'defs,', tokens.size, 'tokens');
