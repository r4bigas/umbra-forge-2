// Campanha tab logic (forge/js/gde/campaign-core.js, ported from Guia do Exilado): replays a play session through the
// guide engine (auto advance, manual grace, respawn, login, acts), plus level band, rewards, timer and bonuses.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../forge/js/gde/campaign-core.js';

const json = (p) => JSON.parse(readFileSync(new URL('../assets/gde/' + p, import.meta.url), 'utf8'));
const guide = json('guide.json');
const areas = C.areaMap(json('areas.json').areas);
const bonuses = json('campaign-bonuses.json').bonuses;
const all = C.flatten(guide);
assert.ok(all.length > 50, 'guide loaded');
assert.ok(new Set(all.map((s) => s.id)).size === all.length, 'step ids are unique');
for (const s of all) assert.ok(s.area && s.kind && s.title, `step ${s.id} complete`);

// ---------------------------------------------------------------- engine session
let clock = 1_000_000;
const cfg = { leagueStart: true, showOptionals: true, autoAdvance: true };
let saved = null;
const mk = (stepId = null) => C.createEngine({ all, areas, cfg: () => cfg, stepId, onStep: (id) => { saved = id; }, now: () => clock });
const tick = (ms) => { clock += ms; };
let e = mk();
assert.equal(e.current().id, 'a1-01', 'starts at the first step');
e.onArea('g1_1', true);
assert.equal(e.current().id, 'a1-01', 'initial area of the first step: stays');
tick(60_000); e.onArea('g1_town', false);
assert.equal(e.current().id, 'a1-02', 'entering the target advances');
assert.equal(saved, 'a1-02', 'progress saved');
tick(1000); e.onArea('g1_town', false);
assert.equal(e.current().id, 'a1-02', 'same area again (reload/checkpoint): nothing');
tick(30_000); e.onArea('g1_2', false);
assert.equal(e.current().id, 'a1-05', 'target of a1-02 reached');

// manual step then an area within 2 s: the click wins
e.next(); assert.equal(e.current().id, 'a1-06');
tick(500); e.onArea('g1_4', false);
assert.equal(e.current().id, 'a1-06', 'manual grace');

// death: the next area is the respawn, not progress
tick(10_000); e.onDeath();
tick(5_000); e.onArea('g1_5', false);
assert.equal(e.current().id, 'a1-06', 'respawn after a death is ignored');
tick(5_000); e.onArea('g1_4', false);
tick(5_000); e.onArea('g1_5', false);
assert.equal(e.current().id, 'a1-07', 'next real area counts again');

// skipped steps: an area a few steps ahead syncs (towns never do)
tick(5_000); e.onArea('g1_6', false);
assert.equal(e.current().area, 'g1_6', 'sync forward to the step in this area');
const atSix = e.index();
tick(5_000); e.onArea('g1_town', false);
assert.equal(e.index(), atSix, 'towns do not sync');

// waypoint back to act 1 from act 2 keeps progress; after a login another character may be behind
e.goToAct(2); tick(5_000);
assert.equal(e.currentAct(), 2);
e.onArea('g2_1', false); // the act's first area again
tick(5_000); e.onArea('g1_2', false);
assert.equal(e.currentAct(), 2, 'a trip to an earlier act does not go back');
e.onLogin(); tick(5_000); e.onArea('g1_2', false);
assert.equal(e.currentAct(), 1, 'after a login an earlier act is followed');
assert.equal(e.current().area, 'g1_2');
tick(5_000); e.onArea('g3_1', false);
assert.equal(e.currentAct(), 3, 'a later act is always followed');

// app opened with the character already in act 2: the initial area goes there, even backwards
e = mk('a3-01'); e.onArea('g2_2', true);
assert.equal(e.currentAct(), 2);
assert.equal(e.current().area, 'g2_2');

// auto advance off: the log moves nothing
cfg.autoAdvance = false;
e = mk('a1-01'); tick(5_000); e.onArea('g1_town', false);
assert.equal(e.current().id, 'a1-01');
cfg.autoAdvance = true;

// filters: hidden steps disappear, a hidden current step falls on the next visible one
const optional = all.find((s) => (s.tags ?? []).includes('optional'));
if (optional) {
  cfg.showOptionals = false;
  e = mk(optional.id);
  assert.ok(!e.steps().some((s) => s.id === optional.id));
  const after = all.slice(all.indexOf(optional) + 1).find((s) => e.steps().includes(s));
  assert.equal(e.current().id, after.id, 'hidden current step -> next visible');
  cfg.showOptionals = true;
}
e = mk(); e.reset(); assert.equal(e.index(), 0);
assert.equal(e.hasPrev(), false);
e.goTo(all[all.length - 1].id); assert.equal(e.hasNext(), false);

// ---------------------------------------------------------------- data helpers
assert.equal(C.actOf(areas, 'g2_1'), 2);
assert.equal(C.actOf(areas, 'p1_9'), null, 'no interludes since GdE 0.7.0');
assert.equal(C.lastActOf(all), 4, 'the guide ends with act 4 (GdE 0.7.0)');
assert.equal(C.lastActOf([]), C.TIMER_ACTS, 'guide not loaded: no act is the last one');
assert.equal(C.actOf(areas, 'hideoutfelled'), null);
assert.ok(C.isTown('g1_town') && C.isTown('hideoutship') && !C.isTown('g1_2'));
assert.ok(C.isHideout('hideoutship') && !C.isHideout('g1_town'));

// level band: 3 + level/16
const lv = (c, a, id = 'g1_2') => C.levelInfo(c, a, id, areas);
assert.equal(lv(10, 12).state, 'ok');
assert.equal(lv(10, 13).state, 'edge');
assert.equal(lv(10, 14).state, 'warn');
assert.equal(lv(10, 15).state, 'danger');
assert.equal(lv(12, 11).state, 'warn', 'one level over');
assert.equal(lv(12, 10).state, 'danger');
assert.equal(lv(12, 10).diffLabel, '+2');
assert.equal(lv(12, 10, 'g1_town').state, 'none', 'towns have no area level');
assert.equal(lv(null, 10).key, 'level.none');
assert.equal(lv(2, 2).recommended, '2');

// rewards
const names = { gameName: (n) => n, pt: false, localize: (t) => t, en: false };
const rw = C.parseRewards('100 Gold, Uncut Skill Gem (Level 5), Book of Specialisation, [DNT] Thing', false, names);
assert.deepEqual(rw.map((r) => r.icon), ['gold', 'gem-skill', 'book']);
assert.equal(rw[1].label, 'Uncut Skill Gem · lv. 5');
assert.deepEqual(C.parseRewards('100 Gold, Uncut Support Gem', true, names).map((r) => r.icon), ['gem-support'], 'only the important ones');
assert.equal(C.parseRewards('Uncut Skill Gem Level 3', false, { ...names, pt: true })[0].label, 'Uncut Skill Gem · nv. 3');
assert.equal(C.optionalOf({ text: 'Derrote X', en: 'Defeat X', items: 'Book of Specialisation' }, { ...names, en: true }).text, 'Defeat X');
assert.equal(C.optionalOf('Texto', names).text, 'Texto');

// timer
const T = { enabled: true, autoStart: true, pauseOnFocusLoss: true, pauseAfk: true, afkSeconds: 10, pauseInHideout: true };
const env = { available: true, poeFocused: true, idleSec: 0 };
assert.equal(C.pauseReason(T, { env }), '');
assert.equal(C.pauseReason(T, { manual: true, env }), 'manual');
assert.equal(C.pauseReason(T, { atLogin: true, env }), 'login');
assert.equal(C.pauseReason(T, { areaId: 'hideoutship', env }), 'hideout');
assert.equal(C.pauseReason(T, { env: { ...env, poeFocused: false } }), 'focus');
assert.equal(C.pauseReason({ ...T, pauseOnFocusLoss: false }, { env: { ...env, poeFocused: false } }), '');
assert.equal(C.pauseReason(T, { env: { ...env, idleSec: 10 } }), 'afk');
assert.equal(C.pauseReason(T, { env: { available: false, poeFocused: false, idleSec: 0 } }), '', 'no focus detection: never "focus"');
let tm = { run: null, currentAct: 1, history: [] };
assert.equal(C.timerOnArea(tm, T, 'g1_1', areas).start, true, 'auto start in the first area');
assert.equal(C.timerOnArea(tm, { ...T, autoStart: false }, 'g1_1', areas).start, undefined);
tm = { run: C.newRun(), currentAct: 1, history: [] };
tm.run.acts[0] = 600;
let n = C.timerOnArea(tm, T, 'g2_1', areas);
assert.equal(n.currentAct, 2); assert.equal(n.split, true);
assert.equal(C.timerOnArea(n, T, 'g1_2', areas).currentAct, 2, 'going back does not reopen an act');
n = C.timerOnArea(n, T, 'g1_town', areas);
assert.equal(C.timerOnArea(n, T, 'g4_1', areas, 4).currentAct, 2, 'one act at a time: a jump of two is another character');
assert.equal(C.timerOnArea(n, T, 'g3_1', areas, 4).currentAct, 3);
const end8 = new Map([['g8_1x', { id: 'g8_1x', act: 8 }]]);
assert.equal(C.timerOnArea(n, T, 'g8_1x', end8, 4).run.finished, false, 'the endgame before the last act does not finish the run');
const fin = C.timerOnArea({ ...n, currentAct: 4 }, T, 'g8_1x', end8, 4);
assert.equal(fin.run.finished, true); assert.equal(fin.history[0].id, tm.run.id); assert.equal(fin.run.lastAct, 4);
assert.equal(C.actSeconds({ ...fin.run, acts: [1, 2, 3, 40, 0, 0] }, 1, 4), 40, 'a finished run shows its last act');
assert.equal(C.timerOnArea({ ...n, currentAct: 4 }, T, 'g5_1', new Map([['g5_1', { id: 'g5_1', act: 5 }]]), 4).run.finished, true, 'an act with no guide yet ends the campaign');
// the run owner levelling up two acts later confirms the jump (GdE 0.7.0 onLevel)
const own = { ...n, run: { ...n.run, character: 'Me' } };
assert.equal(C.timerOnLevel(own, 'Me', 30, 4, Date.now(), 0, 4).tm.currentAct, 4);
assert.equal(C.timerOnLevel(own, 'Me', 30, 2, Date.now(), 0, 4), null);
assert.equal(C.pauseReason({ ...T, enabled: false }, { env }), 'off', 'timer off shows as paused');
// runs saved with the interludes (7 slots) become acts 1–4 (GdE 0.7.0 migrateRun)
{
  const old = { id: 'a', startedAt: '2026-11-01T00:00:00Z', acts: [10, 20, 30, 40, 50, 60, 70], finished: true };
  const live = { id: 'b', startedAt: '2026-11-02T00:00:00Z', acts: [10, 20, 30, 40, 5, 0, 0], finished: false };
  const st = { timer: { run: live, currentAct: 5, manualPause: false }, history: [old] };
  assert.equal(C.migrateTimer(st), true);
  assert.deepEqual(st.history[1].acts, [10, 20, 30, 40, 0, 0]);
  assert.equal(st.timer.run.finished, true, 'a run in an interlude is a finished campaign now');
  assert.equal(st.timer.currentAct, 4);
  assert.equal(st.history[0].id, 'b', 'and goes into the records');
  assert.equal(C.migrateTimer(st), false, 'migrating twice changes nothing');
  const young = { timer: { run: { ...live, id: 'c', finished: false }, currentAct: 2 }, history: [] };
  C.migrateTimer(young);
  assert.equal(young.timer.run.finished, false); assert.equal(young.timer.run.acts.length, C.TIMER_ACTS);
}
assert.equal(C.timerStatus(null, ''), 'idle');
assert.equal(C.timerStatus(tm.run, 'focus'), 'paused');
assert.equal(C.formatSeconds(3725), '1:02:05');
assert.equal(C.formatSeconds(65), '01:05');
assert.equal(C.signed(-65), '−01:05');
const csv = C.timerCsv(fin.history, null, (i) => `Ato ${i}`, 'pt-BR', 'sim', 'não');
assert.ok(csv.startsWith('"Data";"Ato 1"'));
assert.ok(csv.includes('"10:00"') && csv.includes('"sim"'));
const best = C.bestRun([{ ...fin.run, acts: [1, 1, 1, 1, 1, 1] }, fin.run, { ...fin.run, finished: false, acts: [0, 0, 0, 0, 0, 0] }]);
assert.equal(C.totalSeconds(best), 6, 'best = smallest finished total');

// permanent bonuses and performance rows
const p0 = C.permanent(all, bonuses, all[0].id);
assert.equal(p0.total, bonuses.length);
assert.equal(p0.got, 0, 'nothing collected at the start');
const pEnd = C.permanent(all, bonuses, all[all.length - 1].id);
assert.ok(pEnd.got >= bonuses.length - bonuses.filter((b) => b.atEnd && b.act === all[all.length - 1].act).length - 2, 'almost all collected at the end');
assert.ok(pEnd.passive.total > 0 && pEnd.spirit.total > 0);
const rows = C.perfRows(all, 10, [...new Set(all.map((s) => s.act))], 1, fin.run, best);
assert.equal(rows[0].act, 1); assert.ok(rows[0].done === 10 && rows[0].pct > 0);
assert.equal(rows[0].diffPos, true);

assert.deepEqual(C.titleParts('Derrote The Bloated Miller'), { pre: 'Derrote ', hl: 'The Bloated Miller', post: '' });
// Rewards view (GdE 0.6.6): guide order, behind/now, totals, search and filters
const rw0 = C.rewardRows(all, bonuses, all[0].id, false);
assert.equal(rw0.length, bonuses.length);
assert.ok(rw0.every((r, i) => i === 0 || r.pos >= rw0[i - 1].pos), 'guide order');
assert.ok(rw0.every((r) => r.stepId && !r.behind), 'every bonus has a step; none behind at the start');
const rwEnd = C.rewardRows(all, bonuses, all[all.length - 1].id, true);
assert.ok(rwEnd.every((r) => r.behind), 'all behind when the guide is finished');
const rtot = C.rewardTotals(rwEnd);
assert.deepEqual([rtot.got, rtot.pct], [bonuses.length, 100]);
assert.ok(rtot.passive.total > 0 && rtot.passive.got === rtot.passive.total);
const bsteps = C.bonusSteps(all, bonuses);
assert.equal(bsteps.reduce((n, x) => n + C.bonusesOfStep(bsteps, x.stepId).filter((b) => b === x.b).length, 0), bonuses.length, 'each bonus shows on one step');
const textsOf = ({ b, kind }) => [C.KIND_WORDS[kind], b.title, b.where, b.how];
assert.ok(C.rewardGroups(rw0, { act: 3 }, textsOf).every((g) => g.act === 3));
assert.equal(C.rewardGroups(rw0, { act: 5 }, textsOf).length, 0, 'no act 5 rewards yet');
assert.equal(C.rewardGroups(rw0, { status: 'behind' }, textsOf).length, 0);
const resAct2 = C.rewardGroups(rw0, { query: 'resistência ato 2' }, textsOf);
assert.ok(resAct2.length === 1 && resAct2[0].act === 2 && resAct2[0].rows.every((r) => r.kind === 'resist'), 'kind word + act in the search');
assert.ok(C.rewardMatcher('ato 2')(2, ['x']) && !C.rewardMatcher('ato 2')(3, ['x']), 'act filter in the search');
assert.ok(C.rewardMatcher('int')(1, ['+5 to Intelligence']) && !C.rewardMatcher('int')(1, ['passive points']), 'int alone = Intelligence');

assert.deepEqual(C.titleParts('Fale com Renly'), { pre: 'Fale com Renly', hl: '', post: '' });

// GdE 0.6.6: the last step can be completed (by "next" or by reaching its target), and leaving it clears that
{
  let ended = false;
  const e = C.createEngine({ all, areas, cfg: () => cfg, stepId: all[all.length - 1].id, onStep: () => {}, onEnded: (v) => { ended = v; }, now: () => clock });
  assert.ok(e.isLast() && !e.finished());
  e.next();
  assert.ok(e.finished() && ended, 'next on the last step completes it');
  e.prev();
  assert.ok(!e.finished() && !ended, 'going back clears completion');
  e.next();
  assert.ok(!e.finished(), 'next from the second-last step only moves to the last');
  const last = all[all.length - 1];
  clock += 600_000; // past the grace after a manual click
  if (last.target) { e.onArea('g_some_other', false); e.onArea(last.target, false); assert.ok(e.finished(), 'reaching the last target completes it'); }
}

// GdE 0.8.4: a removed step resumes at its replacement; the endgame town ends a guide that is in its last act;
// reaching a target passes over optional steps in other areas
{
  assert.equal(C.createEngine({ all, areas, cfg: () => cfg, stepId: 'a1-10', onStep: () => {}, now: () => clock }).current().id, 'a1-11');
  assert.equal(C.createEngine({ all, areas, cfg: () => cfg, stepId: 'a3-99', onStep: () => {}, now: () => clock }).current().act, 3, 'unknown step: start of its act');
  const lastAct = all[all.length - 1].act;
  let ended = false;
  const e = C.createEngine({ all, areas, cfg: () => cfg, stepId: all.find((x) => x.act === lastAct).id, onStep: () => {}, onEnded: (v) => { ended = v; }, now: () => clock });
  clock += 10_000;
  e.onArea('g_endgame_town', false);
  assert.ok(ended && e.isLast(), 'endgame town finishes the guide from its last act');
  const early = C.createEngine({ all, areas, cfg: () => cfg, stepId: 'a1-01', onStep: () => {}, now: () => clock });
  clock += 10_000;
  early.onArea('g_endgame_town', false);
  assert.equal(early.current().id, 'a1-01', 'in Act 1 the endgame town is another character');
  const iOpt = all.findIndex((x, i) => i > 0 && x.tags?.includes('optional') && all[i - 1].target && !all[i - 1].tags?.includes('optional') && x.area !== all[i - 1].target);
  if (iOpt > 0) {
    const before = all[iOpt - 1];
    const o = C.createEngine({ all, areas, cfg: () => cfg, stepId: before.id, onStep: () => {}, now: () => clock });
    clock += 10_000;
    o.onArea(before.target, false);
    assert.ok(!o.current().tags?.includes('optional') || o.current().area === before.target, 'optional step in another area passed over');
  }
}

// GdE 0.8.3/0.8.4: league mechanic reward per area; Discord summary
{
  const league = json('league-rewards.json').rewards;
  assert.ok(league.length > 20, 'league rewards loaded');
  const nm = { gameName: (x) => x, pt: true, localize: (x) => x, label: 'Mecânica da liga' };
  const r = C.leagueOf(league, 'g1_2', nm);
  assert.equal(r.text, 'Mecânica da liga');
  assert.match(r.reward[0].label, /Transmutation/);
  assert.equal(C.leagueOf(league, 'g1_9', nm).reward[0].label, 'Amuleto', 'generic reward in Portuguese');
  assert.equal(C.leagueOf(league, 'nowhere', nm), undefined);
  for (const x of league) for (const a of x.areas) assert.ok(areas.has(a), 'league area known: ' + a);
  const md = C.campaignMarkdown({ character: 'Me|You', className: 'Witch', level: 30, area: 'Clearfell', finished: false, totalTime: '1:02:03', deaths: 4,
    stepsDone: 10, stepsTotal: 40, acts: [{ label: 'Ato 1', done: 10, total: 20, time: '30:00', recTime: '28:00', diff: '+2:00' }],
    bonuses: [{ title: '+1 passiva', where: 'Clearfell', done: true }, { title: 'Espírito', where: '', done: false }] }, (k, p) => (p ? k + JSON.stringify(p) : k));
  assert.match(md, /\| timer\.md\.deaths \| 4 \|/);
  assert.match(md, /Me\\\|You \(Witch\)/, 'pipes escaped');
  assert.match(md, /\| Ato 1 \| 10\/20 \(50%\) \| 30:00 \| 28:00 \| \+2:00 \|/);
  assert.match(md, /- \[x\] \+1 passiva \(Clearfell\)/);
  assert.match(md, /- \[ \] Espírito$/m);
}

// GdE 0.6.6: a new character (level 1–2, Act 1) starts a new run; a young run only takes the name
{
  const t0 = Date.parse('2026-12-02T10:00:00Z');
  const old = { ...C.newRun(), startedAt: new Date(t0 - 3600_000).toISOString(), character: 'Velha' };
  old.acts[0] = 1800;
  const tm = { run: old, currentAct: 2, manualPause: true, history: [] };
  assert.equal(C.timerOnLevel(tm, 'Velha', 3, 1, t0, 0), null, 'same character: no change');
  // GdE 0.8.4: the same name at level 2 after 30 min of play is a recreated character
  const again = C.timerOnLevel(tm, 'Velha', 2, 1, t0, 0);
  assert.ok(again && again.archived === old && again.tm.run.character === 'Velha' && again.tm.run.id !== old.id, 'same name recreated: new run');
  assert.equal(C.timerOnLevel(tm, 'Outra', 30, 1, t0, 0), null, 'a party member at level 30 is not a new character');
  assert.equal(C.timerOnLevel(tm, 'Outra', 2, 3, t0, 0), null, 'outside Act 1: not a new run');
  const r = C.timerOnLevel(tm, 'Nova', 2, 1, t0, t0 - 120_000);
  assert.ok(r && r.archived === old && r.tm.history[0] === old, 'old run archived');
  assert.equal(r.tm.run.character, 'Nova');
  assert.equal(Math.round(r.tm.run.acts[0]), 120, 'first minutes since Riverbank kept');
  assert.equal(r.tm.currentAct, 1);
  const young = { ...C.newRun(), startedAt: new Date(t0 - 60_000).toISOString(), character: 'Velha' };
  const y = C.timerOnLevel({ run: young, currentAct: 1, history: [] }, 'Nova', 1, 1, t0, 0);
  assert.ok(y && !y.archived && y.tm.run.id === young.id && y.tm.run.character === 'Nova', 'young run takes the new name');
  const unnamed = C.timerOnLevel({ run: C.newRun(), currentAct: 1, history: [] }, 'Alguem', 3, 1, t0, 0);
  assert.equal(unnamed.tm.run.character, 'Alguem', 'run learns its character from level 3');
}

// English guide texts (data/en): every step and bonus has one
{
  const en = JSON.parse(readFileSync(new URL('../assets/gde/en/guide.json', import.meta.url), 'utf8'));
  assert.deepEqual(all.filter((s) => !en[s.id]?.title).map((s) => s.id), [], 'steps without English');
  const benn = JSON.parse(readFileSync(new URL('../assets/gde/en/campaign-bonuses.json', import.meta.url), 'utf8'));
  assert.equal(benn.length, bonuses.length, 'English bonuses in the same order');
}


// remembered character level (GdE 0.8.0 gde.lastLevel): valid values only, and only for the configured character
assert.deepEqual(C.seedLevel({ character: 'Exilada', className: 'Witch', level: 37 }), { character: 'Exilada', className: 'Witch', level: 37 });
assert.deepEqual(C.seedLevel({ character: 'Exilada', level: 37 }, ' exilada '), { character: 'Exilada', className: '', level: 37 });
assert.equal(C.seedLevel({ character: 'Exilada', className: 'Witch', level: 37 }, 'Other'), null);
for (const bad of [null, 'x', {}, { character: '', level: 3 }, { character: 'A', level: 0 }, { character: 'A', level: 101 }, { character: 'A', level: 2.5 }, { character: 'A', level: '9' }])
  assert.equal(C.seedLevel(bad), null, JSON.stringify(bad));
console.log(`gde campaign check ok: ${all.length} steps, ${bonuses.length} bonuses`);
