// Self-check for the Filtro tab (forge/js/gde/lootfilter-core.js). Ported from Guia do Exilado 0.8.0 (MIT:
// scripts/test-lootfilter.mjs); the file listing and backups live in native/lootfilter.rs (cargo tests).
// Run: node tools/gde_lootfilter_check.mjs (also run by selfcheck).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as L from '../forge/js/gde/lootfilter-core.js';

const { parseFilter, serializeFilter, stripOnlineHeader, findTier, applyIntents, validateIntent, buildView, readHeader } = L;

let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const root = path.resolve(import.meta.dirname, '..');
const SAMPLE = fs.readFileSync(path.join(root, 'tests/fixtures/lootfilter-sample.filter'), 'utf8');
const sample = () => parseFilter(SAMPLE);
const blockText = (filter, type, tier) => {
  const i = findTier(filter, type, tier);
  assert.ok(i >= 0, `tier ${type}/${tier} not found`);
  return filter.chunks[i].lines.map((l) => l.text).join('\n');
};
const changedLines = (a, b) => {
  const x = a.split('\n');
  const y = b.split('\n');
  return x.filter((line, i) => line !== y[i]);
};
const intent = (raw) => {
  const v = validateIntent(raw);
  assert.ok(v, `intent rejected: ${JSON.stringify(raw)}`);
  return v;
};

test('sample is written back byte for byte', () => {
  assert.equal(serializeFilter(sample()), SAMPLE);
});

test('CRLF and mixed line endings are kept', () => {
  const crlf = SAMPLE.replace(/\n/g, '\r\n');
  assert.equal(serializeFilter(parseFilter(crlf)), crlf);
  const mixed = SAMPLE.split('\n').map((l, i) => l + (i % 3 ? '\r\n' : '\n')).join('');
  assert.equal(serializeFilter(parseFilter(mixed)), mixed);
  const noFinalBreak = SAMPLE.trimEnd();
  assert.equal(serializeFilter(parseFilter(noFinalBreak)), noFinalBreak);
});

test('real filters on this computer are written back byte for byte (skipped when absent)', () => {
  const dirs = [
    [path.join(os.homedir(), 'Documents/My Games/Path of Exile 2/OnlineFilters'), () => true],
  ];
  for (const [dir, wanted] of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (!fs.statSync(file).isFile() || !wanted(name)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const parsed = parseFilter(text);
      assert.equal(serializeFilter(parsed), text, `changed: ${name}`);
      assert.ok(parsed.blocks.length > 100, `few blocks in ${name}`);
    }
  }
});

test('blocks, tags, disabled blocks and visibility are read', () => {
  const f = sample();
  const tagged = f.blocks.filter((b) => b.tag);
  assert.equal(tagged.length, 9);
  assert.equal(f.blocks.length, 10);
  const large = f.chunks[findTier(f, 'decorators->rare', 'large')];
  assert.equal(large.enabled, false);
  assert.equal(large.visibility, 'Show');
  assert.equal(f.chunks[findTier(f, 'currency', 'trash')].visibility, 'Hide');
  const t1 = f.chunks[findTier(f, 'currency', 't1')];
  const bt = t1.conditions.find((c) => c.key === 'BaseType');
  assert.deepEqual(bt, { key: 'BaseType', op: '==', values: ['Divine Orb', 'Mirror of Kalandra'], line: bt.line });
  assert.ok(t1.actions.some((a) => a.key === 'MinimapIcon' && a.values.join(' ') === '0 Red Star'));
});

// The game refuses /itemfilter for a local file that still carries the online header (confirmed in game).
test('the local copy loses the online filter header and nothing else', () => {
  const out = serializeFilter(stripOnlineHeader(sample()));
  assert.equal(out, SAMPLE.split('\n').slice(4).join('\n'));
  assert.ok(out.startsWith('#=====') && !/^#(name|realm|version):/m.test(out));
});

test('online header removal keeps a byte order mark and leaves other filters alone', () => {
  const bom = '﻿#Online Item Filter\n#name:Old\n#hash:abc\n# my filter\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(bom))), '﻿# my filter\nShow\n\tSetFontSize 30\n');
  const plain = '# my filter\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(plain))), plain);
  const onlyHeader = '#name:Old\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(onlyHeader))), 'Show\n\tSetFontSize 30\n');
});

test('hiding a tier changes only its first line', () => {
  const { filter, unresolved } = applyIntents(sample(), [intent({ type: 'set-visibility', target: { type: 'currency', tier: 't3' }, visibility: 'Hide' })]);
  assert.equal(unresolved.length, 0);
  const out = serializeFilter(filter);
  assert.deepEqual(changedLines(out, SAMPLE), ['Hide # $type->currency $tier->t3 !currency_t3']);
});

test('the original filter is never changed', () => {
  const f = sample();
  applyIntents(f, [intent({ type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' })]);
  assert.equal(serializeFilter(f), SAMPLE);
});

test('moving a base between tiers', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't2'), /\tBaseType == "Exalted Orb"$/m);
  assert.match(blockText(filter, 'currency', 't1'), /\tBaseType == "Divine Orb" "Mirror of Kalandra" "Chaos Orb"$/m);
});

test('moving a base that the new version already put in another tier', () => {
  const moved = SAMPLE.replace('"Exalted Orb" "Chaos Orb"', '"Exalted Orb"').replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(moved), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
  assert.match(blockText(filter, 'currency', 't1'), /"Chaos Orb"/);
});

test('moving a base never duplicates it', () => {
  const { filter } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Divine Orb' }),
  ]);
  assert.equal((blockText(filter, 'currency', 't1').match(/Divine Orb/g) || []).length, 1);
});

test('removing the last base switches the block off instead of leaving it empty', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'remove-base', target: { type: 'currency', tier: 'trash' }, base: 'Scroll of Wisdom' }),
  ]);
  assert.equal(unresolved.length, 0);
  const block = filter.chunks[findTier(filter, 'currency', 'trash')];
  assert.equal(block.enabled, false);
  assert.ok(block.lines.every((l) => l.text.startsWith('#')));
  // An empty active BaseType line would catch every item.
  assert.doesNotMatch(blockText(filter, 'currency', 'trash'), /Scroll of Wisdom/);
  assert.doesNotMatch(serializeFilter(filter), /^[ \t]*BaseType ==\s*$/m);
  const on = applyIntents(filter, [intent({ type: 'set-enabled', target: { type: 'currency', tier: 'trash' }, enabled: true })]);
  assert.equal(on.unresolved[0].reason, 'unsafe-block');
});

test('a base moved back to a tier that was emptied switches it on again', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't3' }, from: 'trash', base: 'Scroll of Wisdom' }),
    intent({ type: 'move-base', target: { type: 'currency', tier: 'trash' }, from: 't3', base: 'Scroll of Wisdom' }),
  ]);
  assert.equal(unresolved.length, 0);
  const trash = filter.chunks[findTier(filter, 'currency', 'trash')];
  assert.equal(trash.enabled, true);
  assert.match(blockText(filter, 'currency', 'trash'), /^\tBaseType == "Scroll of Wisdom"$/m);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Scroll of Wisdom/);
});

test('switched-off tiers do not count as where a base is', () => {
  const text = SAMPLE.replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(text), [
    intent({ type: 'set-enabled', target: { type: 'currency', tier: 't2' }, enabled: false }),
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 'missing', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
});

test('an item listed in two tiers after an update leaves the first one (the one the game uses)', () => {
  const text = SAMPLE.replace('"Exalted Orb" "Chaos Orb"', '"Exalted Orb"')
    .replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"')
    .replace('BaseType == "Scroll of Wisdom"', 'BaseType == "Scroll of Wisdom" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(text), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't1'), /"Chaos Orb"/);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
  assert.match(blockText(filter, 'currency', 'trash'), /"Chaos Orb"/);
});

test('moving an item back to its own tier changes nothing, even with a copy in a hiding tier', () => {
  const base = parseFilter(SAMPLE.replace('BaseType == "Scroll of Wisdom"', 'BaseType == "Scroll of Wisdom" "Chaos Orb"'));
  const { filter, unresolved } = applyIntents(base, [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't2' }, from: 't1', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.equal(serializeFilter(filter), serializeFilter(base));
});

test('an item in two tiers with different conditions is not guessed', () => {
  const text = [
    'Show # $type->cur $tier->low',
    '\tAreaLevel <= 30',
    '\tBaseType == "Orb A" "Orb B"',
    '',
    'Show # $type->cur $tier->high',
    '\tBaseType == "Orb A" "Orb C"',
    '',
    'Show # $type->cur $tier->top',
    '\tBaseType == "Orb D"',
    '',
  ].join('\n');
  const r = applyIntents(parseFilter(text), [intent({ type: 'move-base', target: { type: 'cur', tier: 'top' }, from: 'gone', base: 'Orb A' })]);
  assert.equal(r.unresolved.length, 1);
  assert.equal(r.unresolved[0].reason, 'ambiguous');
});

test('blocks broken by a comment or blank line in the middle are never edited', () => {
  const broken = [
    'Show # $type->a $tier->t1',
    '\tClass "X"',
    '#\tBaseType "Y"',
    '\tSetFontSize 40',
    '',
    'Show # $type->a $tier->t2',
    '\tBaseType == "Z"',
    '',
    '\tSetFontSize 30',
    '',
    'Show # $type->a $tier->t3',
    '\tBaseType == "W"',
    '',
  ].join('\n');
  const f = parseFilter(broken);
  assert.equal(serializeFilter(f), broken);
  for (const tier of ['t1', 't2']) {
    const r = applyIntents(f, [intent({ type: 'set-enabled', target: { type: 'a', tier }, enabled: false })]);
    assert.equal(r.unresolved[0].reason, 'unsafe-block', tier);
  }
  const fine = applyIntents(f, [intent({ type: 'set-visibility', target: { type: 'a', tier: 't3' }, visibility: 'Hide' })]);
  assert.equal(fine.unresolved.length, 0);
});

test('a tag used by two blocks is never edited (only one of them would change)', () => {
  const twice = 'Show # $type->a $tier->t1\n\tBaseType == "X"\n\nShow # $type->a $tier->t1\n\tBaseType == "Y"\n';
  const r = applyIntents(parseFilter(twice), [intent({ type: 'set-visibility', target: { type: 'a', tier: 't1' }, visibility: 'Hide' })]);
  assert.equal(r.unresolved[0].reason, 'unsafe-block');
});

test('base lists that exclude (!=) are not edited', () => {
  const text = 'Show # $type->a $tier->t1\n\tBaseType != "X"\n\tSetFontSize 30\n';
  const r = applyIntents(parseFilter(text), [intent({ type: 'add-base', target: { type: 'a', tier: 't1' }, base: 'Y' })]);
  assert.equal(r.unresolved[0].reason, 'no-base-list');
});

test('adding a base only where the block already lists bases', () => {
  const ok = applyIntents(sample(), [intent({ type: 'add-base', target: { type: 'currency', tier: 't3' }, base: 'Vaal Orb' })]);
  assert.equal(ok.unresolved.length, 0);
  assert.match(blockText(ok.filter, 'currency', 't3'), /"Regal Orb" "Vaal Orb"$/m);
  const bad = applyIntents(sample(), [intent({ type: 'add-base', target: { type: 'decorators->rare', tier: 'border' }, base: 'Vaal Orb' })]);
  assert.equal(bad.unresolved.length, 1);
  assert.equal(bad.unresolved[0].reason, 'no-base-list');
});

test('changing a threshold that exists, refusing one that does not', () => {
  const ok = applyIntents(sample(), [
    intent({ type: 'set-threshold', target: { type: 'gold', tier: 'stack2' }, condition: 'StackSize', operator: '>=', value: 1000 }),
  ]);
  assert.deepEqual(changedLines(serializeFilter(ok.filter), SAMPLE), ['\tStackSize >= 1000']);
  const bad = applyIntents(sample(), [
    intent({ type: 'set-threshold', target: { type: 'gold', tier: 'any' }, condition: 'StackSize', operator: '>=', value: 1000 }),
  ]);
  assert.equal(bad.unresolved[0].reason, 'no-condition');
});

test('style actions: replace, add before Continue, remove', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'set-action', target: { type: 'currency', tier: 't3' }, action: 'SetFontSize', values: ['44'] }),
    intent({ type: 'set-action', target: { type: 'currency', tier: 't3' }, action: 'PlayEffect', values: ['Blue'] }),
    intent({ type: 'set-action', target: { type: 'decorators->rare', tier: 'border' }, action: 'SetBackgroundColor', values: ['10', '10', '10', '255'] }),
    intent({ type: 'set-action', target: { type: 'currency', tier: 't2' }, action: 'PlayAlertSound', values: [] }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't3'), /\tSetFontSize 44\n\tSetTextColor 190 178 135\n\tPlayEffect Blue$/);
  assert.match(blockText(filter, 'decorators->rare', 'border'), /\tSetBackgroundColor 10 10 10 255\n\tContinue$/);
  assert.doesNotMatch(blockText(filter, 'currency', 't2'), /PlayAlertSound/);
});

test('switching a disabled block on and off', () => {
  const on = applyIntents(sample(), [intent({ type: 'set-enabled', target: { type: 'decorators->rare', tier: 'large' }, enabled: true })]);
  const block = on.filter.chunks[findTier(on.filter, 'decorators->rare', 'large')];
  assert.equal(block.enabled, true);
  assert.equal(block.lines[0].text, 'Show  # $type->decorators->rare $tier->large !gear_unstyled');
  assert.equal(block.lines[1].text, '\tWidth >= 2');
  const off = applyIntents(on.filter, [intent({ type: 'set-enabled', target: { type: 'decorators->rare', tier: 'large' }, enabled: false })]);
  assert.equal(serializeFilter(off.filter), SAMPLE);
});

test('replaying on a newer version lists what no longer fits and applies the rest', () => {
  const withoutT2 = SAMPLE.replace(/Show # %D6 \$type->currency \$tier->t2[\s\S]*?\n\n/, '');
  const intents = [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't2' }, from: 't3', base: 'Regal Orb' }),
    intent({ type: 'set-visibility', target: { type: 'gold', tier: 'any' }, visibility: 'Hide' }),
  ];
  const { filter, unresolved } = applyIntents(parseFilter(withoutT2), intents);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].index, 0);
  assert.equal(unresolved[0].reason, 'tier-missing');
  assert.equal(filter.chunks[findTier(filter, 'gold', 'any')].visibility, 'Hide');
  assert.match(blockText(filter, 'currency', 't3'), /Regal Orb/);
});

test('invalid intents are refused', () => {
  const target = { type: 'currency', tier: 't1' };
  assert.equal(validateIntent(null), null);
  assert.equal(validateIntent({ type: 'delete-everything', target }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target: { type: ['currency'], tier: 't1' }, visibility: 'Hide' }), null);
  assert.equal(validateIntent({ type: 'move-base', target, from: ['t2'], base: 'X' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: 'Bad "quote"' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: 'Two\nlines' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: '' }), null);
  // Inherited object keys are not actions (they would let any value into the filter file).
  assert.equal(validateIntent({ type: 'set-action', target, action: 'constructor', values: ['x\nShow'] }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: '__proto__', values: ['1'] }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target, visibility: 'Maybe' }), null);
  assert.equal(validateIntent({ type: 'set-threshold', target, condition: 'StackSize', operator: '>=', value: 'lots' }), null);
  assert.equal(validateIntent({ type: 'set-threshold', target, condition: 'Rarity', operator: '>=', value: 1 }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: 'RunProgram', values: ['x'] }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: 'SetTextColor', values: ['1;2'] }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target: { type: 'a b', tier: 't1' }, visibility: 'Hide' }), null);
  const clean = validateIntent({ type: 'set-visibility', target, visibility: 'Hide', evil: 1 });
  assert.equal(clean.evil, undefined);
});

test('view groups tiers by category with their look', () => {
  const view = buildView(sample());
  assert.deepEqual(view.categories.map((c) => c.id), ['gold', 'decorators', 'currency', 'uniques']);
  const currency = view.categories.find((c) => c.id === 'currency');
  assert.deepEqual(currency.tiers.map((t) => t.tier), ['t1', 't2', 't3', 'trash']);
  const t1 = currency.tiers[0];
  assert.deepEqual(t1.bases, ['Divine Orb', 'Mirror of Kalandra']);
  assert.equal(t1.style.fontSize, 45);
  assert.deepEqual(t1.style.text, [255, 0, 0, 255]);
  assert.deepEqual(t1.style.minimap, { size: 0, color: 'Red', shape: 'Star' });
  assert.equal(currency.tiers[3].visibility, 'Hide');
  const decorators = view.categories.find((c) => c.id === 'decorators');
  assert.deepEqual(decorators.tiers.map((t) => [t.type, t.enabled]), [['decorators->rare', true], ['decorators->rare', false]]);
});

test('online filter header', () => {
  assert.deepEqual(readHeader(SAMPLE), { name: 'Sample Filter', realm: 'poe2', version: '0.1', strictness: '', style: '' });
  assert.deepEqual(readHeader('Show\n\tSetFontSize 30\n'), { name: '', realm: '', version: '', strictness: '', style: '' });
  // GdE 0.8.2: NeverSink's strictness and style from FilterBlade; other authors' TYPE lines are ignored
  const ns = readHeader('#name:X\n# TYPE:  2-SEMI-STRICT\n# STYLE:  default\n');
  assert.equal(ns.strictness, '2-SEMI-STRICT');
  assert.equal(ns.style, 'DEFAULT');
  assert.equal(readHeader('# TYPE: CUSTOM\n# STYLE: X\n').strictness, '');
});

test('a tier with an indented header can be switched off and on again', () => {
  const text = '  Show # $type->currency $tier->t1\n\tBaseType == "Divine Orb"\n\tSetFontSize 45\n\n';
  const target = { type: 'currency', tier: 't1' };
  const off = applyIntents(parseFilter(text), [{ type: 'set-enabled', target, enabled: false }]);
  assert.deepEqual(off.unresolved, []);
  assert.equal(serializeFilter(off.filter), '  #Show # $type->currency $tier->t1\n#\tBaseType == "Divine Orb"\n#\tSetFontSize 45\n\n');
  const reread = parseFilter(serializeFilter(off.filter));
  assert.equal(reread.chunks[findTier(reread, 'currency', 't1')].enabled, false);
  const on = applyIntents(off.filter, [{ type: 'set-enabled', target, enabled: true }]);
  assert.equal(serializeFilter(on.filter), text);
  const emptied = applyIntents(parseFilter(text), [{ type: 'remove-base', target, base: 'Divine Orb' }]);
  assert.deepEqual(emptied.unresolved, []);
  assert.match(serializeFilter(emptied.filter), /^ {2}#Show/);
});

test('the changes follow the filter when its name or file changes', () => {
  const intent = { type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' };
  let st = { ...L.EMPTY_STORE, active: { file: 'abc123', name: 'Old' }, intents: { Old: [intent] }, applied: { Old: { hash: 'h1', at: 1, changes: 'c1' } } };
  st = L.followActive(st, 'abc123', 'New');
  assert.deepEqual(st.active, { file: 'abc123', name: 'New' });
  assert.deepEqual(st.intents, { New: [intent] });
  assert.equal(st.applied.New.hash, 'h1');
  st = L.followActive(st, 'xyz789', 'New');
  assert.deepEqual([st.active, st.intents.New], [{ file: 'xyz789', name: 'New' }, [intent]]);
  st = L.cleanStore(JSON.parse(JSON.stringify(st)));
  assert.deepEqual(st.intents.New, [intent]);
  st = L.followActive({ ...st, active: { file: 'f2', name: 'Plain' } }, 'f2', 'New');
  assert.deepEqual([st.intents.New, st.applied.New], [undefined, undefined]);
});

test('status: found by file, renamed, update and pending marks', () => {
  const intent = { type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' };
  const st = { ...L.EMPTY_STORE, active: { file: 'abc', name: 'Old' }, intents: { Old: [intent] }, applied: { Old: { hash: 'h1', at: 5, changes: L.changesKey([intent]) } } };
  let r = L.filterStatus(st, [{ file: 'abc', name: 'New', hash: 'h2' }]);
  assert.deepEqual([r.active.name, r.st.active.name, r.updateAvailable, r.pending, r.changes, r.appliedAt], ['New', 'New', true, false, 1, 5]);
  r = L.filterStatus(st, [{ file: 'zzz', name: 'Old', hash: 'h1' }]);
  assert.deepEqual([r.active.file, r.updateAvailable, r.pending], ['zzz', false, false]);
  r = L.filterStatus({ ...st, intents: { Old: [] } }, [{ file: 'abc', name: 'Old', hash: 'h1' }]);
  assert.equal(r.pending, true);
  r = L.filterStatus(st, []);
  assert.deepEqual([r.active, r.activeMissing], [null, true]);
  assert.deepEqual(L.cleanStore('x'), { ...L.EMPTY_STORE });
});

test('editing: same setting replaces, back to the original undoes, invalid is refused', () => {
  const base = sample();
  const target = { type: 'currency', tier: 't1' };
  let list = L.editIntents(base, [], { type: 'set-visibility', target, visibility: 'Hide' });
  assert.equal(list.length, 1);
  list = L.editIntents(base, list, { type: 'set-action', target, action: 'SetFontSize', values: ['40'] });
  assert.equal(list.length, 2);
  list = L.editIntents(base, list, { type: 'set-visibility', target, visibility: 'Show' });
  assert.deepEqual(list.map((i) => i.type), ['set-action']);
  assert.equal(L.editIntents(base, list, { type: 'nope', target }), null);
  assert.notEqual(L.changesKey([1]), L.changesKey([2]));
});

test('screen groups, change text, move targets and reset', () => {
  const tier = (type, t, extra = {}) => ({ type, tier: t, order: 0, visibility: 'Show', enabled: true, editable: true, bases: ['A'], classes: [], thresholds: [], style: {}, ...extra });
  const view = { categories: [{ id: 'x', tiers: [
    tier('currency', 's', { order: 2 }), tier('currency', 'a', { order: 1 }), tier('currency->omen', 't1', { order: 3 }),
    tier('currency', 'locked', { editable: false }), tier('currency', 'byrules', { bases: [] }), tier('weird->thing', 'x'),
  ] }] };
  const groups = L.buildGroups(view);
  assert.deepEqual(groups.map((g) => g.id), ['currency', 'specialcur', 'misc']);
  assert.deepEqual(groups[0].tiers.map((t) => t.tier).slice(0, 2), ['locked', 'byrules'], 'screen order follows the file order');
  assert.equal(groups[1].subs[0].label, 'lf.sub.omens');
  assert.deepEqual([groups[2].subs[0].label, groups[2].subs[0].text], ['', 'weird->thing'], 'an unknown kind shows its technical name');
  assert.equal(L.groupLabelKey('currency->splinter'), 'lf.cat.maps');
  assert.deepEqual(L.moveTargets(groups, groups[0].tiers.find((t) => t.tier === 's')).map((t) => t.tier), ['a'], 'not itself, locked or rule-only tiers');
  assert.equal(L.tierName('currency->omen', 't1'), 'omen › t1');
  assert.deepEqual(L.describeIntent({ type: 'move-base', base: 'B', from: 's' }), { key: 'lf.chg.move', params: { base: 'B', from: 's' } });
  assert.equal(L.describeIntent({ type: 'set-visibility', visibility: 'Hide' }).key, 'lf.chg.hide');
  const list = [{ target: { type: 'currency' } }, { target: { type: 'gems' } }];
  assert.deepEqual(L.resetIntents(list, ['gems']), [list[0]]);
  assert.deepEqual(L.resetIntents(list), []);
  assert.equal(L.sizeClass({ fontSize: 45 }), 'fs-xl');
  assert.equal(L.sizeClass({}), 'fs-sm');
  assert.ok(L.lookOf({ text: [255, 0, 0, 255] }).startsWith('color:rgba(255, 0, 0, 1.00)'));
});

// GdE 0.8.1/0.8.2: sound per tier, look changes, copy/paste of a tier's look, earlier rules that take items first
test('sound, look and overrides', () => {
  const text = [
    'Show # $type->campaign $tier->early', '\tAreaLevel <= 64', '\tBaseType == "Iron Ring"', '\tPlayAlertSoundPositional 2 200', '\tSetFontSize 30', '',
    'Show # $type->rings $tier->t1', '\tBaseType == "Iron Ring" "Gold Ring"', '\tPlayAlertSound 1 300', '\tCustomAlertSound "x.mp3" 100', '\tMinimapIcon 0 Red Star', '\tPlayEffect Red Temp', '',
  ].join('\n');
  const f = parseFilter(text);
  const view = L.buildView(f);
  const tiers = view.categories.flatMap((c) => c.tiers);
  const t1 = tiers.find((t) => t.tier === 't1');
  assert.deepEqual(t1.style.customSound, { file: 'x.mp3', volume: 100 });
  assert.equal(t1.overrides.length, 1, 'the campaign rule takes Iron Ring first');
  assert.deepEqual(t1.overrides[0].bases, ['Iron Ring']);
  assert.deepEqual(L.situationOf(t1.overrides[0].when[0]), { key: 'lf.ov.campaign', n: 64 });
  const target = { type: 'rings', tier: 't1' };
  const one = L.applyIntents(f, [L.validateIntent({ type: 'set-sound', target, sound: { kind: 'game', id: 6, volume: 200 } })]);
  const out = serializeFilter(one.filter);
  assert.ok(/\tPlayAlertSound 6 200\n\tMinimapIcon/.test(out) && !/CustomAlertSound/.test(out), 'one alert, in place of the first');
  const pos = serializeFilter(L.applyIntents(f, [{ type: 'set-sound', target: { type: 'campaign', tier: 'early' }, sound: { kind: 'game', id: 3, volume: 300 } }]).filter);
  assert.ok(/PlayAlertSoundPositional 3 300/.test(pos), 'positional stays positional');
  const off = serializeFilter(L.applyIntents(f, [{ type: 'set-sound', target, sound: null }]).filter);
  assert.ok(!/AlertSound/.test(off.split('$tier->t1')[1]));
  assert.equal(L.validateIntent({ type: 'set-sound', target, sound: { kind: 'custom', file: '../x.mp3', volume: 100 } }), null, 'no paths');
  assert.equal(L.validateIntent({ type: 'set-sound', target, sound: { kind: 'game', id: 17, volume: 100 } }), null);
  assert.ok(L.validateIntent({ type: 'set-action', target, action: 'MinimapIcon', values: ['-1'] }));
  const noIcon = L.buildView(L.applyIntents(f, [{ type: 'set-action', target, action: 'MinimapIcon', values: ['-1'] }, { type: 'set-action', target, action: 'PlayEffect', values: ['None'] }]).filter);
  const st = noIcon.categories.flatMap((c) => c.tiers).find((t) => t.tier === 't1').style;
  assert.ok(!st.minimap && !st.effect, 'switched off');
  assert.deepEqual(L.colorValues('#ff8000', 128), ['255', '128', '0', '128']);
  assert.equal(L.toHex([255, 128, 0]), '#ff8000');
  assert.equal(L.toPercent([0, 0, 0, 255]), 100);
  const early = tiers.find((t) => t.tier === 'early');
  const paste = L.pasteIntents(t1.style, early);
  assert.ok(paste.some((i) => i.type === 'set-action' && i.action === 'MinimapIcon' && i.values.join(' ') === '0 Red Star'));
  assert.ok(paste.some((i) => i.type === 'set-action' && i.action === 'SetFontSize' && i.values.length === 0), 'font size removed: source has none');
  assert.ok(paste.some((i) => i.type === 'set-sound' && i.sound.id === 1));
  assert.equal(L.withoutLook([...paste, { type: 'set-visibility', target: { type: 'campaign', tier: 'early' }, visibility: 'Hide' }], { type: 'campaign', tier: 'early' }).length, 1);
  assert.equal(L.describeIntent({ type: 'set-sound', sound: { kind: 'game', id: 2, volume: 300 } }).key, 'lf.chg.soundGame');
  assert.equal(L.describeIntent({ type: 'set-action', action: 'PlayEffect', values: ['None'] }).key, 'lf.chg.beamOff');
  assert.equal(L.intentKey({ type: 'set-sound', target }), 'sound|rings|t1');
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `gde lootfilter check: ok (${checked} testes)`);
if (errors) process.exit(1);
