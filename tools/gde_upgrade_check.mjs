// Self-check for "Buscar upgrade" (forge/js/gde/upgrade-core.js, ported from Guia do Exilado 0.7.0).
// Run: node tools/gde_upgrade_check.mjs
// The fixture is a real generate_query answer of the engine (tests/reference/attack.xml, Helmet); the trade site is faked.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as U from '../forge/js/gde/upgrade-core.js';

const fixture = () => JSON.parse(readFileSync(new URL('../tests/fixtures/upgrade_query_helmet.json', import.meta.url), 'utf8'));

// anonymous query: a "count" of the 12 mods with the biggest mean gain, at least 3, sorted by the best explicit mod
const gen = U.normalizeAnonymousQuery(fixture());
const stats = gen.anonymous_post_body.query.stats;
assert.equal(stats[0].type, 'count');
assert.equal(stats[0].filters.length, 12);
assert.deepEqual(stats[0].value, { min: 3 });
const byGain = fixture().mod_weights.filter((w) => w.weight > 1e-4 && w.mean_stat_diff > 0.01).sort((a, b) => b.mean_stat_diff - a.mean_stat_diff || b.weight - a.weight);
assert.deepEqual(stats[0].filters.map((f) => f.id), [...new Set(byGain.map((w) => w.id))].slice(0, 12));
const firstExplicit = stats[0].filters.find((f) => f.id.startsWith('explicit.')).id;
assert.deepEqual(gen.anonymous_post_body.sort, { [`stat.${firstExplicit}`]: 'desc' });
assert.equal(gen.mod_weights.filter((w) => w.included_in_anon).length, 12);
// weapons keep the engine's own anonymous query
const weapon = { ...fixture(), is_weapon: true };
assert.deepEqual(U.normalizeAnonymousQuery(structuredClone(weapon)).anonymous_post_body, weapon.anonymous_post_body);
// jewels ask for 2 mods
assert.deepEqual(U.normalizeAnonymousQuery({ ...fixture(), category_query: 'jewel' }).anonymous_post_body.query.stats[0].value, { min: 2 });

// helpers
assert.equal(U.withMin(gen.post_body, 10).query.stats[0].value.min, 10);
assert.equal(gen.post_body.query.stats[0].value.min > 10, true, 'withMin copies');
const reduced = U.reduceStatFilters({ query: { stats: [{ type: 'count', value: { min: 8 }, filters: Array.from({ length: 9 }, (_, i) => ({ id: 'x' + i })) }] } }, 6);
assert.equal(reduced.query.stats[0].filters.length, 6);
assert.equal(reduced.query.stats[0].value.min, 6);
assert.equal(U.reduceStatFilters(reduced, 6), null);
assert.equal(U.limitWait(new Error('{"tradeError":"wait:4","retry":4}')), 4);
assert.equal(U.limitWait(new Error('{"tradeError":"limit:60","retry":60}')), 60);
assert.equal(U.limitWait(new Error('{"tradeError":"offline","retry":0}')), 0);
assert.equal(U.errText(new Error('{"tradeError":"Unknown sort key","retry":0}')), 'Unknown sort key');
assert.equal(U.entryWeight({ item: { pseudoMods: ['Sum: 123.5'] } }), 123.5);
assert.deepEqual(U.divineRates({ lines: { exalted: { value: 0.004 }, junk: { value: 0 } } }), { divine: 1, exalted: 0.004 });
assert.equal(U.scoreTone(1), 'good');
assert.equal(U.scoreTone(-1), 'bad');
assert.equal(U.scoreTone(0.01), 'mid');

// sort modes
const items = [
  { id: 'a', stat_value: 1, dps_pct: 5, ehp_pct: 0, price_div: 10 },
  { id: 'b', stat_value: 3, dps_pct: 1, ehp_pct: 9, price_div: 100 },
  { id: 'c', stat_value: 2, dps_pct: 9, ehp_pct: 1, price_div: null },
];
assert.deepEqual(U.sortItems(items, 'statValue').map((x) => x.id), ['b', 'c', 'a']);
assert.deepEqual(U.sortItems(items, 'dps').map((x) => x.id), ['c', 'a', 'b']);
assert.deepEqual(U.sortItems(items, 'ehp').map((x) => x.id), ['b', 'c', 'a']);
assert.deepEqual(U.sortItems(items, 'price').map((x) => x.id), ['a', 'b', 'c']);
assert.deepEqual(U.sortItems(items, 'weight').map((x) => x.id), ['a', 'b', 'c']);

// fake trade site: counts requests, answers with `total` listings
function site(totals, opts = {}) {
  const log = [];
  const req = async (cmd, a) => {
    log.push(cmd);
    if (cmd === 'price_search') {
      if (opts.failSort && Object.keys(a.query.sort ?? {}).some((k) => k.startsWith('stat.'))) throw new Error('{"tradeError":"Unknown sort key","retry":0}');
      const min = a.query.query.stats[0].value?.min;
      const total = typeof totals === 'function' ? totals(min) : totals;
      return { id: 'q' + min, total, result: Array.from({ length: Math.min(total, 100) }, (_, i) => (i + 1).toString(16).padStart(8, '0')) };
    }
    return a.ids.map((id) => ({ id, item: { pseudoMods: [`Sum: ${200 - Number.parseInt(id, 16)}`] } }));
  };
  return { req, log };
}
// anonymous count query, 3 pages: one search, three fetches of 10
{
  const s = site(500);
  const progress = [];
  const out = await U.searchUpgrades({ gen: U.normalizeAnonymousQuery(fixture()), league: 'Standard', pages: 3, authed: false, req: s.req, progress: (p) => progress.push(p.stage) });
  assert.equal(out.items.length, 30);
  assert.deepEqual(s.log, ['price_search', 'price_fetch', 'price_fetch', 'price_fetch']);
  assert.deepEqual([...new Set(progress)], ['searching', 'fetching']);
}
// too few listings: asks for one mod less (3 -> 2 -> 1), at most three more searches
{
  const s = site((min) => (min >= 3 ? 4 : min === 2 ? 8 : 40));
  const out = await U.searchUpgrades({ gen: U.normalizeAnonymousQuery(fixture()), league: 'Standard', pages: 2, authed: false, req: s.req });
  assert.equal(out.body.query.stats[0].value.min, 1);
  assert.equal(s.log.filter((c) => c === 'price_search').length, 3);
  assert.equal(out.items.length, 20);
}
// the site refuses the stat sort: tries again sorted by price
{
  const s = site(50, { failSort: true });
  const out = await U.searchUpgrades({ gen: U.normalizeAnonymousQuery(fixture()), league: 'Standard', pages: 1, authed: false, req: s.req });
  assert.deepEqual(out.body.sort, { price: 'asc' });
  assert.equal(s.log.filter((c) => c === 'price_search').length, 2);
}
// signed in: weighted query, 10000+ listings raise the minimum halfway to the best one, then the result is used
{
  const s = site((min) => (min > 120 ? 300 : 10000));
  const out = await U.searchUpgrades({ gen: fixture(), league: 'Standard', pages: 1, authed: true, req: s.req });
  assert.equal(out.body.query.stats[0].type, 'weight');
  assert.ok(out.body.query.stats[0].value.min > 120, String(out.body.query.stats[0].value.min));
  assert.equal(out.items.length, 10);
}
// pages are capped
{
  const s = site(1000);
  const out = await U.searchUpgrades({ gen: U.normalizeAnonymousQuery(fixture()), league: 'Standard', pages: 99, authed: false, req: s.req });
  assert.equal(out.items.length, U.MAX_PAGES * 10);
}

// a pasted trade link is searched once, as it is (GdE 0.8.0 evaluate-url)
{
  const s = site((min) => (min > 120 ? 300 : 10000));
  const out = await U.searchUpgrades({ gen: { post_body: fixture().post_body, anonymous_post_body: fixture().post_body }, league: 'Standard', pages: 1, authed: true, req: s.req, adjust: false });
  assert.equal(out.body.query.stats[0].value.min, fixture().post_body.query.stats[0].value.min);
  assert.equal(out.items.length, 10);
}
// advanced options (GdE 0.8.0)
assert.ok(U.isTradeSearchUrl('https://www.pathofexile.com/trade2/search/poe2/Standard/abc'));
assert.ok(U.isTradeSearchUrl(' https://br.pathofexile.com/trade2/search/poe2/Standard?q=x '));
assert.ok(!U.isTradeSearchUrl('https://evil.example/trade2/search/poe2/x'));
assert.ok(!U.isTradeSearchUrl('http://www.pathofexile.com/trade2/search/x'));
{
  let l = { required: [], blocked: [] };
  l = U.addConstraint(l, 'required', { id: 'explicit.a', text: 'A' }, '5');
  l = U.addConstraint(l, 'required', { id: 'explicit.a', text: 'A' }, '');
  assert.deepEqual(l.required, [{ id: 'explicit.a', text: 'A', min: 5 }]);
  l = U.addConstraint(l, 'blocked', { id: 'explicit.a', text: 'A' }, '');
  assert.deepEqual([l.required.length, l.blocked], [0, [{ id: 'explicit.a', text: 'A', min: null }]]);
  for (let i = 0; i < 7; i++) l = U.addConstraint(l, 'required', { id: 'x' + i }, null);
  assert.equal(l.required.length, U.MAX_CONSTRAINTS);
}
assert.deepEqual(U.cleanWeights([{ stat: 'Life', label: 'Life', weightMult: 9 }, { stat: 'Life', weightMult: 1 }, { foo: 1 }]), [{ stat: 'Life', label: 'Life', weightMult: 5 }]);
assert.deepEqual(U.cleanWeights([]), U.DEFAULT_WEIGHTS);

console.log('gde upgrade check: ok');
