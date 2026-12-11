// Ferramentas → Busca ao vivo, and the live search card over the game (F8, hotkey liveSearches). Ported from Guia do
// Exilado 0.8.1 (MIT: main/src/trade/trade-live-ipc.cjs, renderer/src/web/live-search). Up to 3 trade searches stay
// open on the site's own live socket (native/live.rs) while the player is signed in to the trade site; new listings
// show on a card over the game with "Ir ao hideout" (the site's Travel to Hideout) and "Sussurrar" (one chat message),
// each a player click. A search runs 30 minutes and then waits for a click to renew. Listings live in memory only.
import * as L from './live-core.js';
import { createPriceData } from './price-data.js';
import { gi } from './icons.js';
import { t } from '../i18n.js';
import { native } from '../native.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CARD_ROWS = 6;
const CARD_TICK_MS = 5000;
// a click this soon after a row arrived may have been meant for the game
const CLICK_GUARD_MS = 700;

let live = null;
let found = [];
const dismissed = new Set();
let auth = null;
let poeFocused = true;
let cardOpen = false;
let tick = null;
let prices = null;
let toast = null;
const listeners = new Set();
let lastError = '';

const currency = (id) => prices?.currency(id) ?? null;
function priceView(p) {
  if (!p) return null;
  const c = currency(p.currency);
  return { amount: p.amount, currency: p.currency, text: c?.text || p.currency, image: c?.image || '' };
}
/** What the page and the card see of a row (never the hideout token). */
const view = ({ travel, whisper, ...r }) => ({ ...r, price: priceView(r.price), canTravel: !!travel && (!r.tokenExp || r.tokenExp > Date.now()), canWhisper: !!whisper });
const warnKey = (s) => `warn:${s.id}:${s.expiresAt}`;
function warnings(now) {
  return (live?.list() ?? []).filter((s) => s.status !== 'paused' && s.expiresAt && s.expiresAt - now <= L.WARN_MS + 5000 && !dismissed.has(warnKey(s)))
    .map((s) => ({ id: s.id, name: s.name || s.league, expiresAt: s.expiresAt }));
}
const cardRows = (now) => found.filter((r) => !dismissed.has(r.key) && L.onCard(r, now));

export function liveState() {
  return { searches: (live?.list() ?? []).map((s) => ({ ...s, maxPrice: priceView(s.maxPrice) })), found: found.map(view), auth, max: L.MAX_SEARCHES, error: lastError };
}
export function onLiveChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function changed() {
  for (const fn of listeners) { try { fn(); } catch (e) { console.warn('live', e); } }
  refreshCard();
}

function cardPayload(extra = {}) {
  const now = Date.now();
  const rows = cardRows(now);
  return { searches: liveState().searches, rows: rows.slice(0, CARD_ROWS).map(view), more: Math.max(0, rows.length - CARD_ROWS), warnings: warnings(now), key: hotkey, ...extra };
}
let hotkey = 'F8';
function refreshCard(extra) {
  const p = cardPayload(extra);
  const busy = p.rows.length || p.warnings.length;
  if (busy && !tick) tick = setInterval(() => refreshCard(), CARD_TICK_MS);
  else if (!busy && tick) { clearInterval(tick); tick = null; }
  // a new listing or a note (Vigiar refused) pops the card; F8 or × closes it
  const pop = !!extra?.pop && (busy || !!extra.note);
  if (pop) cardOpen = true;
  const show = cardOpen;
  native.call('overlay_send', { kind: 'live', payload: { ...p, show } }).catch(() => {});
  native.call('overlay_show', { kind: 'live', show }).catch(() => {});
}

async function canSign() {
  auth = await native.call('trade_auth');
  return !!auth?.loggedIn;
}

function fetchNew(s, { ids, token }) {
  if (ids) return native.call('price_fetch', { ids, queryId: s.searchId });
  return native.call('live_fetch_token', { token, queryId: s.searchId });
}

function onFound(searchId, listings) {
  const s = live.get(searchId);
  if (!s) return;
  const at = Date.now();
  const rows = listings.map((r) => L.toRow(s, r, at)).filter((r) => r.key);
  if (!rows.length) return;
  found = L.mergeFound(rows, found);
  for (const fn of listeners) fn();
  // over the game the card pops up with a chime; in the app the tab shows them
  refreshCard(poeFocused ? { pop: true, ding: true } : undefined);
}

function onWarn() { refreshCard(poeFocused ? { pop: true } : undefined); }

function ensure() {
  if (live) return live;
  live = new L.LiveSearches({
    open: (s) => native.call('live_open', { id: s.id, league: s.league, searchId: s.searchId }),
    close: (id) => { native.call('live_close', { id }).catch(() => {}); },
    fetchNew, canSign, onChange: changed, onFound, onWarn,
  });
  native.call('price_data').then((d) => { prices = createPriceData(d); changed(); }).catch(() => {});
  return live;
}

const errCode = (e) => {
  const m = String(e?.code ?? e?.message ?? e);
  try { const j = JSON.parse(m); if (j?.tradeError) return j.tradeError; } catch { /* plain */ }
  return m;
};
function fail(e) {
  const c = errCode(e);
  lastError = ['invalid', 'full', 'duplicate', 'login', 'link', 'missing'].includes(c) ? c : 'failed';
  changed();
  return false;
}

/** A trade link (saved search, ?q= query or the packed PoB link). */
export async function addLink(url, name = '') {
  lastError = '';
  const l = L.parseLink(url);
  if (!l) return fail('link');
  try {
    if (l.searchId) { await ensure().add({ league: l.league, searchId: l.searchId, name }); return true; }
    const body = l.packed ? L.withQuery(l.league, await L.unpackQuery(l.packed)) : l;
    if (!body?.query) return fail('link');
    return addQuery(l.league, body.query, name, null);
  } catch (e) { return fail(e); }
}

/** A query (the price check's "Vigiar"): registered on the site first, then followed live. */
export async function addQuery(league, query, name = '', maxPrice = null) {
  lastError = '';
  try {
    if (!(await canSign())) return fail('login');
    if ((live?.list().length ?? 0) >= L.MAX_SEARCHES) return fail('full');
    const s = await native.call('price_search', { league, query: L.withMaxPrice(query, maxPrice) });
    if (!s?.id) return fail('failed');
    await ensure().add({ league, searchId: s.id, name, maxPrice });
    return true;
  } catch (e) { return fail(e); }
}

export const renewSearch = (id) => ensure().renew(id).catch(fail);
export function removeSearch(id) { ensure().remove(id); }
export function clearFound() { found = []; dismissed.clear(); changed(); }
export async function refreshAuth() { try { await canSign(); } catch { auth = null; } changed(); }

function rowOf(key) { return found.find((r) => r.key === key) ?? null; }
/** Ir ao hideout / Sussurrar: one player click each; a click right after the row arrived is ignored. */
export async function rowAction(key, what) {
  const r = rowOf(key);
  if (!r || Date.now() - r.at < CLICK_GUARD_MS) return null;
  if (what === 'travel') {
    if (!r.travel) return null;
    try {
      const x = await native.call('trade_travel', { token: r.travel });
      if (x?.success) { dismissed.add(r.key); r.travel = ''; }
      changed();
      return x?.success ? 'ok' : 'fail';
    } catch (e) { const c = errCode(e); return c === 'league' || c === 'login' ? c : 'fail'; }
  }
  if (what === 'whisper' && r.whisper) { await native.call('chat_send', { text: r.whisper }).catch(() => {}); return 'sent'; }
  return null;
}

export function startLive(c) {
  toast = c?.toast ?? null;
  if (!native.available()) return;
  native.on('native:live', (ev) => live?.onSocket(ev));
  native.on('native:env', (e) => { if (typeof e?.poeFocused === 'boolean') poeFocused = e.poeFocused; });
  native.useHotkeys('live', ['liveSearches']);
  native.on('native:hotkey', (h) => { if (h?.action === 'liveSearches') { cardOpen = !cardOpen; refreshCard(); } });
  native.on('native:overlay-msg', async (m) => {
    if (m.kind === 'price' && m.payload?.type === 'watch') {
      const p = m.payload;
      const ok = await addQuery(String(p.league || ''), p.query, String(p.name || ''), p.maxPrice ?? null);
      refreshCard({ pop: true, note: ok ? t('live.watchOk', { key: hotkey }) : t('live.err.' + lastError) });
      return;
    }
    if (m.kind !== 'live') return;
    const p = m.payload ?? {};
    if (p.type === 'close') { cardOpen = false; for (const r of cardRows(Date.now())) dismissed.add(r.key); for (const w of warnings(Date.now())) dismissed.add(warnKey(live.get(w.id) ?? w)); refreshCard(); }
    else if (p.type === 'dismiss') { dismissed.add(String(p.key)); refreshCard(); }
    else if (p.type === 'renew') renewSearch(String(p.id));
    else if (p.type === 'travel' || p.type === 'whisper') {
      const res = await rowAction(String(p.key), p.type);
      if (res && res !== 'sent' && res !== 'ok') refreshCard({ note: t('live.travel.' + res) });
    }
  });
  native.call('config_get').then((n) => { if (n?.hotkeys?.liveSearches) hotkey = n.hotkeys.liveSearches; }).catch(() => {});
}

// ---------------------------------------------------------------- Ferramentas → Busca ao vivo
export function mountLive(host) {
  lastError = ''; // an old refusal does not greet the next visit
  let draft = { url: '', name: '' };
  let busy = false;
  let note = '';
  const paint = () => {
    if (!host.isConnected) { off(); return; }
    const st = liveState();
    const now = Date.now();
    const login = st.auth?.loggedIn;
    const searches = st.searches.map((s) => `<li class="lv-s ${esc(s.status)}">
      <div><strong>${esc(s.name || s.league)}</strong><small>${esc(t(L.statusKey(s)))}${s.expiresAt ? ` · ${esc(t('live.left', { time: L.clock(s.expiresAt - now) }))}` : ''} · ${esc(t('live.found', { n: s.found }))}${s.maxPrice ? ` · ${esc(t('live.max', { n: s.maxPrice.amount, cur: s.maxPrice.text }))}` : ''}</small></div>
      <button type="button" class="btn sm ghost" data-act="renew" data-id="${esc(s.id)}" title="${esc(t('live.renewTip'))}">${gi('reset', 14)} ${esc(t(s.status === 'paused' ? 'live.resume' : 'live.renew'))}</button>
      <button type="button" class="btn sm ghost" data-url="${esc(s.url)}" title="${esc(t('live.openSite'))}">↗</button>
      <button type="button" class="btn sm ghost" data-act="remove" data-id="${esc(s.id)}" title="${esc(t('live.remove'))}">${gi('trash', 14)}</button></li>`).join('');
    const rows = st.found.map((r) => `<li class="lv-r${dismissed.has(r.key) ? ' seen' : ''}">
      ${r.icon ? `<img src="${esc(r.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="lv-noimg"></span>'}
      <div><strong class="rar-${esc(r.rarity.toLowerCase())}">${esc([r.name, r.typeLine].filter(Boolean).join(' '))}</strong>
        <small>${esc(r.searchName)} · ${esc(r.seller)}${r.online ? '' : ` · ${esc(t('live.offline'))}`} · ${esc(new Date(r.at).toLocaleTimeString())}</small></div>
      <span class="lv-price">${r.price ? `${esc(r.price.amount)} ${r.price.image ? `<img src="${esc(r.price.image)}" alt="">` : ''}<small>${esc(r.price.text)}</small>` : '—'}</span>
      <button type="button" class="btn sm" data-act="travel" data-key="${esc(r.key)}" ${r.canTravel ? '' : 'disabled'} title="${esc(t('price.travel'))}">${gi('house', 14)}</button>
      <button type="button" class="btn sm ghost" data-act="whisper" data-key="${esc(r.key)}" ${r.canWhisper ? '' : 'disabled'} title="${esc(t('price.whisper'))}">${gi('chat', 14)}</button></li>`).join('');
    host.innerHTML = `<div class="lv">
      <p class="muted">${esc(t('live.intro', { key: hotkey }))}</p>
      ${login === false ? `<p class="lf-warn">${esc(t('live.needLogin'))} <button type="button" class="btn sm" data-act="login">${esc(t('set.price.login'))}</button></p>` : ''}
      ${st.error ? `<p class="up-err">${esc(t('live.err.' + st.error))}</p>` : ''}${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      <form class="lv-add" data-form="add">
        <input type="url" data-in="url" value="${esc(draft.url)}" placeholder="${esc(t('live.linkPh'))}" aria-label="${esc(t('live.link'))}" required>
        <input type="text" data-in="name" value="${esc(draft.name)}" placeholder="${esc(t('live.namePh'))}" aria-label="${esc(t('live.name'))}" maxlength="60">
        <button type="submit" class="btn primary" ${busy || st.searches.length >= st.max ? 'disabled' : ''}>${gi('broadcast', 15)} ${esc(t('live.add'))}</button>
      </form>
      <p class="muted small">${esc(t('live.howLink'))}</p>
      <h3>${esc(t('live.searches', { n: st.searches.length, max: st.max }))}</h3>
      ${searches ? `<ul class="lv-list">${searches}</ul>` : `<p class="muted">${esc(t('live.none'))}</p>`}
      <h3>${esc(t('live.recent'))}${rows ? ` <button type="button" class="btn sm ghost" data-act="clear">${esc(t('live.clear'))}</button>` : ''}</h3>
      ${rows ? `<ul class="lv-rows">${rows}</ul>` : `<p class="muted">${esc(t('live.noRows'))}</p>`}
    </div>`;
  };
  const off = onLiveChange(paint);
  host.oninput = (e) => { const k = e.target.dataset?.in; if (k) draft[k] = e.target.value; };
  host.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true; paint();
    const ok = await addLink(draft.url, draft.name);
    busy = false;
    if (ok) draft = { url: '', name: '' };
    paint();
  };
  host.onclick = async (e) => {
    const u = e.target.closest('[data-url]');
    if (u) { native.call('open_url', { url: u.dataset.url }).catch(() => window.open(u.dataset.url, '_blank', 'noopener')); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act, id, key } = b.dataset;
    if (act === 'renew') renewSearch(id);
    else if (act === 'remove') removeSearch(id);
    else if (act === 'clear') clearFound();
    else if (act === 'login') native.call('trade_login', { title: t('set.price.login') }).catch(() => {});
    else if (act === 'travel' || act === 'whisper') {
      const res = await rowAction(key, act);
      note = res === 'ok' ? t('price.travel.ok') : res && res !== 'sent' ? t('live.travel.' + res) : '';
      paint();
    }
  };
  // the time left moves on its own
  const timer = setInterval(() => { if (!host.isConnected) { clearInterval(timer); off(); } else if (live?.list().some((s) => s.expiresAt)) paint(); }, 1000);
  refreshAuth();
  paint();
}
