// Self-check for the PoB2 item comparison (forge/js/gde/compare-core.js, ported from Guia do Exilado 0.7.0 / ExileLens).
// Run: node tools/gde_compare_check.mjs
// Fixtures are real answers of the engine's compare_item (tests/reference/attack.xml with a rare helmet in the map
// context and a rare ring in the build context), captured from the dev server.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../forge/js/gde/compare-core.js';

const fixture = (n) => JSON.parse(readFileSync(new URL(`../tests/fixtures/${n}.json`, import.meta.url), 'utf8'));
const pt = Object.fromEntries([...readFileSync(new URL('../forge/js/i18n/pt.js', import.meta.url), 'utf8').matchAll(/^\s*'(compare\.[^']+)': '((?:[^'\\]|\\.)*)'/gm)].map((m) => [m[1], m[2].replace(/\\'/g, "'")]));
const t = (k, p = {}) => (pt[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => p[x] ?? `{${x}}`);

// helmet: loses the lightning cap and the attributes the other items need -> not viable, score 0, warnings shown
const helm = fixture('compare_helmet');
const [h] = C.evaluateAll(helm);
assert.equal(h.slot, 'Helmet');
assert.equal(h.verdict, 'NOT_VIABLE');
assert.equal(h.score, 0);
assert.ok(h.warnings.some((w) => w.code === 'RES_CAP_LOST' && w.metric === 'lightning_res'));
assert.equal(h.primaryField, 'CombinedDPS'); // a player attack: the combined DPS
const dps = h.rows.find((r) => r.key === 'primary_offense');
assert.equal(dps.direction, 'negative');
assert.ok(Math.abs(dps.percent_delta + 17.98) < 0.05, `dps change ${dps.percent_delta}`);
// every row has a translated label and a delta text
for (const r of h.rows) {
  assert.notEqual(C.rowLabel(t, r), 'compare.row.' + r.key, `label of ${r.key}`);
  assert.match(C.rowDelta(r, 'pt-BR'), /^[+−]?[\d.,]+\s?(mil|mi)?%?$/, `delta of ${r.key}: ${C.rowDelta(r, 'pt-BR')}`);
}
// warnings read as sentences, with the numbers
const capLost = h.warnings.find((w) => w.code === 'RES_CAP_LOST');
assert.equal(C.warningText(t, capLost), 'Resistência a Raio sai do limite: 75% → 51% (limite 75%)');
for (const w of h.warnings) assert.ok(!/\{|compare\./.test(C.warningText(t, w)), C.warningText(t, w));
// headline: damage moved more than the noise floor
assert.equal(C.headlineRow(h.rows).key, 'primary_offense');
// compact rows for a helmet: EHP first, then what changed (at most 3)
const short = C.compactRows(h.rows, 'Helmet');
assert.ok(short.length <= 3 && short[0].key === 'ehp', short.map((r) => r.key).join());
assert.match(C.summaryText(t, h.rows), /^Perde .+, mas ganha .+\.$/);
assert.equal(C.rowTone(h.rows.find((r) => r.key === 'lightning_res')), 'neg');

// ring: fits both ring slots; the list comes best first and the first is the recommendation
const ring = fixture('compare_ring');
const rs = C.evaluateAll(ring);
assert.deepEqual(rs.map((r) => r.slot).sort(), ['Ring 1', 'Ring 2']);
for (let i = 1; i < rs.length; i++) {
  const [a, b] = [rs[i - 1], rs[i]];
  assert.ok((C.PUBLIC_VERDICT_ORDER[a.verdict] ?? 99) <= (C.PUBLIC_VERDICT_ORDER[b.verdict] ?? 99), 'verdict order');
}
assert.ok(rs.every((r) => typeof r.score === 'number' && r.score >= 0 && r.score <= 100));
assert.ok(rs.every((r) => t('compare.verdict.' + r.verdict) !== 'compare.verdict.' + r.verdict), 'every verdict has a label');

// a slot the engine could not compute stays in the list, last, as not evaluated
const broken = C.evaluateAll({ ...ring, slots: [{ ...ring.slots[0], candidate: null, error: 'boom' }, ring.slots[1]] });
assert.equal(broken.at(-1).verdict, 'NOT_EVALUATED');
assert.equal(broken.at(-1).error, 'boom');

// texts
assert.deepEqual(C.itemTitle({ name: 'Grim Visor, Corsair Cap', base: 'Corsair Cap' }), { name: 'Grim Visor', base: 'Corsair Cap' });
assert.deepEqual(C.itemTitle({ name: 'Corsair Cap', base: 'Corsair Cap' }), { name: 'Corsair Cap', base: '' });
assert.equal(C.slotLabel(t, 'Ring 2'), t('compare.slot.ring2'));
assert.equal(C.slotLabel(t, 'Socket 3'), t('compare.slot.socket', { n: '3' }));
assert.equal(C.rowDelta({ key: 'fire_res', absolute_delta: 12, percent_delta: null }, 'en'), '+12%');
assert.equal(C.rowDelta({ key: 'life', absolute_delta: -50, percent_delta: -4.04 }, 'en'), '−4.0%');
assert.equal(C.isResLow('chaos', 10), false);
assert.equal(C.isResLow('fire', 74.6), false);
assert.equal(C.isResLow('fire', 70), true);

// engine errors come as codes the card translates
assert.equal(C.errorCode(new Error('runtime error: COMPARE:NO_BUILD\nstack traceback: ...')), 'NO_BUILD');
assert.equal(C.errorCode('something else'), 'generic');
for (const code of ['NO_BUILD', 'NO_SLOT', 'ITEM_PARSE_FAILED', 'NO_ENGINE']) {
  assert.ok(pt[`compare.err.${code}.title`] && pt[`compare.err.${code}.body`], code);
}
// the engine raises exactly these codes
const lua = readFileSync(new URL('../app/engine/api.lua', import.meta.url), 'utf8');
assert.deepEqual([...new Set([...lua.matchAll(/COMPARE:([A-Z_]+)/g)].map((m) => m[1]))].sort(), ['ITEM_PARSE_FAILED', 'NO_BUILD', 'NO_SLOT']);

console.log('gde compare check: ok');
