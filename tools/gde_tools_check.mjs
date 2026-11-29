// Self-check for the Ferramentas tab's logic (alarms, stopwatch, diary, trades; ported from Guia do Exilado).
// Run: node tools/gde_tools_check.mjs (also run by tools/selfcheck.mjs). Cases follow tools.service.ts and the
// alarms/notes/trades components.
import assert from 'node:assert/strict';
import * as T from '../forge/js/gde/tools-core.js';

// clock / short formats
assert.equal(T.clock(0), '00:00');
assert.equal(T.clock(1), '00:01', 'countdown rounds up');
assert.equal(T.clock(1999, true), '00:01', 'stopwatch rounds down');
assert.equal(T.clock(65000), '01:05');
assert.equal(T.clock(3600000 + 61000), '1:01:01');
assert.equal(T.clock(-5), '00:00');
assert.deepEqual([45, 300, 3600, 5400, 7200].map(T.short), ['45 s', '5 min', '1 h', '1 h 30', '2 h']);

// alarm lifecycle
const t0 = 1_000_000;
let list = T.addAlarm([], 500, 'x', t0);
assert.equal(list.length, 0, 'under 1 s is refused');
list = T.addAlarm([], 60000, '  Pizza ', t0);
const a = list[0];
assert.deepEqual([a.label, a.total, a.endsAt, a.state], ['Pizza', 60000, t0 + 60000, 'running']);
assert.equal(T.leftOf(a, t0 + 15000), 45000);
assert.equal(T.pctOf(a, t0 + 15000), 25);
assert.equal(T.tick(list, t0 + 59999).due.length, 0);
list = T.pauseAlarm(list, a.id, t0 + 20000);
assert.deepEqual([list[0].state, list[0].left, list[0].endsAt], ['paused', 40000, null]);
assert.equal(T.leftOf(list[0], t0 + 999999), 40000, 'paused time does not run');
assert.equal(T.tick(list, t0 + 999999).due.length, 0, 'paused alarm never rings');
list = T.resumeAlarm(list, a.id, t0 + 100000);
assert.equal(list[0].endsAt, t0 + 140000);
let r = T.tick(list, t0 + 140000);
assert.equal(r.due.length, 1);
assert.deepEqual([r.list[0].state, r.list[0].left, r.list[0].endsAt], ['ringing', 0, null]);
assert.equal(T.pctOf(r.list[0], t0), 100);
assert.equal(T.tick(r.list, t0 + 200000).due.length, 0, 'rings once');
list = T.restartAlarm(r.list, a.id, t0 + 200000);
assert.deepEqual([list[0].state, list[0].endsAt, list[0].left], ['running', t0 + 260000, 60000]);
list = T.addAlarm(T.tick(list, t0 + 260000).list, 5000, '', t0 + 260000);
assert.equal(T.dismissRinging(list).length, 1, 'silence removes only the ringing ones');
assert.equal(T.removeAlarm(list, a.id).length, 1);

// time picker
assert.deepEqual(T.stepSec(0, 55, 5), { min: 1, sec: 0 });
assert.deepEqual(T.stepSec(1, 0, -5), { min: 0, sec: 55 });
assert.deepEqual(T.stepSec(0, 0, -5), { min: 0, sec: 0 });
assert.deepEqual(T.stepSec(999, 55, 5), { min: 999, sec: 0 });
assert.deepEqual([T.clampMin('1200'), T.clampMin('-3'), T.clampMin('abc'), T.clampSec('75'), T.clampSec('7.9')], [999, 0, 0, 59, 7]);
assert.equal(T.dash(1800).split(' ')[0], (Math.PI * 82).toFixed(1), 'half an hour is half the dial');
assert.equal(T.dash(99999).split(' ')[0], T.dash(3600).split(' ')[0], 'dial caps at one hour');

// saved alarms
let pre = T.savePreset([], { label: '', secs: 90, icon: 'timer' });
assert.equal(pre[0].label, '01:30', 'unnamed preset is named by its time');
pre = T.savePreset(pre, { id: pre[0].id, label: 'Mapa', secs: 600, icon: 'map' });
assert.deepEqual([pre.length, pre[0].label, pre[0].secs, pre[0].icon], [1, 'Mapa', 600, 'map']);
assert.equal(T.savePreset(pre, { label: 'x', secs: 0, icon: 'timer' }).length, 1);

// stopwatch
let sw = { acc: 0, since: null };
sw = T.swToggle(sw, 1000);
assert.equal(T.swElapsed(sw, 4000), 3000);
sw = T.swToggle(sw, 4000);
assert.deepEqual(sw, { acc: 3000, since: null });
assert.equal(T.swElapsed(sw, 99999), 3000);
assert.equal(T.swElapsed(T.swToggle(sw, 10000), 12000), 5000);

// persistence: defaults and bad data
const d = T.defaults();
assert.deepEqual([d.sound, d.volume, d.overlay, d.presets.length], [true, 0.6, true, 4]);
assert.deepEqual(T.restore(null), d);
const bad = T.restore({ alarms: 'x', notes: [null, { id: 'n1' }], volume: 7, presets: [{ id: 'p', secs: 0 }], sw: { acc: 'x' } });
assert.deepEqual([bad.alarms, bad.notes[0].title, bad.notes[0].text, bad.volume, bad.presets.length, bad.sw], [[], '', '', 1, 0, { acc: 0, since: null }]);

// diary: templates, objectives and progress
const league = T.NOTE_TEMPLATES.find((t) => t.id === 'league');
let notes = [T.newNote(league, 5)];
const n = notes[0];
assert.deepEqual([n.title, n.icon, n.tasks.length, T.doneOf(n), T.notePct(n)], ['Objetivos da liga', 'target', 4, 0, 0]);
notes = T.toggleTask(notes, n.id, n.tasks[0].id, 6);
assert.deepEqual([T.doneOf(notes[0]), T.notePct(notes[0]), notes[0].updated], [1, 25, 6]);
notes = T.addTask(notes, n.id, '   ', 7);
assert.equal(notes[0].tasks.length, 4, 'blank task is ignored');
notes = T.addTask(notes, n.id, 'Matar o Arbiter', 8);
assert.equal(T.notePct(notes[0]), 20);
notes = T.removeTask(notes, n.id, n.tasks[0].id, 9);
assert.equal(T.notePct(notes[0]), 0);
assert.equal(T.notePct(T.newNote(T.NOTE_TEMPLATES.find((t) => t.id === 'farm'), 1)), 0, 'no objectives = 0%');
const blank = T.updateNote([T.newNote(null, 1)], 'nope', { title: 'x' }, 2)[0];
assert.deepEqual([blank.title, blank.icon, T.noteTitle(blank)], ['', 'edit', '']);
assert.equal(T.noteTitle({ title: ' ', text: 'primeira linha\nsegunda' }), 'primeira linha');
assert.equal(T.searchNotes(notes, 'LIGA').length, 1);
assert.equal(T.searchNotes(notes, 'mageblood').length, 0);

// trades: ratio, reference diff, balance
assert.deepEqual(T.ratio(2, 300), { perOne: '150.00', inverse: '0.01' });
assert.deepEqual(T.ratio(0, 300), { perOne: '—', inverse: '—' });
assert.equal(T.diff(1, 110, 1, 100), 10);
assert.equal(T.diff(1, 90, 1, 100), -10);
assert.equal(T.diff(3, 100, 1, 30), 11.1);
assert.equal(T.diff(1, 100, 0, 100), null);
let tr = T.addTrade([], { kind: 'sell', what: ' Mageblood ', qty: 3, currency: 'Divine' }, 1);
tr = T.addTrade(tr, { kind: 'buy', what: '', qty: 1.25, currency: 'Divine' }, 2);
tr = T.addTrade(tr, { kind: 'buy', what: 'x', qty: 0, currency: 'Chaos' }, 3);
tr = T.addTrade(tr, { kind: 'buy', what: 'base', qty: 40, currency: 'Exalted' }, 4);
assert.equal(tr.length, 3, 'zero quantity is refused');
assert.equal(tr.at(-1).what, 'Mageblood');
assert.deepEqual(T.balance(tr), [{ c: 'Exalted', v: -40 }, { c: 'Divine', v: 1.75 }]);
assert.deepEqual(T.balance([]), []);
assert.deepEqual(T.restoreTrades([tr[0], { id: 'y', qty: -1, currency: 'Divine' }, null]), [tr[0]]);
assert.deepEqual(T.restoreTrades('x'), []);

console.log('gde tools check ok');
