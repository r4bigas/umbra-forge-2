// Self-check for the tree over the game (forge/js/gde/tree-diff-core.js) and the build gems on the omnikey
// (forge/js/gde/gems-core.js), ported from Guia do Exilado 0.8.0 (MIT: tree-diff.ts, gem-logic.ts and their tests).
// Run: node tools/gde_tree_gems_check.mjs (also run by tools/selfcheck.mjs).
import assert from 'node:assert/strict';
import * as D from '../forge/js/gde/tree-diff-core.js';
import * as G from '../forge/js/gde/gems-core.js';

// tree diff: green new, white kept, red dropped
const d = D.diffSpecs([1, 2, 3], [2, 3, 4]);
assert.deepEqual(d, { added: [1], kept: [2, 3], removed: [4] });
assert.deepEqual(D.diffSpecs([5, 6], null), { added: [5, 6], kept: [], removed: [] }, 'the first tree is all new');
const sm = D.stateMap(d);
assert.equal(sm.get(1), 'added'); assert.equal(sm.get(2), 'kept'); assert.equal(sm.get(4), 'removed');
assert.equal(D.edgeState('kept', 'kept'), 'kept');
assert.equal(D.edgeState('kept', 'added'), 'added');
assert.equal(D.edgeState('removed', 'kept'), 'removed');
assert.equal(D.startIndex([{ active: false }, { active: true }]), 1);
assert.equal(D.startIndex([{ active: false }, { active: false }]), 1, 'no active: the last');
assert.deepEqual([D.stepIndex(0, -1, 3), D.stepIndex(2, 1, 3), D.stepIndex(1, 1, 3), D.stepIndex(0, 1, 0)], [0, 2, 2, 0], 'stops at the ends');
const specs = D.cleanSpecs({ active: 2, list: [{ title: 'A', nodes: {}, start: 10 }, { title: 'B', nodes: [3, '4'], start: null }] });
assert.deepEqual(specs.map((s) => [s.title, s.nodes, s.start, s.active]), [['A', [], 10, false], ['B', [3, 4], null, true]], 'engine answer cleaned');
const arc = D.arcAngles({ x: 1, y: 0 }, { x: 0, y: 1 }, { cx: 0, cy: 0, r: 1 });
assert.ok(Math.abs(arc.end - arc.start - Math.PI / 2) < 1e-9 && !arc.ccw, 'short arc, clockwise in canvas space');
const arc2 = D.arcAngles({ x: -1, y: 0.01 }, { x: -1, y: -0.01 }, { cx: 0, cy: 0, r: 1 });
assert.ok(Math.abs(arc2.end - arc2.start) < 0.1, 'short arc across ±π');

// gems
assert.equal(G.matchRank('Fireball', 'fireball'), 3);
assert.equal(G.matchRank('Brutality II', 'Brutality III'), 2, 'another tier');
assert.equal(G.matchRank('Raise Zombie', 'Raise Zombie of Falling'), 1, '"X of Y"');
assert.equal(G.matchRank('Fireball', 'Frost Bomb'), 0);
const skills = { groups: [
  { label: 'A', gems: [{ name: 'Bow Shot' }, { name: 'Brutality II', support: true }] },
  { label: 'B', gems: [{ name: 'Brutality I', support: true }, { name: 'Lightning Arrow' }] },
  { label: 'C', gems: [{ name: 'Lightning Arrow' }] },
] };
assert.deepEqual(G.groupsWithGem(skills, 'Lightning Arrow').groups.map((x) => [x.group.label, x.hits]), [['B', [1]], ['C', [0]]]);
assert.deepEqual(G.groupsWithGem(skills, 'Brutality II').groups.map((x) => x.group.label), ['A'], 'the exact tier wins over another tier');
assert.deepEqual(G.groupsWithGem(skills, 'Brutality III').groups.map((x) => x.group.label), ['A', 'B'], 'any tier when none is exact');
assert.deepEqual(G.groupsWithGem({}, 'X').groups, [], 'no build');
assert.deepEqual(G.groupGemNames({ gems: [{ name: 'A b' }, { name: 'a B' }, { name: 'C' }] }), ['A b', 'C']);
assert.equal(G.searchTerm("Hunter's Mark"), "hunter's.mark");
assert.deepEqual(G.buildSearches(['Bow Shot']).searches, ['^bow.shot$']);
assert.deepEqual(G.buildSearches(['Bow Shot', 'Brutality II']).searches, ['^(bow.shot|brutality.ii)$']);
const many = G.buildSearches(Array.from({ length: 40 }, (_, i) => 'Gem Number ' + i));
assert.ok(many.split && many.searches.every((s) => s.length <= G.SEARCH_LIMIT), 'split under the game limit');
assert.ok(G.buildSearches(['x'.repeat(300)]).tooLong, 'a name too long alone is left out');
assert.ok(G.isGem({ rarity: 'Gem' }) && G.isGem({ itemClass: 'Support Gems' }) && !G.isGem({ rarity: 'Currency', itemClass: 'Stackable Currency' }));

console.log('gde tree and gems check ok');
