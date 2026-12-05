// Mapas tab: Guia do Exilado's map tools (src/app/pages/maps, MIT) merged with Umbra's PoB2 waystone evaluation.
// GdE part (works without the engine): Meus critérios (skulls = avoid, stars = farm interest), RegEx (stash search from
// both criteria), Waystone (paste the Ctrl+C text for GdE's verdict, instead of GdE's in-game popup), Perfis (risk and
// farm profiles with new/rename/delete/export/import) and Atlas (map and boss list, with the player's runs from
// Client.txt: map-tracker.js).
// Umbra part (only with the engine): the pasted waystone rated against the open build by PoB2 (api.map_eval), and each
// PoB2 affix rated alone (api.map_rank), which can fill the skulls of the risk profile.
// The in-game waystone popup is overlay/item.js; a rating changed there arrives here as a 'storage' event.
// Trade (GdE 0.7.0): the same criteria as a waystone search on the trade site, opened in the browser.
// Dropped from GdE: the map layout and boss pictures of the Atlas (not shipped).
import { engine } from '../engine.js';
import * as M from './map-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { copyText } from './clip.js';
import * as MT from './map-tracker.js';
import * as WT from './waystone-trade.js';
import { clientLang, ptReady, setClientLang, toEnglish, toEnglishAsync } from './client-lang.js';
import { isPtItemText } from './item-lang.js';
import { native } from '../native.js';
import { t, locale, gameName } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LEVELS = [1, 2, 3];
// i18n keys
const SKULL_TITLE = { 1: 'map.skull.1', 2: 'map.skull.2', 3: 'map.mode.avoid' };
const STAR_TITLE = { 1: 'map.interest.1', 2: 'map.interest.2', 3: 'map.interest.3' };
const STATUS = { good: 'map.st.goodt', low: 'map.st.lowt', mid: 'map.st.midt', high: 'map.st.hight' };
const DEFAULT_OPTS = { avoid: true, avoidSkulls: 3, find: true, minStars: 1, all: false };

// Umbra's PoB2 severity (api.map_eval / map_rank): 0 Tranquilo .. 3 Impossível
const sev = (key, label, hint) => ({ key, get label() { return t(label); }, get hint() { return t(hint); } });
const SEV = [
  sev('ok', 'map.x.easy', 'map.x.barelyChangesAnythingFor'),
  sev('warn', 'map.skull.1', 'map.x.losesALittleDefence'),
  sev('risk', 'map.skull.2', 'map.x.bigLossPlayCarefully'),
  sev('deadly', 'map.x.impossible', 'map.x.theBuildCannotRun'),
];
const TIER_PT = { HIGH: 'Waystone T11–16', MED: 'Waystone T6–10', LOW: 'Waystone T1–5' };
const NF = { format: (v) => v.toLocaleString(locale(), { maximumFractionDigits: 0 }) };
const pct = (v) => `${v > 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(0)}%`;

// Module state survives tab switches (renderMaps runs on every visit).
const S = {
  view: 'criteria', adding: null, pickQuery: '', catalogOpen: false, filter: '', type: 'all', showLegacy: false,
  opts: { ...DEFAULT_OPTS, ...load('mapsearch.v2', {}) }, regexOpen: false,
  // Trade tab (GdE 0.7.0): filters, and the site data loaded once (leagues, stat ids, currencies)
  trade: { filters: WT.normalizeTradeFilters(load('waystonetrade.v2', {})), leagues: [], suggested: '', currencies: WT.FALLBACK_CURRENCIES, match: null, busy: false, error: '', loaded: false },
  form: null, manage: null, renaming: null,
  way: '', expanded: false,
  tier: 'HIGH', pob: null, rank: null, // PoB2 results for the open build
  atlasQ: '', atlasSel: null, atlasFollow: true, atlasMin: 0,
};
let defs = null; let tokens = null; let atlas = null;
const wayText = () => toEnglish(S.way);
/** Portuguese waystone text: loads the translator (app only) and repaints when it is ready. */
function translateWay() {
  if (!isPtItemText(S.way) || ptReady() || !native.full()) return;
  toEnglishAsync(S.way, native).then(() => paint()).catch(() => {});
}
let mi = (() => {
  const def = M.DEFAULT_MAPINFO(), saved = load('mapinfo', {});
  // keep a saved field only when it has the default's shape (null ranks would break rankOf)
  for (const [k, v] of Object.entries(saved)) if (typeof v === typeof def[k] && (v === null) === (def[k] === null)) def[k] = v;
  return def;
})();
let root = null; let ctx = null;

function setMi(next) {
  mi = next;
  if (!save('mapinfo', mi)) ctx?.toast(t('map.x.couldNotSaveBrowser'), false, true);
  paint();
}
const setRank = (id, rank) => setMi({ ...mi, ranks: { ...mi.ranks, [id]: rank } });
const setInterest = (id, v) => setMi({ ...mi, interest: { ...mi.interest, [id]: v } });

/** All mods with the player's skulls and stars (MapsComponent.all). */
function all() {
  return defs.filter((m) => S.showLegacy || !m.legacy).map((m) => ({
    ...m, label: M.labelOf(m.id), example: M.exampleOf(m), skulls: M.skullsOf(M.rankOf(mi, m.id)), interest: M.interestOf(mi, m.id),
  }));
}
const byLabel = (a, b) => a.label.localeCompare(b.label, locale());

// ---------------------------------------------------------------- small pieces
const skullBtns = (m, size = 20) => `<span class="mp-rate">${LEVELS.map((n) => `<button type="button" class="mp-sk" aria-pressed="${m.skulls >= n}" data-act="skull" data-id="${m.id}" data-n="${n}" title="${t(SKULL_TITLE[n])}" aria-label="${t('map.x.skullS', { n, name: t(SKULL_TITLE[n]) })}">${gi('skull', size, 1.7)}</button>`).join('')}</span>`;
const starBtns = (m) => `<span class="mp-rate">${LEVELS.map((n) => `<button type="button" class="mp-st" aria-pressed="${m.interest >= n}" data-act="star" data-id="${m.id}" data-n="${n}" title="${t(STAR_TITLE[n])}" aria-label="${t('map.x.starS', { n, name: t(STAR_TITLE[n]) })}">${m.interest >= n ? '★' : '☆'}</button>`).join('')}</span>`;
const minInput = (m) => `<label class="mp-min" title="${t('map.minHint')}"><input type="number" min="0" max="199" data-min="${m.prop}" data-id="${m.id}" data-in="min-${m.id}" value="${mi.mins?.[m.prop] || ''}" placeholder="—"><span>${t('mp.minpct')}</span></label>`;
const profSelect = (k) => `<select data-prof="${k}" aria-label="${k === 'build' ? t('map.profile.build') : t('map.profile.farm')}">${M.profileNames(mi, k).map((n) => `<option ${n === M.activeName(mi, k) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;

// ---------------------------------------------------------------- Meus critérios
function picker(kind) {
  const q = S.pickQuery.trim().toLowerCase();
  const list = all().filter((m) => (kind === 'danger' ? !m.prop && m.skulls === 0 : m.interest === 0))
    .filter((m) => !q || m.label.toLowerCase().includes(q) || m.example.toLowerCase().includes(q)).sort(byLabel).slice(0, 80);
  return `<div class="mp-picker"><input type="search" class="rx-search" data-in="pick" placeholder="${t('mp.pick.search')}" value="${esc(S.pickQuery)}">
    <div class="mp-pick-list" data-scroll="pick">${list.map((m) => `<button type="button" data-act="add" data-id="${m.id}"><span>${esc(m.label)}</span><small>${esc(M.TYPE_LABELS[m.type])}</small></button>`).join('') || `<p class="muted">${t('mp.pick.none')}</p>`}</div></div>`;
}
function critCol(kind) {
  const danger = kind === 'danger';
  const list = danger ? all().filter((m) => !m.prop && m.skulls > 0).sort((a, b) => b.skulls - a.skulls || byLabel(a, b))
    : all().filter((m) => m.interest > 0).sort((a, b) => b.interest - a.interest || byLabel(a, b));
  return `<div class="mp-col">
    <div class="mp-grp-head ${danger ? 'danger' : 'want'}"><h3>${gi(danger ? 'skull' : 'star', 22)} ${danger ? t('mp.crit.danger') : t('mp.crit.want')}</h3>
      <button type="button" class="btn sm" data-act="pick-open" data-kind="${kind}" aria-expanded="${S.adding === kind}">+ ${t('mp.add')}</button></div>
    <div class="mp-col-prof"><span class="label">${danger ? t('map.profile.build') : t('map.profile.farm')}</span>${profSelect(danger ? 'build' : 'farm')}</div>
    ${S.adding === kind ? picker(kind) : ''}
    ${list.map((m) => `<div class="mp-crit"><span class="mp-label">${esc(m.label)}</span>${!danger && m.prop ? minInput(m) : ''}${danger ? skullBtns(m, 22) : starBtns(m)}
      <button type="button" class="rx-x" data-act="${danger ? 'skull' : 'star'}" data-id="${m.id}" data-n="${danger ? m.skulls : m.interest}" title="${t('mp.remove')}" aria-label="${esc(t('map.x.remove', { name: m.label }))}">×</button></div>`).join('')
      || `<p class="muted">${danger ? t('mp.crit.none.danger') : t('mp.crit.none.want')}</p>`}
  </div>`;
}
function catalog() {
  const q = S.filter.trim().toLowerCase();
  const rows = all().filter((m) => (S.type === 'all' || m.type === S.type) && (!q || m.label.toLowerCase().includes(q) || m.example.toLowerCase().includes(q))).sort(byLabel);
  return `<div class="mp-catalog">
    <div class="mp-cat-bar"><input type="search" class="rx-search" data-in="filter" placeholder="${t('map.filter')}" value="${esc(S.filter)}">
      <label class="mp-check" title="${t('map.legacyHint')}"><input type="checkbox" data-opt="legacy" ${S.showLegacy ? 'checked' : ''}> ${t('map.legacy')}</label></div>
    <div class="seg mp-types" role="group" aria-label="${t('map.x.type')}">${['all', ...M.MAP_MOD_TYPES].map((ty) => `<button type="button" aria-pressed="${S.type === ty}" data-act="type" data-v="${ty}">${ty === 'all' ? t('atlas.all') : M.TYPE_LABELS[ty]}</button>`).join('')}</div>
    <div class="mp-cat-list" data-scroll="cat">${rows.map((m) => `<div class="mp-crit${M.isHidden(mi, m.id) ? ' off' : ''}">
        <span class="mp-label">${esc(m.label)}${m.example && m.example !== m.label ? `<small>${esc(m.example)}</small>` : ''}</span>
        ${m.prop ? minInput(m) : skullBtns(m)}${starBtns(m)}
        ${m.prop ? '<span class="rx-x"></span>' : `<button type="button" class="rx-x" data-act="hide" data-id="${m.id}" aria-pressed="${M.isHidden(mi, m.id)}" title="${M.isHidden(mi, m.id) ? t('map.x.hiddenFromTheWaystone') : t('map.x.shownInTheWaystone')}">${M.isHidden(mi, m.id) ? '◌' : '◉'}</button>`}
      </div>`).join('') || `<p class="muted">${t('map.noMatch')}</p>`}</div></div>`;
}
const criteriaView = () => `<section class="panel"><p class="muted">${t('mp.crit.sub')}</p>
  <div class="mp-cols">${critCol('danger')}${critCol('want')}</div>
  <p class="muted">${t('mp.crit.neutral')}</p>
  <button type="button" class="mp-toggle" data-act="catalog" aria-expanded="${S.catalogOpen}">${gi('sliders', 18)} ${t('mp.crit.catalog')} ${gi('chevronDown', 16)}</button>
  ${S.catalogOpen ? catalog() : ''}</section>`;

// ---------------------------------------------------------------- RegEx (Busca rápida)
// the search is built in the game client's language (GdE 0.6.6): Portuguese tokens come from map-mods.json ptPatterns
const tokensFor = (lang) => (tokens[lang] ??= M.buildMapTokens(defs, lang));
const search = () => M.searchBy(mi, defs, tokensFor(clientLang()), S.opts, clientLang());
const labels = (ids) => ids.map(M.labelOf).join(', ');
function searchView() {
  const o = S.opts;
  const s = search();
  const avoidNames = all().filter((m) => !m.prop && m.skulls >= o.avoidSkulls).map((m) => m.label);
  const wantNames = all().filter((m) => m.interest >= o.minStars).map((m) => m.label);
  const skipped = s.noToken.length || s.cut.length ? `<p class="mp-warn">${esc(t('map.regex.skipped', { list: labels([...s.noToken, ...s.cut]) }))}</p>` : '';
  const box = (on, key, icon, title, sub, body) => `<div class="mp-box${on ? '' : ' off'}">
    <button type="button" class="mp-head" role="switch" aria-checked="${on}" data-act="opt" data-k="${key}"><span class="rx-box">${on ? gi('check', 12, 2.8) : ''}</span>${gi(icon, 22)}<span><b>${title}</b><small>${sub}</small></span></button>
    ${on ? body : ''}</div>`;
  return `<div class="mp-profbar"><label>${gi('shield', 17)} <span class="label">${t('map.profile.build')}</span> ${profSelect('build')}</label><label>${gi('coins', 17)} <span class="label">${t('map.profile.farm')}</span> ${profSelect('farm')}</label></div>
  <section class="panel"><div class="mp-cols">
    ${box(o.avoid, 'avoid', 'skull', t('mp.q.avoid'), t('mp.q.avoid.d'), `<span class="label">${t('mp.q.from')}</span>
      <div class="seg" role="group" aria-label="${t('map.x.skulls')}">${LEVELS.map((n) => `<button type="button" aria-pressed="${o.avoidSkulls === n}" data-act="setopt" data-k="avoidSkulls" data-v="${n}" aria-label="${t('map.x.skullS2', { n })}">${gi('skull', 18, 1.7).repeat(n)}</button>`).join('')}</div>
      <p class="muted">${esc(avoidNames.join(', ') || t('mp.q.none.avoid'))}</p>`)}
    ${box(o.find, 'find', 'star', t('mp.q.find'), t('mp.q.find.d'), `<span class="label">${t('mp.q.min')}</span>
      <div class="seg" role="group" aria-label="${t('map.x.stars')}">${LEVELS.map((n) => `<button type="button" aria-pressed="${o.minStars === n}" data-act="setopt" data-k="minStars" data-v="${n}" aria-label="${t('map.x.starS2', { n })}">${'☆'.repeat(n)}</button>`).join('')}</div>
      <div class="mp-radios"><label><input type="radio" name="mp-all" data-opt="any" ${!o.all ? 'checked' : ''}> ${t('mp.q.any')}</label>
      <label><input type="radio" name="mp-all" data-opt="all" ${o.all ? 'checked' : ''}> ${t('mp.q.all')}</label></div>
      <p class="muted">${esc(wantNames.join(', ') || t('mp.q.none.want'))}</p>`)}
  </div>
  <div class="mp-result"><h3>${t('mp.q.result')}</h3>
    <div class="seg rx-client" role="radiogroup" aria-label="${t('regex.x.client')}" title="${esc(t('regex.x.clientHint'))}"><span class="muted">${t('regex.x.client')}</span>
      ${['en', 'pt'].map((l) => `<button type="button" role="radio" aria-checked="${clientLang() === l}" data-act="client-lang" data-v="${l}">${l === 'en' ? 'English' : 'Português'}</button>`).join('')}</div>
    ${!o.avoid && !o.find ? `<p class="muted">${t('mp.q.r.none')}</p>` : ''}
    ${o.avoid ? `<p>✓ ${t('mp.q.r.avoid', { n: o.avoidSkulls })}</p>` : ''}
    ${o.find ? `<p>✓ ${o.all ? t('mp.q.r.all', { n: o.minStars }) : t('mp.q.r.any', { n: o.minStars })}</p>` : ''}
    <button type="button" class="mp-toggle" data-act="regex" aria-expanded="${S.regexOpen}"><code>&lt;/&gt;</code> ${t('mp.q.details')} ${gi('chevronDown', 16)}</button>
    ${S.regexOpen ? `<div class="rx-out${s.text ? '' : ' empty'}">${esc(s.text || t('map.regex.nothing'))}</div>
      <div class="rx-count${s.text.length > M.SEARCH_LIMIT ? ' over' : ''}">${s.text.length} / ${M.SEARCH_LIMIT}</div>
      <p class="muted">${t('map.regex.hint')}</p>` : ''}
    ${skipped}
    <button type="button" class="btn primary rx-wide" data-act="copy-search" ${s.text ? '' : 'disabled'}>${gi('copy', 18)} ${t('mp.q.copy')}</button>
  </div></section>`;
}

// ---------------------------------------------------------------- Trade (GdE 0.7.0 maps-trade)
const priceCfg = () => load('price.cfg', {});
/** Same rule as the price check: the saved league while it still exists (offline or a private league it is kept), else the suggested one. */
function tradeLeague() {
  const saved = priceCfg().league;
  const list = S.trade.leagues;
  if (saved && (!list.length || /\(PL\d+\)$/.test(saved) || list.some((l) => l.id === saved))) return saved;
  return S.trade.suggested || saved || 'Standard';
}
async function loadTrade() {
  const T = S.trade;
  if (T.loaded || T.busy) return;
  T.busy = true; T.error = '';
  paint();
  try {
    const [l, d] = await Promise.all([native.call('price_leagues'), native.call('price_data')]);
    T.leagues = l?.list ?? []; T.suggested = l?.suggested ?? '';
    T.match = WT.matchWaystoneStats(defs.filter((m) => m.id !== '000' && !m.legacy), d?.stats ?? []);
    const cur = (d?.static ?? []).find((g) => g.id === 'Currency')?.entries ?? [];
    // "sep" entries (empty text) only separate the groups on the site
    const list = cur.filter((e) => e.id !== 'sep' && e.text).map((e) => ({ id: e.id, text: e.text }));
    if (list.length) T.currencies = list;
    T.loaded = true;
  } catch (er) {
    T.error = t('mp.t.error', { msg: String(er?.message ?? er?.tradeError ?? er).split('\n')[0] });
  } finally { T.busy = false; paint(); }
}
function patchTrade(p) {
  S.trade.filters = WT.normalizeTradeFilters({ ...S.trade.filters, ...p });
  save('waystonetrade.v2', S.trade.filters);
  paint();
}
const tradeOpts = () => WT.tradeOptions(mi, defs, S.trade.match, S.opts, S.trade.filters, priceCfg().listing || 'securable');
const flagText = (k, v) => t(`mp.t.f.${k}.${v}`);
function tradeView() {
  if (!S.trade.loaded && !S.trade.busy && !S.trade.error) queueMicrotask(loadTrade);
  const T = S.trade;
  const f = T.filters;
  const o = S.opts;
  const { skipped } = tradeOpts();
  const league = tradeLeague();
  const leagues = T.leagues.some((l) => l.id === league) ? T.leagues : [{ id: league, text: league }, ...T.leagues];
  const cur = T.currencies.find((c) => c.id === f.priceCurrency)?.text ?? f.priceCurrency;
  const price = f.priceMin && f.priceMax ? t('mp.t.p.range', { min: f.priceMin, max: f.priceMax, cur }) : f.priceMax ? t('mp.t.p.max', { max: f.priceMax, cur }) : f.priceMin ? t('mp.t.p.min', { min: f.priceMin, cur }) : '';
  const tier = f.tierMin > 1 || f.tierMax < 16 ? `${t('mp.t.tier')} ${f.tierMin}–${f.tierMax}` : '';
  const filterLine = [tier, f.rarity !== 'any' ? t('mp.t.r.' + f.rarity) : '', price, ...WT.FLAGS.filter((k) => f[k] !== 'any').map((k) => flagText(k, f[k]))].filter(Boolean).join(' · ');
  const num = (k, min, max, ph = '') => `<input type="number" min="${min}" ${max ? `max="${max}"` : ''} data-tr="${k}" value="${f[k] || ''}" placeholder="${ph}" aria-label="${k}">`;
  return `<div class="mp-profbar"><label>${gi('shield', 17)} <span class="label">${t('map.profile.build')}</span> ${profSelect('build')}</label><label>${gi('coins', 17)} <span class="label">${t('map.profile.farm')}</span> ${profSelect('farm')}</label></div>
  <section class="panel mp-trade"><h3>${gi('sliders', 18)} ${t('mp.t.title')}</h3>
    ${T.error ? `<p class="mp-warn">${esc(T.error)} <button type="button" class="linkish" data-act="tr-retry">${t('common.retry')}</button></p>` : ''}
    <div class="mp-tgrid">
      <label class="mp-tf"><span class="label">${t('mp.t.league')}</span><select data-trleague aria-label="${t('mp.t.league')}">${leagues.map((l) => `<option value="${esc(l.id)}" ${l.id === league ? 'selected' : ''}>${esc(l.text)}</option>`).join('')}</select></label>
      <div class="mp-tf"><span class="label">${t('mp.t.tier')}</span><span class="mp-trow">${num('tierMin', 1, 16)}<span>–</span>${num('tierMax', 1, 16)}</span></div>
      <div class="mp-tf"><span class="label">${t('mp.t.rarity')}</span><div class="seg" role="group" aria-label="${t('mp.t.rarity')}">${WT.RARITIES.map((r) => `<button type="button" aria-pressed="${f.rarity === r}" data-act="tr-rarity" data-v="${r}">${t(r === 'any' ? 'mp.t.any' : 'mp.t.r.' + r)}</button>`).join('')}</div></div>
      <div class="mp-tf"><span class="label">${t('mp.t.price')}</span><span class="mp-trow">${num('priceMin', 0, 0, t('mp.t.min'))}<span>–</span>${num('priceMax', 0, 0, t('mp.t.max'))}
        <select data-trcur aria-label="${t('mp.t.price')}">${T.currencies.map((c) => `<option value="${esc(c.id)}" ${c.id === f.priceCurrency ? 'selected' : ''}>${esc(gameName(c.text))}</option>`).join('')}</select></span></div>
    </div>
    <div class="mp-flags">${WT.FLAGS.map((k) => `<button type="button" class="mp-flag ${f[k]}" data-act="tr-flag" data-k="${k}" title="${t('mp.t.flagHint')}">${flagText(k, f[k])}</button>`).join('')}</div>
  </section>
  <section class="panel mp-result"><h3>${t('mp.q.result')}</h3>
    ${!o.avoid && !o.find && !filterLine ? `<p class="muted">${t('mp.q.r.none')}</p>` : ''}
    ${o.avoid ? `<p>✓ ${t('mp.q.r.avoid', { n: o.avoidSkulls })}</p>` : ''}
    ${o.find ? `<p>✓ ${o.all ? t('mp.q.r.all', { n: o.minStars }) : t('mp.q.r.any', { n: o.minStars })}</p>` : ''}
    ${filterLine ? `<p>✓ ${esc(filterLine)}</p>` : ''}
    ${skipped.length ? `<p class="mp-warn">${gi('info', 16)} ${esc(t('mp.t.skipped', { names: labels(skipped) }))}</p>` : ''}
    <p class="muted">${t('mp.t.critHint')}</p>
    <button type="button" class="btn primary rx-wide" data-act="tr-open" ${T.busy ? 'disabled' : ''} title="${t('mp.t.open.d')}">${gi('globe', 18)} ${t('mp.t.open')} ↗</button>
  </section>`;
}
async function openTrade() {
  await loadTrade();
  if (!S.trade.match && S.trade.error) return;
  const league = tradeLeague();
  const url = WT.buildWaystoneTradeUrl(league, tradeOpts().opts);
  if (native.full()) await native.call('open_url', { url }); else window.open(url, '_blank', 'noopener');
  ctx.toast(t('mp.t.opened', { league }));
}

// ---------------------------------------------------------------- Waystone (paste) + PoB2 build evaluation
function gdeVerdict() {
  // a waystone copied on a Portuguese client is read in English once the translator is ready
  const item = M.parseItemText(wayText(), defs);
  if (!S.way.trim()) return `<p class="muted">${t('map.x.pasteAWaystoneText')}</p>`;
  if (!item) return `<p class="muted">${t('map.x.thisDoesNotLook')}</p>`;
  if (!M.isMap(item)) return `<p class="muted">${t('map.x.thisItemIsNot')}</p>`;
  const mp = M.mapInfoOf(mi, defs, item);
  const v = M.verdictOf(mp, mi.hideNeutral);
  const icon = v.kind === 'good' ? gi('check', 22, 2) : v.kind === 'high' ? gi('skull', 22, 1.7) : '⚠';
  const modBtn = (m, stars) => `<button type="button" class="mp-mm rank-${m.rank}" data-act="cycle" data-id="${m.id}" title="${t('map.x.clickToChangeThe')}">
    <span class="mp-dot"></span><span class="mp-label">${stars ? `<span class="mp-stars">${'★'.repeat(Math.min(3, m.interest || 0))}</span> ` : ''}${esc(m.label)}</span>${m.value ? `<span class="mp-val">${esc(m.value)}</span>` : ''}</button>`;
  const more = v.rest.length || mp.unknown.length || v.wanted.length;
  return `<div class="mp-verdict st-${v.kind}">
    <span class="mp-badge">${icon} ${t(STATUS[v.kind])}</span>
    <div class="mp-line"><b>Waystone${mp.tier ? ` Tier ${mp.tier}` : ''}</b>${mp.corrupted ? '<span class="mp-bad">Corrupted</span>' : ''}</div>
    ${v.stats.length ? `<div class="mp-vstats">${v.stats.map((x) => `<div class="${x.ok === false ? 'low' : ''}"><b>${esc(x.value)}</b><span>${x.label}</span></div>`).join('')}</div>` : ''}
    ${v.key.length || v.farmHits ? `<div class="mp-vlines">
      ${v.kind === 'low' ? `<div class="bad">${gi('skull', 20, 1.6)} ${t('map.st.low', { n: v.key.length })}</div>`
        : v.kind === 'high' ? `<div class="bad">${gi('skull', 20, 1.6)} ${t('map.st.high', { n: v.key.length })}</div><div class="mp-names">${esc(v.key.map((m) => m.label).join(' • '))}</div>`
        : v.key.map((m) => `<div class="bad">${gi('skull', 20, 1.6)} <span class="mp-label">${esc(m.label)}</span>${m.value ? `<span class="mp-val">${esc(m.value)}</span>` : ''}</div>`).join('')}
      ${v.farmHits ? `<div class="star"><span>★</span> ${t('map.st.farm', { n: v.farmHits })}</div>` : ''}</div>` : ''}
    ${more ? `<button type="button" class="mp-toggle" data-act="expand" aria-expanded="${S.expanded}">${S.expanded ? t('map.hideAll') : t('map.showAll')} ${gi('chevronDown', 16)}</button>` : ''}
    ${S.expanded ? `<div class="mp-mods">${v.key.map((m) => modBtn(m)).join('')}${v.wanted.map((m) => modBtn(m, true)).join('')}${v.rest.map((m) => modBtn(m)).join('')}
      ${mp.unknown.map((u) => `<div class="mp-mm unknown">${esc(u)}</div>`).join('')}
      <p class="muted">${t('map.clickHint')}</p></div>` : ''}
  </div>`;
}

const chip = (sev) => `<span class="sev ${SEV[sev].key}">${SEV[sev].label}</span>`;
// open by default: these lines are not in the verdict, so the player must see them
const unknownList = (u) => (u.length ? `<details class="map-unknown" open><summary>${t('map.x.unrecognisedLineS', { n: u.length })}</summary><ul>${u.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p class="muted">${t('map.x.pob2DoesNotModel')}</p></details>` : '');
// A partial verdict (lines PoB2 can't rate) never reassures: no "Tranquilo", and the gap is said up front.
function pobVerdict(r, overall) {
  const eyebrow = `<span class="eyebrow">${t('map.x.forThisBuild')} · ${esc(TIER_PT[r.tier])}</span>`;
  if (!r.partial) return `<div class="map-verdict ${SEV[overall].key}">${eyebrow}<b>${SEV[overall].label}</b><p>${SEV[overall].hint}</p></div>`;
  const gap = t('map.x.partialLineSNot', { n: r.unknownCount });
  if (overall === 0) return `<div class="map-verdict warn">${eyebrow}<b>${gap}</b><p>${t('map.x.theModsPob2Knows')}</p></div>`;
  return `<div class="map-verdict ${SEV[overall].key}">${eyebrow}<b>${SEV[overall].label}</b><p><strong>${gap}</strong>: ${t('map.x.theRealRiskMay')} ${SEV[overall].hint}</p></div>`;
}
function pobResult() {
  const r = S.pob;
  if (!r) return `<p class="muted">${t('map.x.rateThePastedWaystone')}</p>`;
  if (r.loading) return `<p class="muted">${t('map.x.calculatingWithPob2')}</p>`;
  const unknown = Array.isArray(r.unknown) ? r.unknown : [];
  if (!r.rows.length) return `<p class="muted">${t('map.x.noPob2WaystoneMod')}</p>${unknownList(unknown)}`;
  const { base, all: a, overall } = r;
  const minEle = (o) => Math.min(o.maxHit.Fire, o.maxHit.Cold, o.maxHit.Lightning);
  const delta = (x, y) => (y > 0 && Math.abs(1 - x / y) >= 0.005 ? ` <small class="${x < y ? 'down' : 'up'}">${pct(1 - x / y)}</small>` : '');
  return `${pobVerdict(r, overall)}
    <div class="map-nums">
      <div><span>Effective Hit Pool</span><b>${NF.format(a.ehp)}</b>${delta(a.ehp, base.ehp)}</div>
      <div><span>${t('map.x.maxPhysicalHit')}</span><b>${NF.format(a.maxHit.Physical)}</b>${delta(a.maxHit.Physical, base.maxHit.Physical)}</div>
      <div><span>${t('map.x.maxElementalHit')}</span><b>${NF.format(minEle(a))}</b>${delta(minEle(a), minEle(base))}</div>
      <div><span>${t('map.x.maxChaosHit')}</span><b>${NF.format(a.maxHit.Chaos)}</b>${delta(a.maxHit.Chaos, base.maxHit.Chaos)}</div>
      <div><span>DPS</span><b>${NF.format(a.dps)}</b>${delta(a.dps, base.dps)}</div>
    </div>
    <ul class="map-mods">${[...r.rows].sort((x, y) => y.sev - x.sev).map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(x.line)}<small>${esc(x.why.join(' · ') || t('map.x.noRelevantEffectOn'))}</small></span></li>`).join('')}</ul>
    ${unknownList(unknown)}`;
}
const tplText = (l) => l.replace(/\^\d/g, '').replace(/\+?\(%d to %d\)%%|\+?%d%%/g, 'X%').replace(/%d/g, 'X');
function rankResult() {
  const R = S.rank;
  if (!R) return '';
  if (R.loading) return `<div class="pw-progress"><i style="width:${R.progress}%"></i></div><p class="muted">${t('map.x.calculatingEachModWith')}</p>`;
  const ranked = R.mods.map((m) => ({ m, ...(R.each[m.name] || { sev: 0, why: [] }) })).sort((a, b) => b.sev - a.sev || a.m.name.localeCompare(b.m.name));
  const apply = ranked.filter((x) => x.m.gde);
  return `<p class="muted">${esc(t('map.x.ofPob2ModsHave', { a: apply.length, n: ranked.length, profile: M.activeName(mi, 'build') }))}</p>
    <button type="button" class="btn sm" data-act="apply-rank" ${apply.length ? '' : 'disabled'}>${gi('skull', 16)} ${t('map.x.applySkullsToThe')}</button>
    <ul class="map-mods">${ranked.map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(tplText(x.m.lines[0]))}<small>${esc(x.why.join(' · ') || t('map.x.noRelevantEffect'))}${x.m.gde ? ` · ${esc(t('map.x.criterion', { name: M.labelOf(x.m.gde) }))}` : ''}</small></span></li>`).join('')}</ul>`;
}
function waystoneView() {
  const pob = engine ? `<section class="panel mp-pob"><div class="mp-pob-head"><div><span class="eyebrow">Umbra · PoB2</span><h3>${t('map.x.forTheOpenBuild')}</h3></div>
      <label class="row">Tier <select data-tier>${Object.entries(TIER_PT).map(([k, v]) => `<option value="${k}" ${k === S.tier ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <button type="button" class="btn primary sm" data-act="pob-eval" ${S.way.trim() ? '' : 'disabled'}>${t('map.x.rateWithPob2')}</button></div>
      <div aria-live="polite">${pobResult()}</div>
      <div class="mp-pob-head"><div><h3>${t('map.x.skullsByBuild')}</h3><p class="muted">${t('map.x.ratesEachWaystoneMod')}</p></div>
      <button type="button" class="btn sm" data-act="pob-rank">${S.rank ? t('map.x.recalculate') : t('map.x.rateMods')}</button></div>
      <div aria-live="polite">${rankResult()}</div></section>`
    : `<p class="muted">${t('map.x.openTheUmbraForge')}</p>`;
  return `<div class="maps-layout">
    <section class="panel"><h3>${t('map.x.pasteWaystone')}</h3>
      <textarea data-in="way" rows="14" placeholder="${t('map.x.hoverTheWaystoneIn')}">${esc(S.way)}</textarea>
      <div class="row"><button type="button" class="btn sm" data-act="way-clear">${t('regex.none')}</button>
      <label class="mp-check"><input type="checkbox" data-opt="neutral" ${mi.hideNeutral ? 'checked' : ''}> ${t('map.hideNeutral')}</label></div>
    </section>
    <section class="panel" aria-live="polite"><h3>${t('map.x.byYourCriteria')}</h3>${gdeVerdict()}</section>
  </div>${pob}
  <p class="muted mp-note">${t('map.x.theInGamePopup')}</p>`;
}

// ---------------------------------------------------------------- Perfis
function profCol(k) {
  const f = S.form?.kind === k ? S.form : null;
  const form = f ? `<div class="mp-form">${f.action === 'new'
    ? `<input type="text" maxlength="40" data-in="form" placeholder="${t('map.profile.namePh')}" value="${esc(f.text)}">
       ${k === 'farm' ? `<select data-preset>${[...M.FARM_PRESETS.map((p) => [p.id, p.label]), ['copy', t('map.preset.copy')]].map(([id, l]) => `<option value="${id}" ${f.preset === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}`
    : `<textarea rows="3" data-in="form" placeholder="${t('map.profile.importPh')}">${esc(f.text)}</textarea>`}
    <div class="row"><button type="button" class="btn primary sm" data-act="form-ok">${f.action === 'new' ? t('common.ok') : t('map.profile.import')}</button><button type="button" class="btn sm" data-act="form-cancel" aria-label="${t('common.cancel')}">✕</button></div></div>` : '';
  const names = M.profileNames(mi, k);
  return `<div class="mp-pcol">
    <div class="mp-grp-head ${k === 'build' ? 'danger' : 'want'}"><h3>${gi(k === 'build' ? 'skull' : 'star', 24, 1.6)} ${k === 'build' ? t('map.profile.builds') : t('map.profile.farms')}</h3>
      <button type="button" class="btn sm" data-act="form-new" data-kind="${k}">+ ${t('tools.newShort')}</button></div>
    <p class="muted">${k === 'build' ? t('map.profile.buildHint') : t('map.profile.farmHint')}</p>
    ${form}
    <div class="mp-plist">${names.map((n) => {
      const on = M.activeName(mi, k) === n;
      const ren = S.renaming?.kind === k && S.renaming.from === n;
      return `<div class="mp-prow${on ? ' on' : ''}" data-act="choose" data-kind="${k}" data-name="${esc(n)}" role="button" tabindex="0" aria-pressed="${on}">
        <span class="mp-mark">${on ? gi('check', 15, 2.4) : ''}</span>
        ${ren ? `<input type="text" maxlength="40" data-in="rename" data-rename value="${esc(n)}">` : `<span class="mp-pn">${esc(n)}</span>`}
        ${S.manage === k ? `<button type="button" class="rx-x" data-act="rename" data-kind="${k}" data-name="${esc(n)}" title="${t('map.profile.rename')}" aria-label="${esc(t('map.x.rename', { name: n }))}">${gi('edit', 15)}</button>
          <button type="button" class="rx-x danger" data-act="delete" data-kind="${k}" data-name="${esc(n)}" ${names.length < 2 ? 'disabled' : ''} title="${t('map.profile.delete')}" aria-label="${esc(t('map.x.delete', { name: n }))}">${gi('trash', 15)}</button>`
          : on ? `<span class="mp-act">${t('map.profile.active')}</span>` : ''}
      </div>`;
    }).join('')}</div>
    <div class="mp-pfoot"><button type="button" data-act="form-import" data-kind="${k}">${t('map.profile.import')}</button> · <button type="button" data-act="export" data-kind="${k}">${t('map.profile.export')}</button> ·
      <button type="button" data-act="manage" data-kind="${k}" aria-pressed="${S.manage === k}">${t('map.profile.manage')}</button></div>
  </div>`;
}
const profilesView = () => `<section class="panel"><div class="mp-cols">${profCol('build')}${profCol('farm')}</div></section>
  <section class="panel mp-reset"><div><b>${t('map.reset')}</b><p class="muted">${t('map.x.undoesYourSkullAnd')}</p></div>
    <button type="button" class="btn sm" data-act="reset">${t('fs.hudPos.btn')}</button></section>`;

// ---------------------------------------------------------------- Atlas (GdE atlas page: list + your runs)
const bossLabel = (b) => (b ? b.replace(/d+$/, '').split(' ').map((w) => (w === '+' || w === 'of' || w === 'the' ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ') : '');
const fmt = (secs) => { const m = Math.floor(secs / 60), x = secs % 60; return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
function atlasView() {
  if (!atlas) return `<p class="muted">${t('map.x.loadingMaps')}</p>`;
  const q = S.atlasQ.trim().toLowerCase();
  const list = atlas.filter((m) => !q || m.name.toLowerCase().includes(q) || gameName(m.name, 'areas').toLowerCase().includes(q) || (m.boss ?? '').toLowerCase().includes(q));
  const here = MT.currentMap();
  const sel = (S.atlasFollow && here) || atlas.find((m) => m.id === S.atlasSel) || here || list[0];
  const st = sel ? MT.statsOf(sel.id, S.atlasMin) : null;
  const recent = sel ? MT.runsOf(sel.id).filter((r) => r.secs > 0).slice(-8).reverse() : [];
  const date = (ts) => new Date(ts).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' });
  return `<div class="mp-atlas"><section class="panel"><input type="search" class="rx-search" data-in="atlas" placeholder="${t('atlas.search')}" value="${esc(S.atlasQ)}">
      <label class="mp-follow"><input type="checkbox" data-in="atlas-follow" ${S.atlasFollow ? 'checked' : ''}> ${t('atlas.follow')}</label>
      <div class="mp-atlas-rows" data-scroll="atlas">${list.map((m) => `<button type="button" class="mp-arow${sel?.id === m.id ? ' on' : ''}" data-act="atlas" data-id="${m.id}"><span>${esc(gameName(m.name, 'areas'))}</span>${here?.id === m.id ? `<em class="mp-here">${t('atlas.here')}</em>` : ''}<small>${esc(bossLabel(m.boss))}</small></button>`).join('') || `<p class="muted">${t('atlas.none')}</p>`}</div></section>
    <section class="panel">${sel ? `<span class="eyebrow">${t('atlas.map')}</span><h2>${esc(gameName(sel.name, 'areas'))}</h2><p>${gi('skull', 18)} <b>${esc(sel.boss ? bossLabel(sel.boss) : t('atlas.noBoss'))}</b></p>
      <div class="mp-ahead"><h3>${t('atlas.yours')}</h3><label><span class="muted">${t('atlas.minLevel')}</span>
        <select data-in="atlas-min">${[0, 65, 70, 75, 80].map((l) => `<option value="${l}" ${S.atlasMin === l ? 'selected' : ''}>${l ? l + '+' : t('atlas.all')}</option>`).join('')}</select></label></div>
      ${st.runs ? `<div class="mp-acards"><div><b>${st.runs}</b><span>${t('atlas.runs')}</span></div><div><b>${fmt(st.avgSecs)}</b><span>${t('atlas.avg')}</span></div>
          <div><b>${fmt(st.bestSecs)}</b><span>${t('atlas.best')}</span></div><div><b>${Math.round((st.deathRuns / st.runs) * 100)}%</b><span>${t('atlas.deathRate')}</span></div></div>
        <ul class="mp-recent">${recent.map((r) => `<li><span class="muted">${date(r.at)}</span><span>${t('atlas.areaLevel')} ${r.level}</span><b>${fmt(r.secs)}</b>${r.deaths ? `<span class="mp-dead">${gi('skull', 14)} ${r.deaths}</span>` : ''}</li>`).join('')}</ul>`
        : `<p class="muted">${t('atlas.noRuns')}</p>`}` : ''}
      <p class="muted">${native.available() ? t('atlas.note') : t('nat.none')}</p>
      ${MT.hasRuns() ? `<button type="button" class="tl-link" data-act="atlas-clear">${t('atlas.clear')}</button>` : ''}</section></div>`;
}

// ---------------------------------------------------------------- shell
const VIEWS = [['criteria', 'sliders', 'mp.tab.criteria'], ['search', 'search', 'mp.tab.search'], ['trade', 'globe', 'mp.tab.trade'], ['waystone', 'map', 'map.x.waystone'], ['profiles', 'shield', 'mp.tab.profiles'], ['atlas', 'compass', 'map.tab.atlas']];
function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const focus = root.contains(a) && a.dataset.in ? { k: a.dataset.in, s: a.selectionStart, e: a.selectionEnd } : null;
  const scroll = Object.fromEntries([...root.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollTop]));
  const top = root.scrollTop;
  const body = !defs ? `<p class="muted">${t('map.x.loadingModifiers')}</p>`
    : { criteria: criteriaView, search: searchView, trade: tradeView, waystone: waystoneView, profiles: profilesView, atlas: atlasView }[S.view]();
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${t('map.x.waystoneDangersAndInterests')}</span><h2>${t('nav.maps')}</h2></div>
    <nav class="rx-tabs" role="tablist" aria-label="${t('nav.maps')}">${VIEWS.map(([k, ic, l]) => `<button type="button" role="tab" aria-selected="${S.view === k}" data-act="view" data-v="${k}">${gi(ic, 17)} ${t(l)}</button>`).join('')}</nav></div>
    ${body}`;
  root.scrollTop = top;
  for (const x of root.querySelectorAll('[data-scroll]')) x.scrollTop = scroll[x.dataset.scroll] ?? 0;
  if (focus) {
    const f = root.querySelector(`[data-in="${focus.k}"]`);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(focus.s, focus.e); } catch { /* number inputs have no caret */ } }
  }
  root.querySelector('[data-rename]')?.focus();
}

async function pobEval() {
  S.pob = { loading: true };
  paint();
  try {
    const ev = await engine.call('map_eval', { text: wayText(), tier: S.tier });
    S.tier = ev.tier;
    S.pob = ev;
  } catch (er) { S.pob = null; throw er; } finally { paint(); }
}
async function pobRank() {
  const mods = (await engine.call('map_mods')).map((m) => ({ ...m, gde: M.gdeIdOfPob(m.lines, defs) }));
  S.rank = { loading: true, progress: 0, each: {}, mods };
  paint();
  try {
    let from = 1;
    while (from) {
      const r = await engine.call('map_rank', { from, count: 15, tier: S.tier });
      Object.assign(S.rank.each, r.each);
      S.rank.progress = Math.round(((r.next || r.total + 1) - 1) / r.total * 100);
      paint();
      from = r.next;
    }
    S.rank.loading = false;
  } catch (er) { S.rank = null; throw er; } finally { paint(); }
}
function applyRank() {
  const ranks = { ...mi.ranks };
  let n = 0;
  for (const m of S.rank.mods) if (m.gde) { ranks[m.gde] = M.rankOfSkulls(S.rank.each[m.name]?.sev ?? 0); n++; }
  setMi({ ...mi, ranks });
  ctx.toast(t('map.x.skullsOfModifierS', { n, name: M.activeName(mi, 'build') }));
}

function submitForm() {
  const f = S.form;
  if (f.action === 'new') {
    if (!f.text.trim()) return;
    S.form = null;
    setMi(M.createProfile(mi, f.kind, f.text, f.kind === 'farm' ? f.preset : undefined));
    return;
  }
  const r = M.importProfile(mi, f.kind, f.text);
  if (!r) { ctx.toast(t('map.profile.importBad'), false, true); return; }
  S.form = null;
  setMi(r.mi);
  ctx.toast(t('map.profile.imported', { name: r.name }));
}
function commitRename(value) {
  const r = S.renaming;
  if (!r) return;
  S.renaming = null;
  setMi(M.renameProfile(mi, r.kind, r.from, value));
}

async function onClick(e) {
  if (S.adding && !e.target.closest('.mp-picker, [data-act="pick-open"]')) { S.adding = null; paint(); } // click outside closes "Adicionar"
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, id, kind, name } = b.dataset;
  const n = Number(b.dataset.n);
  try {
    if (act === 'client-lang') { setClientLang(b.dataset.v); paint(); }
    else if (act === 'view') { S.view = b.dataset.v; if (S.view === 'atlas') loadAtlas(); paint(); }
    else if (act === 'skull') setRank(id, M.rankOfSkulls(M.skullsOf(M.rankOf(mi, id)) === n ? 0 : n));
    else if (act === 'star') setInterest(id, M.interestOf(mi, id) === n ? 0 : n);
    else if (act === 'hide') setMi({ ...mi, hidden: { ...mi.hidden, [id]: !M.isHidden(mi, id) } });
    else if (act === 'pick-open') { S.pickQuery = ''; S.adding = S.adding === kind ? null : kind; paint(); root.querySelector('[data-in="pick"]')?.focus(); }
    else if (act === 'add') { S.pickQuery = ''; if (S.adding === 'danger') setRank(id, M.rankOfSkulls(1)); else setInterest(id, 1); }
    else if (act === 'catalog') { S.catalogOpen = !S.catalogOpen; paint(); }
    else if (act === 'type') { S.type = b.dataset.v; paint(); }
    else if (act === 'opt') setOpts({ [b.dataset.k]: !S.opts[b.dataset.k] });
    else if (act === 'setopt') setOpts({ [b.dataset.k]: Number(b.dataset.v) });
    else if (act === 'regex') { S.regexOpen = !S.regexOpen; paint(); }
    else if (act === 'copy-search') { const s = search(); if (s.text && (await copyText(s.text, ctx.toast))) ctx.toast(t('regex.copied')); }
    else if (act === 'tr-rarity') patchTrade({ rarity: b.dataset.v });
    else if (act === 'tr-flag') patchTrade({ [b.dataset.k]: WT.nextFlag(S.trade.filters[b.dataset.k]) });
    else if (act === 'tr-open') await openTrade();
    else if (act === 'tr-retry') { S.trade.error = ''; await loadTrade(); }
    else if (act === 'expand') { S.expanded = !S.expanded; paint(); }
    else if (act === 'cycle') setRank(id, (M.rankOf(mi, id) + 1) % M.RANK_COUNT);
    else if (act === 'way-clear') { S.way = ''; S.pob = null; paint(); }
    else if (act === 'pob-eval') await pobEval();
    else if (act === 'pob-rank') await pobRank();
    else if (act === 'apply-rank') applyRank();
    else if (act === 'form-new' || act === 'form-import') { S.form = { kind, action: act === 'form-new' ? 'new' : 'import', text: '', preset: 'currency' }; paint(); root.querySelector('[data-in="form"]')?.focus(); }
    else if (act === 'form-ok') submitForm();
    else if (act === 'form-cancel') { S.form = null; paint(); }
    else if (act === 'choose') { if (!e.target.closest('input')) setMi(M.switchProfile(mi, kind, name)); }
    else if (act === 'manage') { S.manage = S.manage === kind ? null : kind; S.renaming = null; paint(); }
    else if (act === 'rename') { S.renaming = { kind, from: name }; paint(); }
    else if (act === 'delete') { if (confirm(t('map.profile.deleteConfirm', { name }))) setMi(M.deleteProfile(mi, kind, name)); }
    else if (act === 'export') { if (await copyText(M.exportProfile(mi, kind), ctx.toast)) ctx.toast(t('map.profile.exported')); }
    else if (act === 'reset') { if (confirm(t('map.resetConfirm'))) setMi({ ...mi, ranks: {}, hidden: {} }); }
    else if (act === 'atlas') { S.atlasSel = id; S.atlasFollow = false; paint(); }
    else if (act === 'atlas-clear') { if (confirm(t('map.x.clearRuns'))) MT.clear(); }
  } catch (er) { ctx.toast(String(er?.message || er).split('\n')[0], false, true); }
}
function setOpts(p) {
  S.opts = { ...S.opts, ...p };
  save('mapsearch.v2', S.opts);
  paint();
}
function onInput(e) {
  const el = e.target;
  const k = el.dataset.in;
  if (k === 'pick') S.pickQuery = el.value;
  else if (k === 'filter') S.filter = el.value;
  else if (k === 'way') { S.way = el.value; S.pob = null; translateWay(); }
  else if (k === 'form') S.form.text = el.value;
  else if (k === 'atlas') S.atlasQ = el.value;
  else if (k === 'atlas-follow') S.atlasFollow = el.checked;
  else if (k === 'atlas-min') S.atlasMin = Number(el.value) || 0;
  else return;
  paint();
}
function onChange(e) {
  const t = e.target;
  if (t.dataset.prof) setMi(M.switchProfile(mi, t.dataset.prof, t.value));
  else if (t.dataset.min) {
    // a minimum already marks the first star (MapsComponent.setMin)
    const v = Math.max(0, Math.min(199, Math.floor(Number(t.value)) || 0));
    const next = { ...mi, mins: { ...mi.mins, [t.dataset.min]: v } };
    if (v > 0 && !M.interestOf(mi, t.dataset.id)) next.interest = { ...mi.interest, [t.dataset.id]: 1 };
    setMi(next);
  } else if (t.dataset.opt === 'legacy') { S.showLegacy = t.checked; paint(); }
  else if (t.dataset.opt === 'neutral') setMi({ ...mi, hideNeutral: t.checked });
  else if (t.dataset.opt === 'any' || t.dataset.opt === 'all') setOpts({ all: t.dataset.opt === 'all' });
  else if (t.dataset.preset !== undefined) S.form.preset = t.value;
  else if (t.dataset.tr) patchTrade({ [t.dataset.tr]: Math.max(0, Number(t.value) || 0) || (t.dataset.tr === 'tierMax' ? 16 : t.dataset.tr === 'tierMin' ? 1 : 0) });
  else if (t.dataset.trleague !== undefined) { save('price.cfg', { ...priceCfg(), league: t.value }); paint(); }
  else if (t.dataset.trcur !== undefined) patchTrade({ priceCurrency: t.value });
  else if (t.dataset.tier !== undefined) { S.tier = t.value; S.pob = null; S.rank = null; paint(); }
}
function onKey(e) {
  const t = e.target;
  if (t.dataset.rename !== undefined) {
    if (e.key === 'Enter') commitRename(t.value);
    if (e.key === 'Escape') { S.renaming = null; paint(); }
  } else if (e.key === 'Enter' && t.dataset.in === 'form' && t.tagName === 'INPUT') submitForm();
  else if (e.key === 'Escape' && S.adding) { S.adding = null; paint(); }
  else if ((e.key === 'Enter' || e.key === ' ') && t.dataset.act === 'choose') { e.preventDefault(); onClick(e); }
}

async function loadAtlas() {
  if (atlas) return;
  atlas = await MT.loadMaps();
  paint();
}
// runs change (Client.txt) and ratings changed in the in-game waystone popup (another window, same storage)
MT.onChange(() => { if (S.view === 'atlas' && root?.isConnected) paint(); });
addEventListener('storage', (e) => {
  if (e.key !== 'gde.mapinfo' || !e.newValue) return;
  try {
    const saved = JSON.parse(e.newValue), def = M.DEFAULT_MAPINFO();
    for (const [k, v] of Object.entries(saved)) if (typeof v === typeof def[k] && (v === null) === (def[k] === null)) def[k] = v;
    mi = def;
    if (root?.isConnected) paint();
  } catch { /* not ours */ }
});

export async function renderMaps(el, c) {
  root = el;
  ctx = c;
  el.onclick = onClick;
  el.oninput = onInput;
  el.onchange = onChange;
  el.onkeydown = onKey;
  el.onfocusout = (e) => { if (e.target.dataset?.rename !== undefined && S.renaming) commitRename(e.target.value); };
  paint();
  if (!defs) {
    try {
      defs = M.defsFrom(await (await fetch('../assets/gde/map-mods.json')).json());
      tokens = {};
      M.useDefs(defs); // English mod labels (modes en / pt-en) come from these defs
    } catch (er) { ctx.toast(t('map.x.couldNotReadThe'), false, true); return; }
    paint();
  }
  if (S.view === 'atlas') loadAtlas();
}

// the build changed: PoB2 results computed for the old one no longer apply
export function mapsBuildChanged() { S.pob = null; S.rank = null; }
