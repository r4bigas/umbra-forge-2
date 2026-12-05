// Self-check for the Economia tab's logic (ported from Guia do Exilado). Run: node tools/gde_economy_check.mjs
import assert from 'node:assert/strict';
import * as E from '../forge/js/gde/econ-core.js';

// leagues: saved one wins, else the current indexed softcore league, else the first softcore
const idx = [
  { name: 'Forbidden Rites', url: 'forbiddenrites', displayName: 'Forbidden Rites', hardcore: false, indexed: false },
  { name: 'Runes of Aldur', url: 'runesofaldur', displayName: 'Runes of Aldur', hardcore: false, indexed: true },
  { name: 'HC Runes of Aldur', url: 'runesofaldurhc', hardcore: true, indexed: true },
  { name: 'Standard', url: 'standard', hardcore: false, indexed: true },
];
assert.equal(E.pickLeague(idx, '').league, 'Runes of Aldur');
assert.equal(E.pickLeague(idx, 'Standard').league, 'Standard');
assert.equal(E.pickLeague(idx, 'Gone League').league, 'Runes of Aldur');
assert.equal(E.pickLeague(idx.map((l) => ({ ...l, indexed: false })), '').league, 'Forbidden Rites');
assert.equal(E.pickLeague([], '').league, 'Standard');
assert.equal(E.pickLeague(idx, '').list[2].text, 'HC Runes of Aldur'); // no displayName: the name
assert.equal(E.itemUrl('runesofaldurhc', 'SoulCores', 'soul-core-of-x'), 'https://poe.ninja/poe2/economy/runesofaldurhc/soul-cores/soul-core-of-x');
assert.equal(E.overviewUrl('HC Runes of Aldur', 'Currency'), 'https://poe.ninja/poe2/api/economy/exchange/current/overview?league=HC%20Runes%20of%20Aldur&type=Currency');

// 7-day series: cumulative % change back to prices; the last point is today's price
const s = E.series(2, 100, [0, 50, 100]);
assert.deepEqual(s, [1, 1.5, 2]);
assert.deepEqual(E.series(2, null, [1]), []);
assert.deepEqual(E.series(2, -100, [1]), []);
assert.deepEqual(E.series(2, 5, []), []);

// overview parsing (shape of /poe2/api/economy/exchange/current/overview)
const j = {
  core: { rates: { exalted: 500, chaos: 8 }, primary: 'divine' },
  items: [
    { id: 'divine', name: 'Divine Orb', image: '/gen/d.png', detailsId: 'divine-orb' },
    { id: 'exalted', name: 'Exalted Orb', image: '/gen/e.png', detailsId: 'exalted-orb' },
    { id: 'chaos', name: 'Chaos Orb', image: '', detailsId: 'chaos-orb' },
    { id: 'mirror', name: 'Mirror of Kalandra', image: '/gen/m.png', detailsId: 'mirror' },
  ],
  lines: [
    { id: 'exalted', primaryValue: 0.002, sparkline: { totalChange: 0, data: [0, 0] } },
    { id: 'chaos', primaryValue: 0.125, sparkline: { totalChange: -20, data: [10, -20] } },
    { id: 'mirror', primaryValue: 900 },
  ],
};
const { rows, rates } = E.parseOverview('Currency', j);
assert.equal(rates.exalted, 500);
assert.equal(rows.length, 4); // Divine added with value 1
const by = Object.fromEntries(rows.map((r) => [r.id, r]));
assert.equal(by.divine.div, 1);
assert.equal(by.divine.ex, 500);
assert.equal(by.exalted.icon, 'https://web.poecdn.com/gen/e.png');
assert.equal(by.chaos.icon, '');
assert.equal(by.chaos.ex, 62.5);
assert.equal(by.mirror.change, null);
assert.deepEqual(by.mirror.series, []);
assert.equal(by.chaos.series.length, 2);

// sort: numbers descending first; nulls last when descending; name ascending first
const order = (k, d) => E.sortRows(rows, k, d).map((r) => r.id).join(',');
assert.equal(order('div', true), 'mirror,divine,chaos,exalted');
assert.equal(order('div', false), 'exalted,chaos,divine,mirror');
assert.equal(order('name', false), 'chaos,divine,exalted,mirror');
assert.equal(order('change', true).split(',').slice(0, 2).join(','), 'exalted,chaos');
assert.deepEqual(E.nextSort({ key: 'div', desc: true }, 'div'), { key: 'div', desc: false });
assert.deepEqual(E.nextSort({ key: 'div', desc: true }, 'name'), { key: 'name', desc: false });
assert.deepEqual(E.nextSort({ key: 'name', desc: false }, 'ex'), { key: 'ex', desc: true });

// visible rows: search spans all loaded categories; favourites keep their order and skip unloaded ones
const data = { Currency: rows, Runes: [{ kind: 'Runes', id: 'r1', name: 'Iron Rune', div: 0.01, ex: 5, change: 1, series: [] }] };
assert.deepEqual(E.visibleRows(data, 'Currency', [], ' ORB ').map((r) => r.id).sort(), ['chaos', 'divine', 'exalted']);
assert.deepEqual(E.visibleRows(data, 'Runes', [], 'rune').map((r) => r.id), ['r1']);
// GdE 0.7.0: a favourite without a price (not listed, or its category failed) stays in the list, marked; one still loading waits
{
  const favs = [{ k: 'Runes', id: 'r1' }, { k: 'Essences', id: 'x', n: 'Essence of X' }, { k: 'Currency', id: 'chaos' }, { k: 'Runes', id: 'gone' }];
  const rows = E.visibleRows(data, 'fav', favs, '');
  assert.deepEqual(rows.map((r) => [r.id, !!r.noPrice]), [['r1', false], ['x', true], ['chaos', false], ['gone', true]]);
  assert.equal(rows[1].name, 'Essence of X', 'the saved name');
  assert.deepEqual(E.visibleRows(data, 'fav', favs, '', true).map((r) => r.id), ['r1', 'chaos', 'gone'], 'category still loading: wait');
}
assert.equal(E.visibleRows(data, 'Breach', [], '').length, 0);

// converter: through Divine values
assert.equal(E.convert(rows, 'divine', 'exalted', 1), 500);
assert.equal(E.convert(rows, 'chaos', 'exalted', 2), 125);
assert.equal(E.convert(rows, 'divine', 'nope', 1), null);

// quick quotes
assert.deepEqual(E.quotes(rows, rates).map((q) => q.text), ['500 ex', '62,5 ex', '900 div']);
assert.deepEqual(E.quotes([], {}), []);

// number format (pt-BR, precision by size)
assert.equal(E.fmt(1234.4), '1.234');
assert.equal(E.fmt(12.34), '12,3');
assert.equal(E.fmt(0.12345), '0,12');
assert.equal(E.fmt(0.0039123), '0,0039', 'tiny prices keep two significant digits (GdE 0.7.0)');
assert.equal(E.pctText(12.4), '+12%');
assert.equal(E.pctText(-3.6), '-4%');
assert.equal(E.pctText(null), '—');

// sparkline and chart
assert.equal(E.sparkPath([1]), '');
assert.equal(E.sparkPath([1, 2]), 'M0.0 19.0 L70.0 1.0');
assert.equal(E.sparkPath([3, 3]), 'M0.0 19.0 L70.0 19.0');
assert.equal(E.chartModel(by.mirror), null);
const c = E.chartModel({ series: [1, 2, 3], change: 5 }, new Date(2026, 10, 29));
assert.equal(c.up, true);
assert.equal(c.grid.length, 4);
assert.equal(c.labels.length, 3);
assert.match(c.labels[2].text, /29/);
assert.match(c.labels[0].text, /27/);
assert.ok(c.line.startsWith('M8.0 '));
assert.equal(E.chartModel({ series: [2, 1], change: -1 }).up, false);

console.log('gde_economy_check: ok');
