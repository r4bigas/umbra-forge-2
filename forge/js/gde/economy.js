// Economia tab: poe.ninja PoE2 exchange prices (ported from Guia do Exilado: src/app/pages/economy, MIT).
// Categories, favourites, column sort, sparklines, 7-day chart, details with the poe.ninja link, currency converter,
// league selector and search across all categories. Network only through net.js (engine host): without the engine
// the tab explains it. Responses stay 5 minutes in memory; requests go out only when the tab is visited or refreshed.
// Leagues come from poe.ninja's index-state (economyLeagues), as tools/build_icons.py does, not from the trade site.
import * as E from './econ-core.js';
import { json } from './net.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { copyText } from './clip.js';
import { t, gameName, locale } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// engine errors arrive as "runtime error: api.lua:123: message + stack traceback": keep only the message
const msg = (e) => String(e?.message || e).split(/\n\s*stack traceback/)[0].replace(/^(runtime error: )?([\w./-]+\.lua:\d+: )*/, '');
const TTL = 5 * 60 * 1000;
// poe.ninja names are the English client's: pt names only in mode 'pt' (names-pt.json)
const gn = (s) => gameName(s);
const cache = new Map(); // url -> { at, j }

// Module state survives tab switches (renderEconomy runs on every visit).
const S = {
  mode: 'prices', view: load('econ.fav.v1', []).length ? 'fav' : 'Currency', filter: '', sort: { key: 'div', desc: true },
  selected: null, favs: load('econ.fav.v1', []), leagues: [], league: '', busy: 0, error: '', updated: null,
  data: {}, rates: {}, conv: { from: 'divine', to: 'exalted', amount: 1 }, loadingAll: false,
};
let root = null; let ctx = null;

const fresh = (url) => { const hit = cache.get(url); return hit && Date.now() - hit.at < TTL ? hit : null; };
// shared with guides.js (currency icons) so both tabs hit the same 5-minute cache
export async function getJson(url, force) {
  const hit = fresh(url);
  if (!force && hit) return hit.j;
  const j = await json(url);
  cache.set(url, { at: Date.now(), j });
  return j;
}

async function busy(fn) {
  S.busy++;
  paint();
  try { return await fn(); } finally { S.busy--; paint(); }
}

async function loadKind(kind, force) {
  const league = S.league;
  const { rows, rates } = E.parseOverview(kind, await getJson(E.overviewUrl(league, kind), force));
  if (league !== S.league) return; // league switched while loading
  if (kind === 'Currency' || !Object.keys(S.rates).length) S.rates = rates;
  S.data = { ...S.data, [kind]: rows };
}

/** Loads what the current screen needs (and Currency, for the cards and the converter). */
async function loadView(force = false) {
  S.error = '';
  const need = new Set(['Currency']);
  if (S.view === 'fav') S.favs.forEach((f) => need.add(f.k));
  else need.add(S.view);
  const todo = [...need].filter((k) => force || !S.data[k] || !fresh(E.overviewUrl(S.league, k)));
  if (!todo.length) return paint();
  await busy(async () => {
    try {
      await Promise.all(todo.map((k) => loadKind(k, force)));
      S.updated = new Date();
    } catch (e) { S.error = msg(e); }
  });
}

async function start() {
  await busy(async () => {
    try {
      const st = await getJson(E.leaguesUrl());
      const { list, league } = E.pickLeague(st.economyLeagues, load('econ.league', ''));
      S.leagues = list;
      S.league = league;
    } catch (e) { S.error = msg(e); }
  });
  if (S.league) await loadView();
}

/** Typing a search loads the missing categories so it looks in all of them. */
async function loadAll() {
  const missing = E.KINDS.map((k) => k.id).filter((k) => !S.data[k]);
  if (!missing.length || S.loadingAll) return;
  S.loadingAll = true;
  try {
    await busy(async () => {
      await Promise.all(missing.map((k) => loadKind(k).catch(() => undefined)));
      S.updated = new Date();
    });
  } finally { S.loadingAll = false; }
}

const isFav = (r) => S.favs.some((f) => f.k === r.kind && f.id === r.id);
function toggleFav(kind, id) {
  // the name is kept so a favourite with no price can still be listed (GdE 0.7.0)
  const name = (S.data[kind] ?? []).find((r) => r.id === id)?.name;
  S.favs = S.favs.some((f) => f.k === kind && f.id === id) ? S.favs.filter((f) => !(f.k === kind && f.id === id)) : [...S.favs, { k: kind, id, ...(name ? { n: name } : {}) }];
  if (!save('econ.fav.v1', S.favs)) ctx.toast(t('eco.x.couldNotSaveBrowser'), false, true);
  paint();
}
const detail = () => (S.selected ? (S.data[S.selected.kind] ?? []).find((r) => r.id === S.selected.id) ?? null : null);
const leagueUrl = () => S.leagues.find((l) => l.id === S.league)?.url ?? '';

// ---------------------------------------------------------------- pieces
const img = (src, cls = '') => (src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<i class="ec-ph ${cls}"></i>`);
const star = (r, cls = '') => `<button type="button" class="ec-star ${cls}" aria-pressed="${isFav(r)}" data-act="fav" data-k="${r.kind}" data-id="${esc(r.id)}" title="${t('eco.favorite')}" aria-label="${esc(t('eco.x.favourite', { name: gn(r.name) }))}">${isFav(r) ? '★' : '☆'}</button>`;
const tone = (c) => (c > 0 ? 'up' : c < 0 ? 'down' : '');

function controls() {
  return `<div class="ec-ctl">
    ${S.leagues.length ? `<select data-league aria-label="${t('eco.league')}" title="${t('eco.league')}">${S.leagues.map((l) => `<option value="${esc(l.id)}" ${l.id === S.league ? 'selected' : ''}>${esc(l.text)}</option>`).join('')}</select>` : ''}
    <button type="button" class="btn sm ghost ec-refresh${S.busy ? ' spin' : ''}" data-act="refresh" ${S.busy ? 'disabled' : ''} title="${t('prices.refresh')}" aria-label="${t('prices.refresh')}">${gi('reset', 18)}</button></div>`;
}

function table() {
  const searching = S.filter.trim().length > 0;
  const rows = E.sortRows(E.visibleRows(S.data, S.view, S.favs, S.filter, S.busy > 0), S.sort.key, S.sort.desc);
  const arrow = (k) => (S.sort.key === k ? (S.sort.desc ? ' ↓' : ' ↑') : '');
  const head = (k, label, num = true) => `<button type="button" class="${num ? 'num' : ''}" data-act="sort" data-k="${k}" aria-sort="${S.sort.key === k ? (S.sort.desc ? 'descending' : 'ascending') : 'none'}">${label}${arrow(k)}</button>`;
  const sel = S.selected;
  const body = rows.map((r) => `<div class="ec-r ec-row${sel?.kind === r.kind && sel?.id === r.id ? ' on' : ''}" data-act="pick" data-k="${r.kind}" data-id="${esc(r.id)}" tabindex="0">
      <span class="ec-n">${star(r)}${img(r.icon)}<span class="ec-nm">${esc(gn(r.name))}${searching ? ` <small>${esc(E.kindLabel(r.kind))}</small>` : ''}</span></span>
      <span class="num gold">${r.noPrice ? `<small class="muted">${t('eco.noPrice')}</small>` : E.fmt(r.div)}</span>
      <span class="num">${r.ex === null ? '—' : E.fmt(r.ex)}</span>
      <span class="num">${E.sparkPath(r.series) ? `<svg width="70" height="22" viewBox="0 0 70 22" aria-hidden="true"><path d="${E.sparkPath(r.series)}" class="${(r.change ?? 0) >= 0 ? 'up' : 'down'}" fill="none" stroke-width="1.6" stroke-linejoin="round"/></svg>` : ''}</span>
      <span class="num ${tone(r.change)}">${E.pctText(r.change)}</span></div>`).join('');
  const empty = S.busy ? t('eco.x.loadingFromPoeNinja') : S.view === 'fav' && !searching ? t('eco.noFav') : t('eco.none');
  return `<section class="ec-content">
    <h3>${searching ? t('eco.results') : S.view === 'fav' ? t('eco.favorites') : esc(E.kindLabel(S.view))}</h3>
    <div class="ec-table" data-scroll="table">
      <div class="ec-r ec-head">${head('name', t('prices.name'), false)}${head('div', 'Divine')}${head('ex', 'Exalted')}<span class="num">${t('eco.chart')}</span>${head('change', t('prices.week'))}</div>
      ${body || `<p class="muted ec-pad">${empty}</p>`}
    </div></section>`;
}

function detailPanel(d) {
  const c = E.chartModel(d);
  const href = leagueUrl() && d.detailsId ? E.itemUrl(leagueUrl(), d.kind, d.detailsId) : '';
  const chart = c ? `<div class="ec-var"><span>${t('eco.variation')}</span><b class="${c.up ? 'up' : 'down'}">${E.pctText(d.change ?? 0)}</b></div>
      <svg class="ec-chart ${c.up ? 'up' : 'down'}" viewBox="0 0 ${c.W} ${c.H + 22}" aria-hidden="true">
        ${c.grid.map((g) => `<line x1="${c.padL}" x2="${c.W - c.padR}" y1="${g.y}" y2="${g.y}" class="grid"/><text x="${c.W - 48}" y="${g.y + 4}">${g.label}</text>`).join('')}
        <path d="${c.area}" class="area"/><path d="${c.line}" class="line" fill="none" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${c.last[0]}" cy="${c.last[1]}" r="4.5" class="dot"/>
        ${c.labels.map((l) => `<text x="${l.x}" y="${c.H + 14}" text-anchor="middle">${l.text}</text>`).join('')}
      </svg>` : `<p class="muted">${t('eco.noChart')}</p>`;
  return `<aside class="ec-detail" aria-label="${t('eco.x.details')}">
    <div class="ec-dhead">${img(d.icon, 'big')}<div class="ec-dtitle"><h3>${esc(gn(d.name))}</h3><span>${esc(E.kindLabel(d.kind))} · ${esc(S.league)}</span></div>
      ${star(d, 'big')}<button type="button" class="ec-x" data-act="close" title="${t('common.close')}" aria-label="${t('common.close')}">×</button></div>
    <div class="ec-vals"><div><b>${E.fmt(d.div)}</b><span>Divine Orbs</span></div><div><b>${d.ex === null ? '—' : E.fmt(d.ex)}</b><span>Exalted Orbs</span></div></div>
    ${chart}
    ${href ? `<div class="ec-links"><a class="btn sm" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${t('eco.x.checkOnPoeNinja')}</a>
      <button type="button" class="btn sm ghost" data-act="copy-link" data-href="${esc(href)}" title="${t('settings.obsCopy')}">${gi('copy', 16)} ${t('settings.obsCopy')}</button></div>` : ''}
  </aside>`;
}

function pricesView() {
  const q = E.quotes(S.data.Currency ?? [], S.rates);
  const d = detail();
  return `${q.length ? `<div class="ec-quotes">${q.map((x) => `<div class="ec-quote">${img(x.icon)}<div><span>${esc(gn(x.name))}</span><b>${x.text}</b></div></div>`).join('')}</div>` : ''}
    <div class="ec-srch"><input type="search" class="rx-search" data-in="filter" placeholder="${t('eco.x.searchItem')}" aria-label="${t('eco.x.searchItemInAll')}" value="${esc(S.filter)}">
      <button type="button" class="btn ec-favbtn" aria-pressed="${S.view === 'fav'}" data-act="view" data-v="${S.view === 'fav' ? 'Currency' : 'fav'}"><span class="ec-gold">${S.view === 'fav' ? '★' : '☆'}</span> ${t('eco.favorites')}</button></div>
    <div class="ec-main${d ? ' with-detail' : ''}">
      <nav class="ec-cats" aria-label="${t('eco.categories')}"><span class="ec-cap">${t('eco.categories')}</span>
        <button type="button" aria-pressed="${S.view === 'fav'}" data-act="view" data-v="fav"><span class="ec-gold">★</span> ${t('eco.favorites')} <small>${S.favs.length}</small></button>
        ${E.KINDS.map((k) => `<button type="button" aria-pressed="${S.view === k.id}" data-act="view" data-v="${k.id}">${esc(E.kindLabel(k.id))}</button>`).join('')}
      </nav>
      ${table()}
      ${d ? detailPanel(d) : ''}
    </div>`;
}

function converterView() {
  const cur = S.data.Currency ?? [];
  if (!cur.length) return `<p class="muted">${S.busy ? t('eco.x.loadingFromPoeNinja') : t('eco.x.noQuotesLoaded')}</p>`;
  const c = S.conv;
  const icon = (id) => cur.find((r) => r.id === id)?.icon ?? '';
  const opts = (v) => cur.map((r) => `<option value="${esc(r.id)}" ${r.id === v ? 'selected' : ''}>${esc(gn(r.name))}</option>`).join('');
  const res = E.convert(cur, c.from, c.to, c.amount);
  return `<section class="ec-conv"><h3>${t('eco.x.currencyConverter')}</h3><div class="ec-conv-row">
    <div class="ec-side">${img(icon(c.from))}<select data-conv="from" aria-label="${t('eco.x.from')}">${opts(c.from)}</select>
      <input type="number" min="0" step="any" data-in="amount" aria-label="${t('eco.x.amount')}" value="${c.amount}"></div>
    <button type="button" class="btn ec-swap" data-act="swap" title="${t('eco.swap')}" aria-label="${t('eco.swap')}">${gi('swap', 20)}</button>
    <div class="ec-side">${img(icon(c.to))}<select data-conv="to" aria-label="${t('eco.x.to')}">${opts(c.to)}</select>
      <output aria-live="polite">${res === null ? '—' : E.fmt(res)}</output></div>
  </div></section>`;
}

function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const focus = root.contains(a) && a.dataset.in ? { k: a.dataset.in, s: a.selectionStart, e: a.selectionEnd } : null;
  const scroll = Object.fromEntries([...root.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollTop]));
  const top = root.scrollTop;
  const head = `<div class="ev-head"><div><span class="eyebrow">${t('eco.x.leaguePricesPoeNinja')}</span><h2>${t('nav.economy')}</h2></div>
    <nav class="rx-tabs" role="tablist" aria-label="${t('nav.economy')}">
      <button type="button" role="tab" aria-selected="${S.mode === 'prices'}" data-act="mode" data-v="prices">${gi('coins', 17)} ${t('tools.prices')}</button>
      <button type="button" role="tab" aria-selected="${S.mode === 'converter'}" data-act="mode" data-v="converter">${gi('swap', 17)} ${t('eco.tab.converter')}</button></nav>
    ${ctx.engine ? controls() : ''}</div>`;
  if (!ctx.engine) {
    root.innerHTML = `${head}<p class="ec-off">${gi('globe', 20)} ${t('eco.x.economyFetchesPricesFrom')}</p>`;
    return;
  }
  const time = S.updated ? S.updated.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '';
  root.innerHTML = `${head}${S.error ? `<p class="ec-err" role="alert">${esc(S.error)}</p>` : ''}
    ${S.mode === 'prices' ? pricesView() : converterView()}
    <footer class="ec-foot"><span><i class="ec-dot"></i> ${t('eco.source')}</span><span class="muted">${t('eco.x.pricesKeptFor5')}${time ? ' · ' + t('eco.x.updatedAt', { time }) : ''}</span></footer>`;
  root.scrollTop = top;
  for (const x of root.querySelectorAll('[data-scroll]')) x.scrollTop = scroll[x.dataset.scroll] ?? 0;
  if (focus) {
    const f = root.querySelector(`[data-in="${focus.k}"]`);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(focus.s, focus.e); } catch { /* number inputs have no caret */ } }
  }
}

async function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, k, id, v } = b.dataset;
  try {
    if (act === 'mode') { S.mode = v; paint(); }
    else if (act === 'view') { S.view = v; S.selected = null; await loadView(); }
    else if (act === 'sort') { S.sort = E.nextSort(S.sort, k); paint(); }
    else if (act === 'fav') { e.stopPropagation(); toggleFav(k, id); }
    else if (act === 'pick') { S.selected = { kind: k, id }; paint(); }
    else if (act === 'close') { S.selected = null; paint(); }
    else if (act === 'refresh') await loadView(true);
    else if (act === 'swap') { S.conv = { ...S.conv, from: S.conv.to, to: S.conv.from }; paint(); }
    else if (act === 'copy-link') { if (await copyText(b.dataset.href, ctx.toast)) ctx.toast(t('eco.x.poeNinjaLinkCopied')); }
  } catch (er) { ctx.toast(msg(er), false, true); }
}
function onInput(e) {
  const el = e.target;
  if (el.dataset.in === 'filter') { S.filter = el.value; paint(); if (S.filter.trim()) loadAll(); }
  else if (el.dataset.in === 'amount') { S.conv = { ...S.conv, amount: Number(el.value) || 0 }; paint(); }
}
async function onChange(e) {
  const el = e.target;
  if (el.dataset.conv) { S.conv = { ...S.conv, [el.dataset.conv]: el.value }; paint(); }
  else if (el.dataset.league !== undefined) {
    S.league = el.value;
    save('econ.league', el.value);
    S.data = {}; S.rates = {}; S.selected = null;
    await loadView();
    if (S.filter.trim()) loadAll();
  }
}
function onKey(e) {
  const el = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && el.dataset.act === 'pick') { e.preventDefault(); onClick(e); }
  else if (e.key === 'Escape' && S.selected) { S.selected = null; paint(); }
}

export function renderEconomy(el, c) {
  root = el;
  ctx = c;
  el.onclick = onClick;
  el.oninput = onInput;
  el.onchange = onChange;
  el.onkeydown = onKey;
  paint();
  if (!ctx.engine || S.busy) return;
  if (!S.league) start();
  else loadView(); // cached categories cost nothing; expired ones are fetched again
}
