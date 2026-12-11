// Minha build (forge/js/gde/follow-core.js, ported from Guia do Exilado 0.8.4): stage titles, pairing of skill sets /
// trees / item sets, which stage fits the character, the stage notice and the Alt+B card payload.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as F from '../forge/js/gde/follow-core.js';

// ---------------------------------------------------------------- titles
const lv = (t) => F.levelHints(t);
assert.deepEqual(lv('Level 15-28 (Act 2)'), { level: 15, act: 2 });
assert.deepEqual(lv('Do 15 ao 30'), { level: 15, act: null });
assert.deepEqual(lv('59+'), { level: 59, act: null });
assert.deepEqual(lv('Até level 14'), { level: 1, act: null });
assert.deepEqual(lv('Act 4+'), { level: null, act: 4 }, '"Act 4+" names an act');
assert.deepEqual(lv('Lvl 40'), { level: 40, act: null });
assert.deepEqual(lv('Endgame'), { level: null, act: null });
assert.equal(F.cleanTitle(' Act 1 {1} '), 'Act 1');

// ---------------------------------------------------------------- slots
assert.equal(F.slotOf('Weapon 1'), 'weapon');
assert.equal(F.slotOf('Weapon 2'), 'offhand');
assert.equal(F.slotOf('Body Armour'), 'body');
assert.equal(F.slotOf('Ring 3'), 'ring3');
assert.equal(F.slotOf('Flask 2'), 'flask2');
assert.equal(F.slotOf('Charm 1'), 'charm1');
assert.equal(F.slotOf('Weapon 1 Swap'), null);
assert.equal(F.slotOf('Jewel 26725'), null);

// ---------------------------------------------------------------- pairing
const sk = (title, ...groups) => ({ title, groups });
const g = (...gems) => ({ label: '', enabled: true, gems: gems.map((n) => ({ name: n.replace(/^\+/, ''), support: n.startsWith('+'), level: 1, color: 3 })) });
const tr = (title, n, asc = 0) => ({ title, nodes: Array.from({ length: n }, (_, i) => i + 1), asc });
const it = (title, ...list) => ({ title, list });
{
  const p = F.pairStages([sk('Act 1'), sk('Level 20')], [tr('Level 20', 30), tr('Act 1', 10)], [it('Default')]);
  assert.equal(p.length, 2);
  assert.equal(p[0].spec.title, 'Act 1', 'joined by title');
  assert.equal(p[1].spec.title, 'Level 20');
  assert.equal(p[1].itemSet.title, 'Default', 'one item set is shared');
  const q = F.pairStages([sk('A'), sk('B'), sk('C')], [tr('x', 1), tr('y', 2), tr('z', 3)], [it('1'), it('2')]);
  assert.equal(q[2].spec.title, 'z', 'same count: by position');
  assert.equal(q[2].itemSet, null, 'other count, no title: nothing');
}

// ---------------------------------------------------------------- build from the engine sets
const raw = {
  name: 'Test', className: 'Witch', ascendancy: 'Infernalist',
  skills: [
    sk('Act 1', g('Fireball', '+Arcane Tempo')),
    sk('Level 15-28 (Act 2)', g('Fireball', '+Arcane Tempo', '+Fire Penetration'), g('Flame Wall')),
    sk('Level 40', g('Fireball', '+Arcane Tempo', '+Fire Penetration'), { label: 'alt', enabled: false, gems: [{ name: 'Frost Bomb', support: false }] }),
    sk('Endgame', g('Fireball')),
    sk('Empty'),
  ],
  trees: [tr('Act 1', 10), tr('Level 15-28 (Act 2)', 25, 2), tr('Level 40', 45, 4), tr('Endgame', 90, 8), tr('Empty', 0)],
  items: [it('Act 1', { slot: 'Weapon 1', name: 'Gloom Staff', base: 'Gelid Staff', rarity: 'RARE', mods: ['+10 to Intelligence'] },
    { slot: 'Weapon 1 Swap', name: 'x', base: 'y' }, { slot: 'Helmet', name: '', base: 'Wrapped Cap', rarity: 'NORMAL' }),
    it('Level 40', { slot: 'Weapon 1', name: 'Doom Staff', base: 'Gelid Staff', rarity: 'RARE' })],
};
const build = F.buildFromSets(raw, 1);
assert.equal(build.stages.length, 4, 'a stage with nothing is dropped');
assert.deepEqual(build.stages.map((s) => [s.level, s.act]), [[null, 1], [15, 2], [40, null], [null, null]]);
assert.deepEqual(build.stages[0].items.map((i) => i.slot), ['weapon', 'helmet'], 'swap slots out, PoB order');
assert.equal(build.stages[1].tree.asc, 2);
assert.equal(build.followedAt, 1);

// ---------------------------------------------------------------- current stage
const areas = JSON.parse(readFileSync(new URL('../assets/gde/areas.json', import.meta.url), 'utf8')).areas;
const acts = F.actStarts(areas);
assert.equal(acts.get(1), 1);
assert.ok(acts.get(2) > 10 && acts.get(3) > acts.get(2), 'acts start higher and higher');
const S = build.stages;
assert.equal(F.currentStageIndex(S, { level: 1, act: 1 }, acts), 0);
assert.equal(F.currentStageIndex(S, { level: 16, act: 2 }, acts), 1);
assert.equal(F.currentStageIndex(S, { level: 45, act: 4 }, acts), 2);
assert.equal(F.currentStageIndex(S, { level: 70, act: 9 }, acts), 3, 'endgame stage in maps');
assert.equal(F.currentStageIndex(S, { level: 70, act: 4 }, acts), 2, 'endgame stage waits for maps');
assert.equal(F.nextStageStart(S, 16, acts), 40);
assert.equal(F.areaAct('g2_3'), 2);
assert.equal(F.areaAct('p1_2'), 5);
assert.equal(F.areaAct('MapRiverside'), 9);
assert.equal(F.areaAct('Hideout'), null);
{
  const skipped = S.map((s, i) => (i === 1 ? { ...s, skipped: true } : s));
  assert.equal(F.currentStageIndex(skipped, { level: 16, act: 2 }, acts), 0, 'a skipped stage is never current');
  const own = S.map((s, i) => (i === 2 ? { ...s, userLevel: 30 } : s));
  assert.equal(F.currentStageIndex(own, { level: 31, act: 3 }, acts), 2, 'the player\'s own start level wins');
}

// ---------------------------------------------------------------- notice
assert.equal(F.enteredStage(S, { level: 14, act: 1 }, { level: 15, act: 1 }, acts), 1, 'level-up into a new stage');
assert.equal(F.enteredStage(S, { level: 16, act: 2 }, { level: 17, act: 2 }, acts), null, 'same stage');
assert.equal(F.enteredStage(S, { level: 20, act: 2 }, { level: 19, act: 2 }, acts), null, 'never backwards');
const ng = F.noticeGroups(S[0], S[1]);
assert.deepEqual(ng, [{ skill: 'Flame Wall', isNew: true, supports: [] }, { skill: 'Fireball', isNew: false, supports: ['Fire Penetration'] }]);
assert.deepEqual(F.noticeGroups(null, S[1]), []);
const d = F.diffStages(S[1], S[2]);
assert.deepEqual(d.addedGems, [], 'a group turned off is not a new gem');
assert.deepEqual(d.removedGems, ['Flame Wall']);
assert.equal(d.addedNodes, 20);

// ---------------------------------------------------------------- choices kept, card
const again = F.keepChoices({ stages: S.map((s, i) => (i === 0 ? { ...s, userLevel: 2, skipped: true } : s)) }, F.buildFromSets(raw, 2));
assert.equal(again.stages[0].userLevel, 2);
assert.equal(again.stages[0].skipped, true);
assert.equal(again.stages[1].userLevel, null);
const card = F.cardPayload(build, { level: 16, act: 2 }, acts);
assert.equal(card.current, 1);
assert.equal(card.stages[1].start, 15);
assert.equal(card.stages[0].start, 1, 'act 1 starts at level 1');
assert.deepEqual(card.stages[1].added, ['Fire Penetration', 'Flame Wall']);
assert.equal(card.stages[1].points, 25);
assert.deepEqual(F.cardPayload(null, null, acts), { build: null });
assert.equal(F.stageProgress(15, 40, 27.5), 0.5);
assert.equal(F.stageProgress(15, null, 20), null);
assert.equal(F.gemColor(2), 'green');
assert.equal(F.changedSlots(null, S[0]).size, 0);
assert.deepEqual([...F.changedSlots(S[0], S[2])], ['weapon']);
assert.equal(S[1].items.length, 0, 'two item sets, no matching title: none');

console.log(`gde follow check: ok (${S.length} stages)`);
