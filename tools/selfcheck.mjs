// Self-check for the planner's core logic. Run: node tools/selfcheck.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { PassiveTree, treeMismatch } from '../forge/js/tree.js';
import { aggregate, summarize, nodeStats } from '../forge/js/stats.js';
import { parseItem, packShare, unpackShare } from '../forge/js/pob.js';

const raw = JSON.parse(readFileSync(new URL('../assets/tree/tree.json', import.meta.url), 'utf8'));
const tree = new PassiveTree(raw);
assert.equal(raw.game, 'poe2', 'assets/tree is not the PoE2 bundle');
assert.ok(tree.classes.length >= 8 && tree.classes.every((c, i) => tree.classStart.get(i)), 'every PoE2 class has a start node');

// every drawn node finds its PoB2 art: icon (normal and dimmed), frame, effect
for (const n of tree.nodes.values()) {
  if (n.hidden || n.type === 'classStart') continue;
  const frames = n.overlay || raw.nodeOverlay[{ normal: 'Normal', notable: 'Notable', keystone: 'Keystone', socket: 'Socket' }[n.type]];
  if (n.deco) { assert.ok(tree.asset(n.effect), `emblem art ${n.effect}`); continue; }
  if (n.type === 'ascStart') { assert.ok(tree.asset('AscendancyMiddle')); continue; }
  for (const st of ['unalloc', 'path', 'alloc']) assert.ok(tree.asset(frames[st]), `node ${n.id} frame ${frames[st]}`);
  if (n.type !== 'socket' && !n.containJewelSocket) assert.ok(tree.asset(n.icon) && tree.asset(n.icon, true), `node ${n.id} icon ${n.icon}`);
  if (n.effect && n.effectR) assert.ok(tree.asset(n.effect), `node ${n.id} effect ${n.effect}`);
}
// dense class index <-> PoB2 classId (integerId)
assert.ok(tree.classes.every((c, i) => tree.classIndexOf(tree.classId(i)) === i), 'classId round trip');
assert.equal(tree.classes[tree.classIndexOf(6)].name, 'Warrior');
assert.equal(tree.classIndexOf(99), -1);
for (const c of tree.classes) for (const img of [c.background.image, ...c.ascendancies.map((a) => a.background?.image).filter(Boolean)]) assert.ok(tree.asset(img), `class art ${img}`);

// tree version banner: UI bundle "0.5" vs PoB2 latestTreeVersion "0_5"
assert.equal(treeMismatch('0.5', '0_5'), null);
assert.equal(treeMismatch(tree.version, String(tree.version).replace('.', '_')), null);
assert.deepEqual(treeMismatch('0.5', '0_6'), { ui: '0.5', pob: '0.6' });
assert.equal(treeMismatch('0.5', undefined), null, 'no banner before the engine answers');

// aggregate sums identical lines
const agg = aggregate(['+10 to Strength', '+10 to Strength', '8% increased maximum Life']);
assert.equal(agg.find((e) => e.key === '+# to Strength').text, '+20 to Strength');

// pathing: every class reaches a notable, path ends at target and is connected
for (let ci = 0; ci < tree.classes.length; ci++) {
  const state = { classIndex: ci, ascIndex: 0, ascId: null, level: 90, alloc: new Set(), mastery: new Map() };
  const start = tree.classStart.get(ci);
  const target = [...tree.nodes.values()].filter((n) => n.type === 'notable' && !n.ascendancyName && !n.hidden && !n.unlock)
    .sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y))[0];
  const path = tree.pathTo(target, state);
  assert.ok(path && path.at(-1) === target, `class ${ci}: no path to ${target.name}`);
  path.forEach((n) => state.alloc.add(n.id));
  // removing the first node orphans the whole path
  assert.equal(tree.orphansOf(path[0], state).length, path.length);
  // attributes: base + tree text only (no double counting of grantedX)
  const s = summarize(tree, state);
  const strLines = path.flatMap((n) => nodeStats(n, state)).filter((l) => /Strength|all Attributes/.test(l)); // unchosen attribute nodes count as Strength, like PoB2
  assert.ok(s.str >= tree.classes[ci].base_str && s.str <= tree.classes[ci].base_str + 30 * strLines.length, `class ${ci}: str ${s.str} from ${strLines}`);
}

// ascendancy nodes are only reachable for the chosen ascendancy
const asc = tree.ascendancyList(1)[0].id;
const ascNode = [...tree.nodes.values()].find((n) => n.ascendancyName === asc && n.type === 'notable');
assert.equal(tree.pathTo(ascNode, { classIndex: 1, ascIndex: 0, ascId: null, alloc: new Set() }), null);
assert.ok(tree.pathTo(ascNode, { classIndex: 1, ascIndex: 1, ascId: asc, alloc: new Set() }));

// PoE2 attribute nodes: the chosen option's stats; weapon set passives count only the smaller set against the pool
const attrNode = [...tree.nodes.values()].find((n) => n.isAttribute && n.options);
assert.deepEqual(nodeStats(attrNode, { attr: new Map([[attrNode.id, 'Dex']]) }), ['+5 to Dexterity']);
assert.deepEqual(nodeStats(attrNode, { attr: new Map() }), ['+5 to Strength']);
{
  const alloc = new Set([...tree.nodes.values()].filter((n) => n.type === 'normal' && !n.ascendancyName).slice(0, 5).map((n) => n.id));
  const ids = [...alloc];
  const ws = new Map([[ids[0], 1], [ids[1], 2], [ids[2], 2]]);
  const pts = tree.countPoints({ alloc, ws });
  assert.equal(pts.main, 4); assert.equal(pts.ws1, 1); assert.equal(pts.ws2, 2);
}

// a node allocated without connection (Thread of Hope) is never reported as orphan of an unrelated removal
{
  const state = { classIndex: 0, ascIndex: 0, ascId: null, alloc: new Set(), mastery: new Map() };
  const start = tree.classStart.get(0);
  const near = [...start.adj].find((n) => tree.usable(n, state) && n.type === 'normal');
  const far = [...tree.nodes.values()].find((n) => n.type === 'normal' && !n.hidden && !n.ascendancyName && Math.hypot(n.x - start.x, n.y - start.y) > 8000);
  state.alloc.add(near.id); state.alloc.add(far.id);
  assert.deepEqual(tree.orphansOf(near, state).map((n) => n.id), [near.id]);
}

// item parser: header lines stay out of mods, flags are separated
const it = parseItem('Rarity: RARE\nVengeance Talons\nChimerascale Gauntlets\nArmour: 366\nArmourBasePercentile: 0.41\nIntangibility: 8%\nSearing Exarch Item\nItem Level: 85\nImplicits: 1\n15% chance to Impale\n{crafted}+15% to Fire and Chaos Resistances\n{fractured}+105 to maximum Life\nFractured Item\nCorrupted');
assert.deepEqual(it.implicits, ['15% chance to Impale']);
assert.deepEqual(it.mods, ['+15% to Fire and Chaos Resistances', '+105 to maximum Life']);
assert.deepEqual(it.flags, ['Fractured Item', 'Corrupted']);

console.log('selfcheck ok:', tree.nodes.size, 'nodes,', tree.edges.length, 'edges');

// share link v2 keeps weapon sets and attribute choices; v1 links still read
{
  const st = { classIndex: 3, ascIndex: 2, level: 77, alloc: new Set(['44871', '56216', '10364']), mastery: new Map(),
    ws: new Map([['44871', 1], ['56216', 2]]), attr: new Map([['56216', 'Dex']]) };
  const back = JSON.parse(unpackShare(packShare(st)));
  assert.deepEqual([back.c, back.a, back.l, back.n], [3, 2, 77, ['44871', '56216', '10364']]);
  assert.deepEqual(back.w, [['44871', 1], ['56216', 2]]);
  assert.deepEqual(back.t, [['56216', 'Dex']]);
  const v1 = btoa(String.fromCharCode(1, 0, 0, 90, 0, 1, 0xaf, 0x47)).replace(/=+$/, '');
  const old = JSON.parse(unpackShare(v1));
  assert.deepEqual([old.n, old.w, old.t], [['44871'], [], []]);
}

// waystone parser, stash search and map profiles (Mapas tab, ported from Guia do Exilado)
await import('./gde_maps_check.mjs');
await import('./gde_compare_check.mjs');
await import('./gde_upgrade_check.mjs');
await import('./palette_check.mjs');
await import('./optimize_check.mjs');
await import('./calcs_check.mjs');
await import('./windows_check.mjs');

// craft simulator and guide content (Guias tab, ported from Guia do Exilado)
await import('./gde_guides_check.mjs');

// alarms, stopwatch, diary and trades (Ferramentas tab, ported from Guia do Exilado)
await import('./gde_tools_check.mjs');
await import('./gde_anoints_check.mjs');
await import('./gde_runes_check.mjs');
await import('./gde_layouts_check.mjs');
await import('./gde_tree_gems_check.mjs');
await import('./gde_stash_check.mjs');
await import('./gde_lootfilter_check.mjs');

// vendor search builder (Regex tab) and poe.ninja price logic (Economia tab)
await import('./gde_regex_check.mjs');
await import('./gde_economy_check.mjs');

// Campanha: guide engine session replay, timer, level band, rewards, bonuses
await import('./gde_campaign_check.mjs');
await import('./gde_follow_check.mjs');
await import('./gde_live_check.mjs');

// price check: item text parser, search plan and request bodies
await import('./gde_price_check.mjs');

// macros, quick regex data and the Atlas run tracker (Client.txt)
await import('./gde_popups_check.mjs');

// game client language: Portuguese items translated, Portuguese searches
await import('./gde_lang_check.mjs');

// craft simulator (Ferramentas > Craft): engine rules on the class data, runtime i18n keys
await import('./gde_craft_check.mjs');

// Builds prontas: creator build catalog, links allowed by open_url, filters
await import('./gde_builds_check.mjs');

// app languages (en / pt / pt-en): dictionaries, t() fallback, game names
await import('./upstream_news_check.mjs');
await import('./update_check.mjs');

await import('./i18n_check.mjs');
