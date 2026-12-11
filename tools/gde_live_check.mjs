// Live search (forge/js/gde/live-core.js, ported from Guia do Exilado 0.8.1): trade links, the searches' life (socket
// events, retries, 30-minute run, pauses), the fetch batches and the card rows. Fake socket, fetch and clock.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import * as L from '../forge/js/gde/live-core.js';

// ---------------------------------------------------------------- links
assert.deepEqual(L.parseLink('https://www.pathofexile.com/trade2/search/poe2/Rise%20of%20the%20Abyssal/AbC123xy'), { league: 'Rise of the Abyssal', searchId: 'AbC123xy' });
assert.deepEqual(L.parseLink('https://pathofexile.com/trade2/search/poe2/Standard/AbC123xy/live'), { league: 'Standard', searchId: 'AbC123xy' });
assert.equal(L.parseLink('https://www.pathofexile.com/trade/search/Standard/AbC123xy'), null, 'PoE1 links are not PoE2');
assert.equal(L.parseLink('https://evil.example/trade2/search/poe2/Standard/AbC123xy'), null);
const q = { query: { status: { option: 'online' }, type: 'Gold Ring' }, sort: { price: 'asc' } };
assert.deepEqual(L.parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard?q=' + encodeURIComponent(JSON.stringify(q))), { league: 'Standard', query: q });
assert.deepEqual(L.parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard?q=' + encodeURIComponent(JSON.stringify(q.query))).query, q, 'only the query part');
const packed = gzipSync(Buffer.from(JSON.stringify(q))).toString('base64url');
const pl = L.parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard/' + packed);
assert.equal(pl.league, 'Standard');
assert.ok(pl.packed.startsWith('H4sI'));
assert.deepEqual(await L.unpackQuery(pl.packed), q, 'PoB / share links carry the gzipped query');
const mp = L.withMaxPrice(q, { amount: 2, currency: 'divine' });
assert.deepEqual(mp.query.filters.trade_filters.filters.price, { max: 2, option: 'divine' });
assert.equal(q.query.filters, undefined, 'the original query is not changed');
assert.equal(L.withMaxPrice(q, null), q);

// ---------------------------------------------------------------- searches
function rig({ signed = true } = {}) {
  let t = 0;
  const timers = new Map();
  let seq = 0;
  const log = { opened: [], closed: [], fetched: [], found: [], warned: [], changes: 0 };
  const fetchQueue = [];
  const live = new L.LiveSearches({
    open: async (s) => { log.opened.push(s.id); },
    close: (id) => log.closed.push(id),
    fetchNew: async (s, what) => { log.fetched.push(what); const next = fetchQueue.shift(); if (next instanceof Error) throw next; return next ?? (what.ids ?? []).map((id) => ({ id, item: {}, listing: {} })); },
    canSign: async () => signed,
    onChange: () => { log.changes++; },
    onFound: (id, rows) => log.found.push([id, rows.map((r) => r.id)]),
    onWarn: (id) => log.warned.push(id),
    now: () => t,
    timers: { set: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: t + ms }); return id; }, clear: (id) => timers.delete(id) },
    jitter: () => 0,
  });
  const advance = async (ms) => {
    t += ms;
    for (const [id, x] of [...timers].sort((a, b) => a[1].at - b[1].at)) { if (x.at <= t && timers.has(id)) { timers.delete(id); await x.fn(); } }
    await new Promise((r) => setTimeout(r, 0));
  };
  return { live, log, advance, fetchQueue, get t() { return t; } };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  const { live, log, advance } = rig();
  const id = await live.add({ league: 'Standard', searchId: 'AbC123xy', name: 'Rings' });
  assert.deepEqual(log.opened, [id]);
  assert.equal(live.get(id).status, 'connecting');
  live.onSocket({ id, state: 'live' });
  assert.equal(live.get(id).status, 'live');
  assert.equal(live.get(id).expiresAt, L.RUN_MS);
  live.onSocket({ id, ids: ['aa', 'bb'] });
  await tick();
  assert.deepEqual(log.found, [[id, ['aa', 'bb']]]);
  live.onSocket({ id, ids: ['aa', 'cc'] });
  await tick();
  assert.deepEqual(log.found[1], [id, ['cc']], 'a listing is shown once');
  assert.equal(live.get(id).found, 3);
  live.onSocket({ id, token: 'x'.repeat(20) });
  await tick();
  assert.deepEqual(log.fetched.at(-1), { token: 'x'.repeat(20) });
  // dropped socket: retries with backoff, then live again
  live.onSocket({ id, state: 'closed' });
  assert.equal(live.get(id).status, 'retrying');
  await advance(L.RETRY_MS[0]);
  assert.equal(log.opened.length, 2, 'reconnected after the first wait');
  live.onSocket({ id, state: 'live' });
  // the 30 minutes: warned 2 minutes before, then paused until a click
  await advance(L.RUN_MS - L.WARN_MS);
  assert.deepEqual(log.warned, [id]);
  await advance(L.WARN_MS);
  assert.equal(live.get(id).status, 'paused');
  assert.equal(live.get(id).reason, 'time');
  assert.ok(log.closed.includes(id), 'the socket is closed when paused');
  live.onSocket({ id, ids: ['dd'] });
  await tick();
  assert.equal(log.found.length, 2, 'nothing more while paused');
  await live.renew(id);
  assert.equal(live.get(id).status, 'connecting');
  live.remove(id);
  assert.equal(live.list().length, 0);
}
{
  const { live } = rig({ signed: false });
  const id = await live.add({ league: 'Standard', searchId: 'AbC123xy' });
  assert.equal(live.get(id).reason, 'login', 'signed out: paused at once');
  await assert.rejects(live.add({ league: 'Standard', searchId: 'AbC123xy' }), /duplicate/);
  await live.add({ league: 'Standard', searchId: 'Other1' });
  await live.add({ league: 'Standard', searchId: 'Other2' });
  await assert.rejects(live.add({ league: 'Standard', searchId: 'Other3' }), /full/);
  await assert.rejects(live.add({ league: 'Standard', searchId: 'a/b' }), /invalid/);
}
{
  const { live, advance } = rig();
  const id = await live.add({ league: 'Standard', searchId: 'AbC123xy' });
  for (let i = 0; i < L.MAX_RETRIES; i++) { live.onSocket({ id, state: 'closed' }); await advance(60_000 * 2); }
  live.onSocket({ id, state: 'closed' });
  assert.equal(live.get(id).reason, 'failed', 'gives up after the retries');
}
{
  const { live, fetchQueue } = rig();
  const id = await live.add({ league: 'Standard', searchId: 'AbC123xy' });
  live.onSocket({ id, state: 'live' });
  fetchQueue.push(new Error('limit:60'));
  live.onSocket({ id, ids: ['aa'] });
  await tick();
  assert.equal(live.get(id).reason, 'failed', 'rate limited: pause instead of asking again');
}
{
  const { live, fetchQueue } = rig();
  const id = await live.add({ league: 'Standard', searchId: 'AbC123xy' });
  live.onSocket({ id, state: 'live' });
  fetchQueue.push(new Error('loginExpired'));
  live.onSocket({ id, ids: ['aa'] });
  await tick();
  assert.equal(live.get(id).reason, 'login');
}

// ---------------------------------------------------------------- rows
const jwt = (exp) => 'h.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.s';
assert.equal(L.tokenExp(jwt(1000)), 1_000_000);
assert.equal(L.tokenExp('nope'), 0);
const row = L.toRow({ id: 's1', name: 'Rings', league: 'Standard' }, {
  id: 'abc', item: { name: 'Gloom Loop', typeLine: 'Gold Ring', rarity: 'Rare', icon: 'https://evil/x.png', ilvl: 80 },
  listing: { price: { amount: 3, currency: 'divine' }, account: { name: 'acc', lastCharacterName: 'Seller', online: true }, hideout_token: jwt(500), whisper: '@Seller Hi, I would like to buy\nsecond line' },
}, 100);
assert.equal(row.icon, '', 'icons only from the game CDN');
assert.equal(row.whisper, '@Seller Hi, I would like to buy');
assert.equal(row.seller, 'Seller');
assert.equal(row.tokenExp, 500_000);
assert.ok(L.onCard(row, 499_000) && !L.onCard(row, 500_000));
const noTok = { ...row, travel: '', tokenExp: 0 };
assert.ok(L.onCard(noTok, 100 + L.CARD_ROW_MS - 1) && !L.onCard(noTok, 100 + L.CARD_ROW_MS));
assert.equal(L.toRow({ id: 's1' }, { id: 'x', listing: { whisper: '@a\u0007b c' } }, 0).whisper, '', 'no control characters in a whisper');
assert.deepEqual(L.mergeFound([{ key: 'b' }, { key: 'c' }], [{ key: 'a' }, { key: 'b' }]).map((r) => r.key), ['b', 'c', 'a']);
assert.equal(L.statusKey({ status: 'paused', reason: 'login' }), 'live.reason.login');
assert.equal(L.statusKey({ status: 'live' }), 'live.status.live');
assert.equal(L.clock(61_000), '1:01');

console.log('gde live check: ok');
