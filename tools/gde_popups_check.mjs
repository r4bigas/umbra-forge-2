// Checks of the Task 7 logic without a window: macros and quick regex data (gde/macros-core.js) and the map run
// tracker (gde/map-tracker.js, GdE map-tracker.service). localStorage is a Map shim.
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.addEventListener ??= () => {};
globalThis.window ??= globalThis;
globalThis.location ??= { port: '' };

const MC = await import('../forge/js/gde/macros-core.js');
const MT = await import('../forge/js/gde/map-tracker.js');

// macros: GdE defaults on first use, ≤ 9, empty commands dropped, icon and description guesses
const first = MC.getMacros();
assert.deepEqual(first.map((m) => m.command), ['/hideout', '/exit', '/dnd', '/afk', '/played', '/deaths']);
assert.ok(mem.has('gde.macros.v1'), 'defaults saved');
MC.setMacros([...Array(12)].map((_, i) => ({ id: 'x' + i, label: '', command: i === 3 ? '  ' : '/m' + i })));
assert.equal(MC.getMacros().length, 8, '9 kept, the blank one dropped');
assert.equal(MC.macroIcon({ command: '/hideout' }), 'house');
assert.equal(MC.macroIcon({ command: '/kick Someone' }), 'logout');
assert.equal(MC.macroIcon({ command: '@friend hi' }), 'chat');
assert.equal(MC.macroIcon({ command: '/hideout', icon: 'star' }), 'star');
assert.ok(MC.macroDesc({ command: '/hideout' }).length > 0);
assert.equal(MC.macroDesc({ command: '/whatever' }), '');

// quick regex: favourites only (all when none is starred), ≤ 9, variants kept, empty ones dropped
localStorage.setItem('gde.regex.saved', JSON.stringify([
  { id: 1, name: 'Botas', variants: ['"mov.*sp"'], fav: false },
  { id: 2, name: 'Vida', variants: ['vida', ''], fav: true },
  { id: 3, name: 'Vazia', variants: [''], fav: true },
]));
assert.deepEqual(MC.quickItems().map((x) => x.name), ['Vida']);
assert.deepEqual(MC.quickItems()[0].variants, ['vida']);
MC.setQuick({ onlyFavorites: false });
assert.deepEqual(MC.quickItems().map((x) => x.id), ['1', '2']);
assert.equal(MC.quickCfg().autoPaste, true, 'defaults kept on patch');

// map tracker
assert.equal(MT.mapKey('MapAugury'), 'augury');
assert.equal(MT.mapKey('MapAugury_NoBoss'), 'augury');
assert.equal(MT.mapKey('MapHideoutFelled'), null);
assert.equal(MT.mapKey('G1_town'), null);
MT._reset([{ id: 'augury', name: 'Augury', boss: 'the augur' }, { id: 'bluff', name: 'Bluff', boss: null }]);
const t0 = 1_000_000;
MT.onArea('MapAugury', 79, 's1', t0);
assert.equal(MT.currentMap()?.id, 'augury');
MT.onDeath();
MT.onArea('MapHideoutFelled', 79, 'h', t0 + 60_000); // portal out: 60 s
assert.equal(MT.currentMap(), null);
MT.onDeath(); // in the hideout: not counted
MT.onArea('MapAugury', 79, 's1', t0 + 90_000); // same instance: same run
MT.onArea('MapHideoutFelled', 79, 'h', t0 + 120_000); // +30 s
MT.onArea('MapAugury', 70, 's2', t0 + 200_000); // new instance
MT.onArea('MapHideoutFelled', 79, 'h', t0 + 300_000); // 100 s
MT.onArea('MapUnknownPlace', 79, 'x', t0 + 400_000); // not in the atlas list: no run
let s = MT.statsOf('augury', 0, t0 + 500_000);
assert.deepEqual(s, { runs: 2, avgSecs: 95, bestSecs: 90, deathRuns: 1, deaths: 1 });
s = MT.statsOf('augury', 75);
assert.equal(s.runs, 1);
assert.equal(MT.statsOf('bluff').runs, 0);
const saved = JSON.parse(localStorage.getItem('gde.maptracker.v1'));
assert.equal(saved.length, 2);
assert.deepEqual(Object.keys(saved[0]).sort(), ['at', 'deaths', 'level', 'mapId', 'secs', 'seed'], 'GdE MapRun shape');
// open run counts its time so far
MT.onArea('MapBluff', 80, 'b1', t0 + 600_000);
assert.equal(MT.runsOf('bluff', t0 + 630_000)[0].secs, 30);
MT.clear();
assert.equal(MT.hasRuns(), false);

console.log('gde popups check ok');
