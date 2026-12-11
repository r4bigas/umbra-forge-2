// Price check window (overlay.html#price), ported from Guia do Exilado 0.6.6 (MIT: src/app/features/price/
// price-check.component.* and price.service.ts; GdE follows Exiled Exchange 2). The app copies the item on the player's
// key press and sends its text here (native/price.rs); this page builds the filters (gde/price-build.js), runs ONE
// search on the trade site (or the currency exchange) and shows the listings. Searching again needs a click.
// Network: native/trade.rs only. The window never takes the game's focus, except while the player types in a field.
// "Similar items" (gde/price-estimate.js): a separate click on a rare runs up to 3 looser searches (5 pages) for its value.
// Whisper: one click = one chat message with the site's ready-made text (native chat_send, PoE2 in front).
import { parseItem } from '../gde/item-parser.js';
import { isPtItemText } from '../gde/item-lang.js';
import { noticeItem, toEnglishAsync } from '../gde/client-lang.js';
import { CURRENCY_OPTIONS, LISTED_OPTIONS, applyQuality, applyRange, buildExchangeQuery, buildPlan, buildSearchQuery, rangePctFor, withRange } from '../gde/price-build.js';
import { createPriceData } from '../gde/price-data.js';
import { toTip } from '../gde/price-tip.js';
import { socketedAugments } from '../gde/price-extraction.js';
import { EST_ENOUGH, EST_MAX_PAGES, canEstimate, cleanPrices, ladder, nearestRows, summarize } from '../gde/price-estimate.js';
import { MAX_LIMIT_WAIT, limitWait } from '../gde/upgrade-core.js';
import { CATALYSTS, applyCatalyst, canCatalyst, catalystAmounts } from '../gde/price-catalyst.js';
import { load, save } from '../gde/store.js';
import { compareClick, compareHTML, contextSwitch, createCompare, runCompare } from '../gde/compare-view.js';
import { getLang, locale, uiLang } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NINJA_BASE = 'https://poe.ninja/poe2/economy';
const LISTINGS = ['securable', 'available', 'online', 'any'];
export const PRICE_DEFAULTS = { enabled: true, league: '', statRange: 10, listing: 'securable', coreCurrency: 'exalted', showSeller: false, accountName: '', exact: false, defaultAll: false, scale: 1.25 };
/** Text and layout sizes of the price window and its listing preview (Configurações → Preço → Tamanho). */
export const PRICE_SCALES = [1, 1.15, 1.25, 1.4, 1.6];
/** The saved size, as a CSS zoom of the whole window page (the window follows the card's zoomed size, overlay.js). */
export function applyPriceScale(cfgNow) {
  const z = PRICE_SCALES.includes(Number(cfgNow?.scale)) ? Number(cfgNow.scale) : PRICE_DEFAULTS.scale;
  document.documentElement.style.zoom = String(z);
  return z;
}
const cfg = () => ({ ...PRICE_DEFAULTS, ...load('price.cfg', {}) });
const patchCfg = (p) => save('price.cfg', { ...cfg(), ...p });
const SVG_EYE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
// "Ir ao hideout" (the site's Travel to Hideout, GdE 0.8.1)
const SVG_HOME = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>';
const SVG_CHAT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const SVG_OUT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
const SVG_PIN = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9.5 1.5l5 5-1.4 1.4-1-.3-2.6 2.6.3 2.2-1.2 1.2-2.7-2.7L2 14.2 1.8 14l3.3-3.4L2.4 7.9l1.2-1.2 2.2.3 2.6-2.6-.3-1z" fill="currentColor"/></svg>';

export function mount(root, { t, native }) {
  document.body.classList.add('price-mode');
  let zoom = applyPriceScale(cfg());
  // a size change in Configurações reaches this window through the shared storage
  addEventListener('storage', (e) => { if (e.key === 'gde.price.cfg') zoom = applyPriceScale(cfg()); });
  const call = (cmd, args) => native.call(cmd, args).catch((e) => {
    // the site refused the saved trade login (native trade_auth): the same request once more without it
    if (['price_search', 'price_fetch', 'price_exchange'].includes(cmd) && /loginExpired/.test(String(e?.message ?? e))) return native.call(cmd, { ...args, anon: true });
    throw e;
  });
  // ---------------------------------------------------------------- service state (GdE PriceService)
  let data = null;
  let league = '', leagues = [], autoLeague = false, leagueChecked = false;
  const values = new Map();
  let rates = {}, oilValues = {};
  let currencyReady = Promise.resolve();
  let token = 0;
  let busy = false, error = '', listings = [], total = 0, bulk = [], reference = null, queryId = '', searched = false;
  // ---------------------------------------------------------------- view state (GdE PriceCheckComponent)
  let item = null, plan = null, locked = false, pinned = false, listing = 'securable', dirty = false, preparing = false, problem = '';
  let showHidden = false, collapsed = false, dd = '', leagueMenu = false, tipId = '', bulkSel = '';
  let augOpen = false, augAll = [], augKind = 'rune', augQuery = '', augPicked = '', augPrices = new Map();
  let catOpen = false, catSel = null, catPrices = new Map();
  let anoints = null;
  let checkNo = 0;
  // similar items estimate: null, or { busy, step, of, wait } while it runs, then { result, dropped, found, k, of, url } or { error }
  let near = null;
  // Ir ao hideout: listings already asked for (one click each) and the last answer
  const traveled = new Set();
  let travelNote = '';
  // Vigiar (live search, GdE 0.8.1): the query of the last search, the small form and its answer
  let lastQuery = null, watchOpen = false, watchMax = '', watchCur = 'exalted', watchNote = '';

  const tradeErr = (e) => {
    let j = null;
    try { j = JSON.parse(String(e?.message ?? e)); } catch { /* plain text */ }
    const m = j?.tradeError ?? String(e?.message ?? e);
    const n = /^(\w+):(\d+)$/.exec(m);
    if (n) return t({ wait: 'price.x.wait', limit: 'price.x.limit', status: 'price.x.status' }[n[1]] ?? 'price.x.status', { n: n[2] });
    return { offline: t('price.x.offline'), forbidden: t('price.x.forbidden') }[m] ?? m;
  };
  function watchHTML() {
    if (!watchOpen) return `<button type="button" class="pc-more" data-act="watchOpen" title="${esc(t('live.watchTip'))}">${esc(t('live.watch'))}</button>${watchNote ? `<p class="pc-note">${esc(watchNote)}</p>` : ''}`;
    const curs = ['exalted', 'divine', 'chaos'];
    return `<div class="pc-watch"><label>${esc(t('live.maxPrice'))} <input type="number" min="0" step="any" data-watch="max" value="${esc(watchMax)}" placeholder="—"></label>
      <select data-watch="cur" aria-label="${esc(t('live.currency'))}">${curs.map((c) => `<option value="${c}" ${c === watchCur ? 'selected' : ''}>${esc(data?.currency(c)?.text || c)}</option>`).join('')}</select>
      <button type="button" class="pc-more" data-act="watch">${esc(t('live.watchGo'))}</button></div>`;
  }
  const travelErr = (e) => {
    let j = null;
    try { j = JSON.parse(String(e?.message ?? e)); } catch { /* plain text */ }
    const m = j?.tradeError ?? '';
    return { login: t('price.travel.login'), loginExpired: t('price.travel.login'), league: t('price.travel.league'), noTravel: t('price.travel.fail') }[m] ?? tradeErr(e);
  };

  async function loadData() {
    if (data) return '';
    try { data = createPriceData(await call('price_data')); return ''; } catch (e) { return tradeErr(e); }
  }
  async function resolveLeague() {
    const wanted = cfg().league;
    if (league && (!wanted || leagueChecked)) return '';
    let r = null;
    try { r = await call('price_leagues'); leagues = r.list ?? []; } catch (e) { r = { error: tradeErr(e) }; }
    if (wanted) {
      leagueChecked = true;
      // a saved league that ended goes back to automatic; offline (or a private league "(PL123)") it is kept
      if (r.error || !leagues.length || /\(PL\d+\)$/.test(wanted) || leagues.some((l) => l.id === wanted)) { league = wanted; autoLeague = false; return ''; }
      values.clear();
      patchCfg({ league: '' });
    }
    if (r.error) return r.error;
    league = r.suggested;
    autoLeague = true;
    return '';
  }
  async function prepare() {
    const [err, lerr] = await Promise.all([loadData(), resolveLeague()]);
    if (err || lerr) return err || lerr;
    currencyReady = loadCurrency();
    return '';
  }
  async function loadCurrency() {
    const lg = league;
    try {
      const r = await call('price_ninja', { league: lg, kind: 'Currency' });
      if (!r || lg !== league) return;
      rates = r.rates ?? {};
      for (const [id, l] of Object.entries(r.lines)) values.set(id, l.value);
      values.set(r.primary || 'divine', 1);
    } catch { /* no reference values */ }
  }
  async function ninjaLines(kind) { try { return (await call('price_ninja', { league, kind }))?.lines ?? {}; } catch { return {}; } }
  async function loadAugmentPrices() {
    const out = new Map();
    for (const kind of ['Runes', 'SoulCores']) for (const l of Object.values(await ninjaLines(kind))) out.set(l.name.toLowerCase(), l.value);
    return out;
  }
  async function loadCatalystPrices() {
    const out = new Map();
    for (const [id, l] of Object.entries(await ninjaLines('Breach'))) out.set(id, l.value);
    return out;
  }
  async function loadOils() {
    const lg = league;
    const lines = await ninjaLines('Delirium');
    if (lg !== league) return;
    oilValues = Object.fromEntries(Object.entries(lines).map(([id, l]) => [id, l.value]));
    paint();
  }
  const toDiv = (id, amount) => (values.has(id) ? values.get(id) * amount : null);
  const num = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100).toLocaleString(locale());
  /** Value in a readable unit (Divine, or the core currency for small values). */
  function parts(div) {
    const core = cfg().coreCurrency;
    const perDiv = rates[core];
    const useDiv = div == null || div >= 0.8 || !perDiv;
    const id = useDiv ? 'divine' : core;
    const v = div == null ? 0 : useDiv ? div : div * perDiv;
    return { n: div == null ? '—' : num(v), id, text: data?.currency(id)?.text ?? id };
  }
  const image = (id) => data?.currency(id)?.image ?? '';
  function format(div) {
    if (div == null) return '—';
    const core = cfg().coreCurrency;
    const perDiv = rates[core];
    if (div >= 0.8 || !perDiv) return `${num(div)} div`;
    return `${num(div * perDiv)} ${core === 'exalted' ? 'ex' : 'c'}`;
  }
  function ago(iso) {
    const ms = Date.now() - new Date(iso).getTime();
    const rtf = new Intl.RelativeTimeFormat(uiLang() === 'en' ? 'en' : 'pt-BR', { numeric: 'auto', style: 'short' });
    const min = Math.round(ms / 60000);
    if (min < 60) return rtf.format(-Math.max(min, 0), 'minute');
    if (min < 1440) return rtf.format(-Math.round(min / 60), 'hour');
    const days = Math.round(min / 1440);
    return days < 30 ? rtf.format(-days, 'day') : rtf.format(-Math.floor(days / 30), 'month');
  }
  const statusOf = (a) => (a?.online ? (a.online.status === 'afk' ? 'afk' : 'online') : 'offline');
  const tradeUrl = () => (queryId ? `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}/${queryId}` : '');
  /** Price fixing warning (EE2): many listings, few in common currencies. */
  function likelyFixed() {
    if (listings.length <= 15) return false;
    return listings.filter((r) => /chaos|exalted|divine/i.test(r.currency) || (/^(aug|regal|transmute)$/i.test(r.currency) && r.amount < 30)).length < 5;
  }

  function resetResults() {
    travelNote = ''; traveled.clear(); lastQuery = null; watchOpen = false; watchNote = '';
    token++; busy = false; error = ''; listings = []; bulk = []; total = 0; reference = null; queryId = ''; searched = false; near = null;
  }
  async function run() {
    const my = ++token;
    busy = true; error = ''; listings = []; bulk = []; total = 0; reference = null; queryId = ''; near = null;
    paint();
    try {
      if (plan.mode === 'bulk' && plan.bulk) await runBulk(my);
      else if (plan.mode === 'search') await runSearch(my);
      if (my === token) searched = true;
    } finally { if (my === token) { busy = false; paint(); } }
  }
  async function runSearch(my) {
    const lg = league;
    let s;
    let q = buildSearchQuery(plan, listing);
    try { s = await call('price_search', { league: lg, query: q }); } catch (e) {
      // the site refuses searches with many filters ("special OR normal" groups count twice): retry without them
      const msg = tradeErr(e);
      if (!/too complex/i.test(msg) || !plan.stats.some((x) => (x.enabled && x.anyOrigin && x.alt) || (!x.enabled && x.kind === 'stat'))) { if (my === token) error = msg; return; }
      q = buildSearchQuery(plan, listing, undefined, true);
      try { s = await call('price_search', { league: lg, query: q }); } catch (e2) { if (my === token) error = tradeErr(e2); return; }
    }
    if (my !== token) return;
    total = s.total; queryId = s.id; lastQuery = q;
    await currencyReady;
    // the first two pages (10 + 10) go out together; the list shows as soon as the first one arrives (EE2)
    const pages = [s.result.slice(0, 10), s.result.slice(10, 20)].filter((p) => p.length);
    const done = [];
    await Promise.all(pages.map(async (ids, i) => {
      let f;
      try { f = await call('price_fetch', { ids, queryId: s.id }); } catch (e) { if (i === 0 && my === token) error = tradeErr(e); return; }
      if (my !== token) return;
      done[i] = toRows(f);
      listings = group([].concat(...done.filter(Boolean)));
      paint();
    }));
  }
  /** One trade call for the similar items ladder; when the site asks to wait (up to 15 s), waits and tries again. */
  async function req(cmd, args, my) {
    for (let i = 0; i < 4; i++) {
      try { return await call(cmd, args); } catch (e) {
        const w = limitWait(e);
        if (!w || w > MAX_LIMIT_WAIT || my !== token) throw e;
        near = { ...near, wait: w }; paint();
        await new Promise((r) => setTimeout(r, w * 1000 + 250));
        if (my !== token) throw e;
        near = { ...near, wait: 0 };
      }
    }
    return call(cmd, args);
  }
  /** Similar items: the ladder of looser searches, closest first, until enough priced listings (one player click). */
  async function runNear() {
    const p = plan;
    const steps = ladder(p, listing);
    if (!steps.length || near?.busy) return;
    const my = token, lg = league;
    near = { busy: true, step: 0, of: steps.length, wait: 0 };
    paint();
    await currencyReady;
    const seen = new Map();
    const used = new Map(); // step weight -> { k, of, total, url } of every search that ran
    let pages = 0;
    try {
      for (let i = 0; i < steps.length && pages < EST_MAX_PAGES; i++) {
        near = { ...near, step: i + 1 }; paint();
        const s = await req('price_search', { league: lg, query: steps[i].query }, my);
        if (my !== token) return;
        used.set(steps[i].weight, { k: steps[i].k, of: steps[i].of, total: s.total, url: s.id ? `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(lg)}/${s.id}` : '' });
        const ids = s.result.slice(0, Math.min(20, (EST_MAX_PAGES - pages) * 10));
        for (let j = 0; j < ids.length && pages < EST_MAX_PAGES; j += 10) {
          const f = await req('price_fetch', { ids: ids.slice(j, j + 10), queryId: s.id }, my);
          pages++;
          if (my !== token) return;
          for (const r of toRows(f)) if (!seen.has(r.id)) seen.set(r.id, { id: r.id, div: r.div, account: r.account, at: r.at, weight: steps[i].weight });
        }
        if ([...seen.values()].filter((r) => r.div !== null).length >= EST_ENOUGH) break;
      }
      const pool = nearestRows([...seen.values()]);
      const c = cleanPrices(pool);
      // the loosest step the estimate used names its basis (mods kept, how many similar listings) and its site link
      const basis = used.get(Math.min(...pool.map((r) => r.weight))) ?? [...used.values()].pop() ?? {};
      near = { result: summarize(c.rows, c.rows.filter((r) => r.weight === steps[0].weight).length), dropped: c.dropped, found: seen.size, ...basis };
    } catch (e) {
      if (my !== token) return;
      near = { error: tradeErr(e) };
    }
    paint();
  }
  /** Whisper in the game format when the site does not send the ready-made text. */
  function buildWhisper(r, price, currencyText) {
    const ign = r.listing.account?.lastCharacterName;
    const name = r.item.name || r.item.typeLine || r.item.baseType;
    if (!ign || !name) return '';
    const cost = price ? ` listed for ${price.amount} ${currencyText ?? price.currency}` : '';
    return `@${ign} Hi, I would like to buy your ${name}${cost} in ${league}`;
  }
  function toRows(items) {
    const mine = cfg().accountName.trim().toLowerCase();
    return items.map((r) => {
      const price = r.listing.price;
      const cur = price ? data.currency(price.currency) : undefined;
      const prop = (name) => r.item.properties?.find((p) => p.name === name)?.values?.[0]?.[0];
      const n = (v) => (v ? Number(/-?\d+/.exec(v)?.[0]) || null : null);
      return {
        id: r.id, amount: price?.amount ?? 0, currency: price?.currency ?? '', currencyText: cur?.text ?? price?.currency ?? '—', image: cur?.image ?? '',
        div: price ? toDiv(price.currency, price.amount) : null, ago: ago(r.listing.indexed), at: Date.parse(r.listing.indexed) || 0, agoFull: new Date(r.listing.indexed).toLocaleString(locale()),
        status: statusOf(r.listing.account), instant: r.listing.fee != null, account: r.listing.account?.name ?? '', ign: r.listing.account?.lastCharacterName ?? '',
        ilvl: r.item.ilvl ?? null, level: n(prop('Level')), quality: n(prop('Quality')), corrupted: !!r.item.corrupted, count: 1,
        dps: typeof r.item.extended?.dps === 'number' ? r.item.extended.dps : null, tip: toTip(r.item),
        mine: !!mine && String(r.listing.account?.name ?? '').toLowerCase() === mine, gone: !!r.gone, demand: !!r.listing.in_demand,
        whisper: typeof r.listing.whisper === 'string' && r.listing.whisper ? r.listing.whisper : buildWhisper(r, price, cur?.text),
        travel: typeof r.listing.hideout_token === 'string' ? r.listing.hideout_token : '',
      };
    });
  }
  /** Merges repeated listings of the same seller at the same price. */
  function group(rows) {
    const out = [];
    for (const r of rows) {
      const same = out.find((o) => o.account === r.account && o.currency === r.currency && o.amount === r.amount);
      if (same) same.count++; else out.push({ ...r });
    }
    return out;
  }
  async function runBulk(my) {
    const it = plan.bulk;
    const core = cfg().coreCurrency;
    const have = [core, 'divine', 'chaos'].filter((h, i, a) => a.indexOf(h) === i && h !== it.id);
    loadNinja(my);
    let r;
    try { r = await call('price_exchange', { league, query: buildExchangeQuery(it.id, have, listing) }); } catch (e) { if (my === token) error = tradeErr(e); return; }
    if (my !== token) return;
    total = r.total; queryId = r.id;
    const rows = [];
    for (const raw of r.result) {
      const offer = raw.listing?.offers?.[0];
      if (!offer || !offer.item.amount) continue;
      const cur = data.currency(offer.exchange.currency);
      const rate = offer.exchange.amount / offer.item.amount;
      rows.push({ have: offer.exchange.currency, haveText: cur?.text ?? offer.exchange.currency, image: cur?.image ?? '', rate, lot: offer.item.amount, lotPay: offer.exchange.amount,
        stock: offer.item.stock, ago: ago(raw.listing.indexed), agoFull: new Date(raw.listing.indexed).toLocaleString(locale()), status: statusOf(raw.listing.account), div: toDiv(offer.exchange.currency, rate) });
    }
    rows.sort((a, b) => (a.div ?? Infinity) - (b.div ?? Infinity));
    bulk = rows.slice(0, 60);
  }
  async function loadNinja(my) {
    const it = plan.bulk;
    let r;
    try { r = await call('price_ninja', { league, kind: it.group }); } catch { return; }
    if (my !== token || !r) return;
    const line = r.lines[it.id];
    if (!line) return;
    const url = it.group === 'Currency' ? `${NINJA_BASE}/${league.toLowerCase().replace(/\s+/g, '')}/currency/${line.detailsId}` : '';
    const sorted = Object.entries(r.lines).filter(([, l]) => l.value > 0).sort((a, b) => a[1].value - b[1].value);
    const at = sorted.findIndex(([id]) => id === it.id);
    const near = at < 0 ? [] : [...sorted.slice(Math.max(0, at - 2), at), ...sorted.slice(at + 1, at + 3)];
    const related = near.map(([, l]) => ({ name: l.name, div: l.value, change: l.change, image: l.image ? (l.image.startsWith('http') ? l.image : 'https://web.poecdn.com' + l.image) : '' }));
    reference = { name: line.name, div: line.value, change: line.change, volume: line.volume, url, spark: line.spark ?? [], related };
    paint();
  }

  // ---------------------------------------------------------------- flow (GdE PriceCheckComponent)
  const rangePct = () => rangePctFor(item, cfg().exact);
  const withCatalyst = (it) => {
    const type = catSel ? CATALYSTS.find((c) => c.id === catSel.id) : undefined;
    return type ? applyCatalyst(it, type, catSel.amount) : it;
  };
  /** "Check all filters" setting: turns on all visible modifiers (EE2). */
  function withDefaults(p) {
    if (!cfg().defaultAll || p.mode !== 'search' || p.statsIgnored) return p;
    return { ...p, stats: p.stats.map((s) => (s.kind === 'stat' && !s.hidden && s.tradeId ? { ...s, enabled: true } : s)) };
  }
  // compare hotkey: the same window shows the PoB2 comparison card instead of the price check (gde/compare-view.js)
  let cmp = null;
  function startCompare(text, lock) {
    ++checkNo; locked = lock; pinned = false; tipId = ''; dd = ''; leagueMenu = false;
    call('price_tip', { tip: null }).catch(() => {});
    cmp ??= createCompare('overlay');
    runCompare(cmp, text, { native, onChange: paint });
  }
  function paintCompare() {
    root.innerHTML = `<div class="pc cmp ov-card" data-hit style="max-height:${Math.round(Math.max(240, screen.availHeight - 24) / zoom)}px">
      <div class="pc-top"><span class="ov-grip" data-drag title="${esc(t('nat.ov.drag'))}"></span>
        <span class="cmp-title">${esc(t('compare.title'))}${locked ? ' 🔒' : ''}</span>${contextSwitch(cmp, t)}
        <button type="button" class="pc-pin${pinned ? ' on' : ''}" data-act="pin" title="${esc(t(pinned ? 'price.unpin' : 'price.pin'))}" aria-label="pin">${SVG_PIN}</button>
        <button type="button" class="ov-x" data-act="close" title="${esc(t('price.close'))}" aria-label="${esc(t('price.close'))}">×</button></div>
      <div class="pc-body">${compareHTML(cmp, t, locale())}</div></div>`;
  }
  async function start(text, lock) {
    cmp = null;
    const check = ++checkNo;
    preparing = false; locked = lock; pinned = false; problem = ''; showHidden = false; collapsed = false; dirty = false; plan = null; item = null;
    tipId = ''; augOpen = false; augPicked = ''; augQuery = ''; catOpen = false; catSel = null; dd = ''; leagueMenu = false; bulkSel = '';
    call('price_tip', { tip: null }).catch(() => {});
    resetResults();
    // an item copied on a Portuguese client is read as English (GdE item-lang)
    if (isPtItemText(text)) {
      preparing = true; paint();
      const r = await toEnglishAsync(text, native);
      if (check !== checkNo) return;
      preparing = false;
      if (r.error) { problem = t('price.x.ptFailed'); return paint(); }
      text = r.text;
    } else noticeItem(text);
    item = parseItem(text);
    if (!item) { problem = t('price.notItem'); return paint(); }
    listing = cfg().listing;
    preparing = true; paint();
    const err = await prepare();
    if (check !== checkNo) return;
    preparing = false;
    if (err) { problem = err; return paint(); }
    plan = withDefaults(buildPlan(item, data, rangePct()));
    loadExtraction(item);
    if (plan.stats.some((s) => s.tag === 'enchant')) { data.anoints().then((a) => { anoints = a; paint(); }); loadOils(); }
    if (plan.mode === 'unsupported') { problem = plan.reason ? t(plan.reason, { cls: plan.reasonArg ?? '?' }) : t('price.unsupported'); return paint(); }
    await search();
  }
  async function search() {
    if (!plan) return;
    if (busy) { dirty = true; return paint(); } // a search is running: what changed is not in it
    dirty = false; tipId = '';
    call('price_tip', { tip: null }).catch(() => {});
    await run();
  }
  const touch = () => { dirty = true; paint(); };
  async function loadExtraction(it) {
    if (!it.mods.some((m) => m.kind === 'rune')) return;
    if (!augAll.length) augAll = await data.augments();
    const lg = league;
    const prices = await loadAugmentPrices();
    if (lg === league) { augPrices = prices; paint(); }
  }
  function extraction() {
    const first = listings[0]?.div;
    if (!item || first == null) return null;
    const runes = socketedAugments(item, augAll).filter((r) => augPrices.has(r.name.toLowerCase()));
    if (!runes.length) return null;
    const sum = runes.reduce((s, r) => s + r.count * (augPrices.get(r.name.toLowerCase()) ?? 0), 0);
    const orb = toDiv('orb-of-extraction', 1);
    if (orb === null) return null;
    const profit = sum - orb;
    if (profit <= 0 || first >= profit) return null;
    return { total: sum, orb, profit, names: runes.map((r) => (r.count > 1 ? `${r.count}× ${r.name}` : r.name)).join(', ') };
  }
  function estimate() {
    const p = plan;
    if (!p || p.mode !== 'search' || p.rarity !== 'Rare' || p.unique) return null;
    // one listing per seller, no stale or far-off prices (gde/price-estimate.js cleanPrices)
    const c = cleanPrices(listings.slice(0, 20));
    const divs = c.rows.map((r) => r.div).sort((a, b) => a - b);
    if (divs.length < 2) return null;
    const out = divs.length >= 3 ? summarize(c.rows) : { low: divs[0], mid: divs[0], high: divs[1] };
    const gone = c.dropped.seller + c.dropped.stale + c.dropped.outlier;
    return { ...out, level: total >= 20 && divs.length >= 8 ? 'high' : total >= 5 ? 'mid' : 'low', dropped: c.dropped, gone };
  }
  function augRows() {
    const p = plan;
    if (!p?.augCategory) return [];
    const n = Math.max(1, p.sockets.empty), q = augQuery.trim().toLowerCase(), rows = [];
    for (const a of augAll) {
      if (a.kind !== augKind) continue;
      const e = a.effects.find((x) => x.cats.includes(p.augCategory));
      if (!e) continue;
      let i = 0;
      const text = e.text.replace(/#/g, () => String((e.values[i++] ?? 0) * n));
      if (q && !a.name.toLowerCase().includes(q) && !text.toLowerCase().includes(q)) continue;
      rows.push({ name: a.name, icon: a.icon, tier: a.tier, text, id: e.id, value: (e.values[0] ?? 0) * n });
    }
    return rows.slice(0, 60);
  }
  function catRows() {
    const jewel = item?.itemClass === 'Jewels';
    return CATALYSTS.map((c) => {
      const tradeId = jewel ? c.refined : c.normal;
      const entry = data?.currency(tradeId);
      return { id: c.id, name: entry?.text ?? tradeId, icon: entry?.image ?? '', tags: c.tags.join(', '), unit: catPrices.get(tradeId) ?? null, on: catSel?.id === c.id };
    });
  }
  function pickCatalyst(id, amount) {
    const amounts = catalystAmounts(item?.itemClass ?? '');
    let next;
    if (id === null) next = catSel && amount !== undefined ? { id: catSel.id, amount } : catSel;
    else if (catSel?.id === id && amount === undefined) next = null;
    else next = { id, amount: amount ?? catSel?.amount ?? amounts.find((a) => a > 0) ?? 20 };
    if (next && next.amount === 0) next = null;
    catSel = next;
    if (!item || !plan) return;
    augPicked = '';
    plan = withDefaults(buildPlan(withCatalyst(item), data, rangePct(), plan.preset === 'base' ? 'base' : 'pseudo'));
    touch();
  }
  /** Numeric chips the item allows (item level, quality, sockets, required level...). */
  function numChips(p) {
    if (p.mode !== 'search') return [];
    const f = p.filters, out = [];
    if (f.ilvl.min !== null && !p.unique && !p.gem && !p.isWaystone) out.push({ key: 'ilvl', label: 'price.ilvl', max: false });
    if (p.isWaystone && f.tier.min) out.push({ key: 'tier', label: 'price.tier', max: true });
    if (p.gem) out.push({ key: 'gemLevel', label: 'price.gemLevel', max: true });
    if (p.gem && f.gemSockets.min) out.push({ key: 'gemSockets', label: 'price.gemSockets', max: false });
    if (f.quality.min) out.push({ key: 'quality', label: 'price.quality', max: false });
    if (!p.gem && f.sockets.min) out.push({ key: 'sockets', label: 'price.sockets', max: false });
    if (f.reqLevel.max && !p.gem && !p.unique && !p.isWaystone) out.push({ key: 'reqLevel', label: 'price.reqLevel', max: false, maxOnly: true });
    return out;
  }
  const showFlags = (p) => p.mode === 'search' && !p.unique && !p.gem && !p.isWaystone;
  /** Game icon of a currency or item by its English name (trade site static list). */
  const icon = (name) => data?.currency(name)?.image ?? '';
  const statIcon = (s) => {
    const o = s.origin ?? s.tag;
    return icon(o === 'corrupted' ? 'Vaal Orb' : o === 'fractured' ? 'Fracturing Orb' : o === 'desecrated' ? 'Preserved Rib' : o === 'crafted' ? 'Essence of Abrasion' : o === 'rune' ? 'Desert Rune' : '');
  };
  const statGlyph = (s) => { const o = s.origin ?? s.tag; return o === 'pseudo' ? 'Σ' : o === 'implicit' ? '◆' : o === 'enchant' ? '✦' : o === 'property' ? '▣' : o === 'sanctum' ? '✧' : '•'; };
  const segs = (text) => text.split(/([+-]?\d+(?:[.,]\d+)?%?)/).filter((x) => x !== '').map((x) => (/^[+-]?\d/.test(x) ? `<b>${esc(x)}</b>` : esc(x))).join('');
  function oilsOf(s) {
    if (!anoints || s.tag !== 'enchant') return null;
    const ids = anoints.map[s.text.toLowerCase().trim()];
    if (!ids?.length) return null;
    const pt = getLang() === 'pt';
    let sum = 0;
    const oils = ids.map((i) => {
      const o = anoints.oils[i];
      const v = oilValues[o?.id ?? ''];
      sum = sum !== null && v !== undefined ? sum + v : null;
      return { name: o ? (pt ? o.pt : o.en) : '', icon: o?.icon ?? '' };
    });
    return { oils, div: sum };
  }
  const headIcon = (p) => (p.mode === 'search' && (p.unique || p.filters.byBase || !p.canToggleBase) ? listings.find((r) => r.tip?.icon)?.tip?.icon ?? '' : '');
  const headTitle = (p) => (p.mode === 'search' && !p.unique && (p.rarity === 'Rare' || p.rarity === 'Magic') && p.subtitle ? p.subtitle : p.title);
  const spark = (d) => {
    if (!d || d.length < 2) return '';
    const min = Math.min(...d), span = Math.max(...d) - min || 1;
    return d.map((v, i) => `${((i / (d.length - 1)) * 60).toFixed(1)},${(16 - ((v - min) / span) * 14).toFixed(1)}`).join(' ');
  };

  // ---------------------------------------------------------------- view
  /** Numeric field (GdE NumFieldComponent): read only; wheel or drag changes it, a click opens it for typing. */
  const NUM = (v, key, ph = '') => `<input class="pc-num" type="text" inputmode="numeric" readonly data-num="${key}" value="${v ?? ''}" placeholder="${esc(ph)}" title="${esc(t('price.numHint'))}">`;
  const ddMenu = (which, cur, opts, label, title) => `<div class="pc-dd"><button type="button" class="pc-ddb" data-dd="${which}" title="${esc(title)}">${esc(label(cur))} <i>⌄</i></button>
    ${dd === which ? `<div class="pc-ddl">${opts.map((o) => `<button type="button" class="pc-ddi${o === cur ? ' on' : ''}" data-pick="${which}" data-v="${esc(o)}">${esc(label(o))}</button>`).join('')}</div>` : ''}</div>`;
  const cycleBtn = (on, red, grn, act, ic, label, title) => `<button type="button" class="pc-cp${on ? ' on' : ''}${red ? ' red' : ''}${grn ? ' grn' : ''}" data-act="${act}" title="${esc(title)}">${ic ? `<img src="${esc(ic)}" alt="" class="pc-ico s">` : ''}${esc(label)}</button>`;

  function bulkHead(p) {
    const ref = reference;
    const v = ref ? parts(ref.div) : null;
    const w = ref && p.bulk.stack > 1 ? parts(ref.div * p.bulk.stack) : null;
    return `<div class="cx-head"><div class="cx-main"><span class="cx-n">1</span>${p.bulk.image ? `<img src="${esc(p.bulk.image)}" alt="" class="pc-ico">` : ''}<span class="cx-name">${esc(p.bulk.text)}</span>
        ${ref ? `<span class="cx-eq">⇄</span><span class="cx-v">${esc(v.n)}</span>${image(v.id) ? `<img src="${esc(image(v.id))}" alt="" class="pc-ico">` : ''}<span class="cx-name">${esc(v.text)}</span>
          ${ref.change !== null && ref.change !== undefined ? `<span class="ref-c ${ref.change > 0 ? 'up' : ref.change < 0 ? 'down' : ''}">${ref.change > 0 ? '+' : ''}${num(ref.change)}%</span>` : ''}` : ''}</div>
      ${ref ? `${w ? `<div class="cx-stack">${t('price.cx.stack')}: <b>${p.bulk.stack}</b> ⇄ <b>${esc(w.n)}</b>${image(w.id) ? `<img src="${esc(image(w.id))}" alt="" class="pc-ico s">` : ''} ${esc(w.text)}</div>` : ''}
        <div class="cx-src"><button type="button" class="lnk" data-url="${esc(ref.url)}" ${ref.url ? '' : 'disabled'} title="${esc(t('price.ninja'))}">${t('price.cx.source')}</button>
          ${spark(ref.spark) ? `<svg class="pc-spark" viewBox="0 0 60 18" aria-hidden="true"><polyline points="${spark(ref.spark)}"/></svg>` : ''}</div>` : ''}</div>
      ${ref?.related.length ? `<div class="pc-rel"><span class="rel-t">${t('price.related')}</span>${ref.related.map((x) => `<span class="rel-i" title="${esc(x.name)}">${x.image ? `<img src="${esc(x.image)}" alt="" class="pc-ico s">` : ''}<span class="rn">${esc(x.name)}</span> <b>${format(x.div)}</b></span>`).join('')}</div>` : ''}`;
  }

  function filtersHTML(p) {
    const f = p.filters;
    const visible = showHidden ? p.stats : p.stats.filter((s) => !s.hidden);
    const hiddenCount = p.stats.filter((s) => s.hidden).length;
    const enabled = p.stats.filter((s) => s.enabled).length;
    const canQ = p.stats.some((s) => s.kind === 'prop' && ['ar', 'ev', 'es', 'pdps'].includes(s.propKey ?? ''));
    const catCost = (() => { const r = catSel ? catRows().find((x) => x.id === catSel.id) : null; return r && r.unit !== null ? r.unit * catSel.amount : null; })();
    return `${p.reason ? `<p class="pc-note">${esc(t(p.reason, { cls: p.reasonArg ?? '?' }))}</p>` : ''}
      <div class="pc-fgrid">
        <div class="pc-fr"><span class="pc-fl">${t('price.category')}</span>${p.canToggleBase ? `<button type="button" class="pc-fv" data-act="byBase" title="${esc(t('price.catHint'))}">${esc(f.byBase ? p.baseType : p.categoryLabel)} <i>⌄</i></button>` : `<span class="pc-fv static">${esc(p.fixedLabel)}</span>`}</div>
        ${showFlags(p) ? `<div class="pc-fr"><span class="pc-fl">${t('price.rarityLabel')}</span><button type="button" class="pc-fv${f.rarity.enabled ? ' on' : ''}" data-act="rarity" title="${esc(t('price.rarityHint'))}">${t(f.rarity.enabled ? 'price.rarity.' + f.rarity.value : 'price.rarityAnyShort')} <i>⌄</i></button></div>` : ''}
        ${numChips(p).map((c) => `<div class="pc-fr${f[c.key].enabled ? '' : ' off'}"><span class="pc-fl click" data-act="toggleNum" data-k="${c.key}">${t(c.label)}${c.maxOnly ? ' ≤' : ''}</span>
          <span class="pc-fn">${c.maxOnly ? '' : NUM(f[c.key].min, `f.${c.key}.min`, t('price.min'))}${c.max || c.maxOnly ? NUM(f[c.key].max, `f.${c.key}.max`, t('price.max')) : ''}</span></div>`).join('')}
        ${p.canBase ? `<div class="pc-fr"><span class="pc-fl">${t('price.presetLabel')}</span><button type="button" class="pc-fv${p.preset === 'base' ? ' on' : ''}" data-act="preset" title="${esc(t('price.presetBaseHint'))}">${t(p.preset === 'base' ? 'price.presetBase' : 'price.presetMods')} <i>⌄</i></button></div>` : ''}
      </div>
      <div class="pc-srow">
        ${!p.isWaystone ? cycleBtn(f.corrupted !== 'any', f.corrupted === 'yes', f.corrupted === 'no', 'corrupted', icon('Vaal Orb'), t(f.corrupted === 'yes' ? 'price.corrupted' : f.corrupted === 'no' ? 'price.clean' : 'price.corruptedAny'), t('price.corrHint')) : ''}
        ${p.foilItem ? cycleBtn(f.foil === 'yes', f.foil === 'yes', false, 'flag-foil', '', t('price.foil.' + f.foil), t('price.flagHint')) : ''}
        ${showFlags(p) ? cycleBtn(f.mirrored !== 'any', f.mirrored === 'yes', f.mirrored === 'no', 'flag-mirrored', icon('Mirror of Kalandra'), t('price.mirrored.' + f.mirrored), t('price.flagHint'))
          + cycleBtn(f.sanctified !== 'any', f.sanctified === 'yes', f.sanctified === 'no', 'flag-sanctified', icon('Omen of Sanctification'), t('price.sanctified.' + f.sanctified), t('price.flagHint')) : ''}
      </div>
      ${p.stats.length ? `<button type="button" class="pc-mhead" data-act="collapse"><span class="mt">${t('price.filtersTitle')}</span><span class="grow"></span><span class="mc">${t('price.countOf', { n: enabled, m: p.stats.length })}</span><i class="${collapsed ? '' : 'up'}">⌄</i></button>` : ''}
      ${p.candidates.length ? `<div class="pc-cand"><span class="rel-t">${t('price.candidates')}</span>${p.candidates.map((c) => `<button type="button" class="pc-tg" data-act="unique" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
      ${p.augCategory && p.sockets.empty > 0 ? `<div class="pc-aug"><button type="button" class="pc-tg${augOpen || augPicked ? ' on' : ''}" data-act="aug">${t('price.aug', { n: p.sockets.empty })}${augPicked ? ': ' + esc(augPicked) : ''}</button>
        ${augOpen ? `<div class="pc-augp"><div class="pc-augbar">${['rune', 'soulcore', 'idol'].map((k) => `<button type="button" class="pc-tg${augKind === k ? ' on' : ''}" data-act="augKind" data-v="${k}">${t('price.augKind.' + k)}</button>`).join('')}
          <input type="text" class="pc-augq" readonly data-text="aug" placeholder="${esc(t('price.augSearch'))}" value="${esc(augQuery)}"></div>
          <div class="pc-augl">${augRows().map((r) => `<button type="button" class="pc-augi${augPicked === r.name ? ' on' : ''}" data-act="augPick" data-v="${esc(r.name)}">${r.icon ? `<img src="${esc(r.icon)}" alt="">` : ''}<span class="an">${esc(r.name)}</span><span class="at">${esc(r.text)}</span></button>`).join('') || `<p class="pc-note small">${t('price.augNone')}</p>`}</div></div>` : ''}</div>` : ''}
      ${p.mode === 'search' && item && canCatalyst(item) ? `<div class="pc-aug"><button type="button" class="pc-tg${catOpen || catSel ? ' on' : ''}" data-act="cat">${t('price.cat')}${catSel ? `: ${esc(catSel.id)} ${catSel.amount}%` : ''}</button>
        ${catOpen ? `<div class="pc-augp"><div class="pc-augbar">${catalystAmounts(item.itemClass).map((a) => `<button type="button" class="pc-tg${(catSel?.amount ?? 0) === a ? ' on' : ''}" data-act="catAmount" data-v="${a}" ${!catSel && a > 0 ? 'disabled' : ''}>${a}%</button>`).join('')}
            ${catCost !== null ? `<span class="pc-note small">${format(catCost)}</span>` : ''}</div>
          <div class="pc-augl">${catRows().map((r) => `<button type="button" class="pc-augi${r.on ? ' on' : ''}" data-act="catPick" data-v="${esc(r.id)}">${r.icon ? `<img src="${esc(r.icon)}" alt="">` : ''}<span class="an">${esc(r.name)}</span><span class="at">${esc(r.tags)}${r.unit !== null ? ' · ' + format(r.unit) : ''}</span></button>`).join('')}</div></div>` : ''}</div>` : ''}
      ${visible.length && !collapsed ? `<div class="pc-srs">${visible.map((s) => {
        const i = p.stats.indexOf(s);
        const ic = statIcon(s);
        const an = oilsOf(s);
        const kind = s.origin ?? s.tag;
        const r2 = (s.tag !== 'property' && s.tag !== 'explicit') || s.origin || s.variant || s.alt;
        return `<div class="pc-sr k-${esc(kind)}${s.enabled ? '' : ' off'}${s.hidden ? ' hid' : ''}">
          <button type="button" class="pc-rt${s.enabled ? ' on' : ''}" data-act="stat" data-i="${i}" aria-label="${esc(s.text)}"></button>
          <span class="pc-ri">${ic ? `<img src="${esc(ic)}" alt="">` : `<span class="gl">${statGlyph(s)}</span>`}</span>
          <div class="pc-rx" data-act="stat" data-i="${i}">
            <div class="r1">${segs(s.text)}${s.tier != null ? ` <span class="pc-tier t-${s.tier > 3 ? 'low' : s.tier}">T${s.tier}</span>` : ''}</div>
            ${r2 ? `<div class="r2">${s.tag !== 'property' && (s.tag !== 'explicit' || s.origin) ? `<span class="lb">${esc(t('price.tag.' + (s.origin === 'corrupted' ? 'corrupted' : s.tag)))}</span>` : ''}
              ${s.variant ? `<span class="lb vr">${t('price.variant')}</span>` : ''}
              ${s.alt ? `<span class="pc-seg" title="${esc(t('price.originHint'))}"><button type="button" class="${s.anyOrigin ? '' : 'on'}" data-act="origin" data-i="${i}" data-v="0">${t('price.originOnly')}</button><button type="button" class="${s.anyOrigin ? 'on' : ''}" data-act="origin" data-i="${i}" data-v="1">${t('price.originAny')}</button></span>` : ''}</div>` : ''}
            ${s.roll != null && s.kind === 'stat' ? `<div class="pc-roll"><i style="width:${Math.round(s.roll * 100)}%"></i></div>` : ''}
          </div>
          ${an ? `<span class="pc-oils">${an.oils.map((o) => `<img src="${esc(o.icon)}" title="${esc(o.name)}" alt="">`).join('')}${an.div !== null ? `<span class="oc">→ ${format(an.div)}</span>` : ''}</span>` : ''}
          ${s.value !== null ? `<span class="pc-mm"><span class="mn"><small>≥</small>${NUM(s.min, `s.${i}.min`, t('price.min'))}</span><span class="mn"><small>≤</small>${NUM(s.max, `s.${i}.max`, t('price.max'))}</span></span>` : ''}
        </div>`;
      }).join('')}</div>` : ''}
      ${p.stats.length ? `<div class="pc-mrow">${hiddenCount ? `<button type="button" class="lnk${showHidden ? ' on' : ''}" data-act="hidden">${t('price.hidden')} (${hiddenCount})</button>` : ''}<span class="grow"></span>
        ${canQ ? `<span class="pc-qed"><span>${t('price.simQuality')}</span>${NUM(p.simQuality ?? p.itemQuality, 'simq')}<span>%</span>${p.simQuality !== null ? `<button type="button" class="lnk" data-act="simReset">${t('price.simReset', { q: p.itemQuality })}</button>` : ''}</span>` : ''}</div>` : ''}
      ${p.statsIgnored ? `<p class="pc-note small">${t('price.statsIgnored')}</p>` : ''}
      ${p.unmatched.length ? `<p class="pc-note small" title="${esc(p.unmatched.join('\n'))}">${t('price.unmatched', { n: p.unmatched.length })}</p>` : ''}`;
  }

  function actionsHTML(p) {
    const exact = cfg().exact;
    const est = estimate();
    const ev = est ? parts(est.mid) : null;
    return `${p.mode === 'search' && p.stats.length && !p.fixedRange ? `<div class="pc-rmode">
        <button type="button" class="pc-rm${exact ? ' on' : ''}" data-act="exact" data-v="1" title="${esc(t('price.rangeExactHint'))}"><i></i>${t('price.rangeExact')}</button>
        <button type="button" class="pc-rm${exact ? '' : ' on'}" data-act="exact" data-v="0" title="${esc(t('price.rangeBroadHint', { n: 10 }))}"><i></i>${t('price.rangeBroad', { n: 10 })}</button></div>` : ''}
      <div class="pc-matched"><span class="m-l">${p.mode === 'search' ? `<b>${num(total)}</b> ${t('price.listingsN')}` : t('price.cheapest')}</span><span class="grow"></span>
        ${tradeUrl() ? `<button type="button" class="pc-trade" data-url="${esc(tradeUrl())}" title="${esc(t('price.openSiteHint'))}">${t('price.openSite')} ↗</button>` : ''}
        <button type="button" class="pc-go${dirty ? ' hot' : ''}" data-act="search" ${busy ? 'disabled' : ''}>${t(busy ? 'price.searching' : 'price.search')}</button></div>
      ${est ? `<div class="pc-est2 lv-${est.level}"><div class="eh"><span class="rel-t">${t('price.estimate')}</span><span class="ec">${t('price.conf.' + est.level)}</span></div>
        <div class="ev">≈ <b>${esc(ev.n)}</b>${image(ev.id) ? `<img src="${esc(image(ev.id))}" alt="" class="pc-ico" title="${esc(ev.text)}">` : ''}<span class="evn">${ev.id === 'divine' ? 'div' : cfg().coreCurrency === 'exalted' ? 'ex' : 'c'}</span></div>
        <div class="ei">${t('price.interval')}: ${format(est.low)} – ${format(est.high)}</div>${est.gone ? droppedHTML(est.dropped) : ''}</div>` : ''}
      ${p.mode === 'search' && searched && !busy && canEstimate(p) ? nearHTML() : ''}
      <div class="pc-drow">
        ${p.mode === 'search' ? ddMenu('currency', p.filters.currency, CURRENCY_OPTIONS, (v) => t('price.currency.' + (v || 'any')), t('price.currencyLabel')) : ''}
        ${ddMenu('listing', listing, LISTINGS, (v) => t('price.listing.' + v), t('price.listing'))}
        ${p.mode === 'search' ? ddMenu('listed', p.filters.listed, LISTED_OPTIONS, (v) => t('price.listed.' + (v || 'any')), t('price.listedLabel')) : ''}
      </div>
      ${error ? `<p class="pc-note bad">${esc(error)}</p>` : ''}`;
  }

  function bulkRowsHTML() {
    if (!bulk.length) return searched && !busy && !error ? `<p class="pc-note">${t('price.noResults')}</p>` : '';
    const chips = [];
    for (const r of bulk) { const c = chips.find((x) => x.id === r.have); if (c) c.count++; else chips.push({ id: r.have, text: r.haveText, image: r.image, count: 1 }); }
    const have = chips.some((c) => c.id === bulkSel) ? bulkSel : chips[0]?.id ?? '';
    const rows = bulk.filter((r) => r.have === have).slice(0, 12);
    return `<div class="cx-chips"><span class="cx-lbl">${t('price.cx.payWith')}</span>${chips.map((c) => `<button type="button" class="cx-chip${c.id === have ? ' on' : ''}" data-act="bulkSel" data-v="${esc(c.id)}">${c.image ? `<img src="${esc(c.image)}" alt="" class="pc-ico s">` : ''}${esc(c.text)} <b>${c.count}</b></button>`).join('')}</div>
      <div class="pc-tbl bulk"><div class="th"><span>${t('price.cx.price')}</span><span title="${esc(t('price.cx.lotHint'))}">${t('price.cx.lot')}</span><span>${t('price.stock')}</span><span>${t('price.th.listed')}</span></div>
        ${rows.map((r) => `<div class="tr"><span class="c-price"><span class="dot ${r.status}" title="${esc(t('price.status.' + r.status))}"></span><b>${num(r.rate)}</b>${r.image ? `<img src="${esc(r.image)}" alt="" class="pc-ico s">` : ''}<small>${esc(r.haveText)}</small>${r.have !== 'divine' && r.div !== null ? `<small class="norm">(≈ ${format(r.div)})</small>` : ''}</span>
          <span class="c-m" title="${esc(t('price.cx.lotHint'))}">${num(r.lotPay)} / ${num(r.lot)}</span><span class="c-m">${num(r.stock)}</span><span class="c-m" title="${esc(r.agoFull)}">${esc(r.ago)}</span></div>`).join('')}</div>`;
  }

  function droppedHTML(d) {
    const parts = [d.seller && t('price.near.dupes', { n: d.seller }), d.stale && t('price.near.stale', { n: d.stale }), d.outlier && t('price.near.trolls', { n: d.outlier })].filter(Boolean);
    return parts.length ? `<div class="ei dim" title="${esc(t('price.near.droppedHint'))}">${t('price.near.dropped')}: ${parts.join(', ')}</div>` : '';
  }
  function nearHTML() {
    if (!near) return `<button type="button" class="pc-near" data-act="near" title="${esc(t('price.near.hint'))}">${t('price.near.run')}</button>`;
    if (near.busy) return `<p class="pc-note small">${near.wait ? t('price.x.wait', { n: near.wait }) : t('price.near.busy', { i: near.step, n: near.of })}</p>`;
    if (near.error) return `<p class="pc-note bad">${esc(near.error)} <button type="button" class="lnk" data-act="near">${t('price.near.again')}</button></p>`;
    const r = near.result;
    if (!r) return `<p class="pc-note small">${t('price.near.none', { n: near.found })}</p>`;
    const v = parts(r.mid);
    return `<div class="pc-est2 near lv-${r.level}"><div class="eh"><span class="rel-t">${t('price.near.title')}</span><span class="ec">${t('price.conf.' + r.level)}</span></div>
      <div class="ev">≈ <b>${esc(v.n)}</b>${image(v.id) ? `<img src="${esc(image(v.id))}" alt="" class="pc-ico" title="${esc(v.text)}">` : ''}<span class="evn">${v.id === 'divine' ? 'div' : cfg().coreCurrency === 'exalted' ? 'ex' : 'c'}</span></div>
      <div class="ei">${t('price.interval')}: ${format(r.low)} – ${format(r.high)}</div>
      <div class="ei">${t(near.total > r.n ? 'price.near.basis' : 'price.near.basisAll', { n: r.n, total: num(near.total), k: near.k, of: near.of })}${near.url ? ` <button type="button" class="lnk" data-url="${esc(near.url)}">${t('price.openSite')} ↗</button>` : ''}</div>
      ${droppedHTML(near.dropped)}</div>`;
  }
  function listingsHTML(p) {
    const rows = listings.slice(0, 10);
    if (!rows.length) return searched && !busy && !error ? `<p class="pc-note">${t('price.noResults')}</p>` : '';
    const seller = cfg().showSeller;
    const gemCols = !!p.gem, dps = rows.some((r) => r.dps);
    const cols = ['22px', 'minmax(0,1fr)', ...(gemCols ? ['34px', '34px'] : []), ...(dps ? ['46px'] : []), ...(p.isWaystone ? [] : ['36px']), ...(seller ? ['88px'] : []), '74px', rows.some((r) => r.travel) ? '46px' : '22px'].join(' ');
    const ex = extraction();
    return `<div class="pc-tbl" style="--cols:${cols}"><div class="th"><span></span><span>${t('price.th.price')}</span>${gemCols ? `<span>${t('price.lvl')}</span><span>Q</span>` : ''}${dps ? '<span>DPS</span>' : ''}${p.isWaystone ? '' : '<span>iLvl</span>'}${seller ? `<span>${t('price.th.seller')}</span>` : ''}<span>${t('price.th.listed')}</span><span></span></div>
      ${rows.map((r, i) => `<div class="tr${tipId === r.id ? ' tipped' : ''}">
        <span class="pc-eye" data-tip="${i}" title="${esc(t('price.preview'))}" ${r.tip ? '' : 'aria-disabled="true"'}>${SVG_EYE}</span>
        <span class="c-price"><span class="dot ${r.status}" title="${esc(t('price.status.' + r.status))}"></span>${num(r.amount)}${r.image ? `<img src="${esc(r.image)}" alt="" class="pc-ico s">` : ''}<small>${esc(r.currencyText)}</small>
          ${r.instant ? `<span title="${esc(t('price.instant'))}">⚡</span>` : ''}${r.count > 1 ? `<small class="x2">×${r.count}</small>` : ''}${r.mine ? `<small class="x2">${t('price.you')}</small>` : ''}
          ${r.demand ? `<small class="x2" title="${esc(t('price.demandHint'))}">${t('price.demand')}</small>` : ''}${r.gone ? `<small class="x2 bad">${t('price.gone')}</small>` : ''}</span>
        ${gemCols ? `<span class="c-m">${r.level ?? ''}</span><span class="c-m">${r.quality ?? ''}</span>` : ''}${dps ? `<span class="c-m">${r.dps ? num(r.dps) : ''}</span>` : ''}
        ${p.isWaystone ? '' : `<span class="c-m${r.corrupted ? ' bad' : ''}">${r.ilvl ?? ''}${r.corrupted ? '*' : ''}</span>`}
        ${seller ? `<span class="c-m who" title="${esc(r.ign ? r.ign + ' (' + r.account + ')' : r.account)}">${esc(r.ign || r.account)}</span>` : ''}
        <span class="c-m" title="${esc(r.agoFull)}">${esc(r.ago)}</span>
        <span class="c-acts">${r.travel ? `<button type="button" class="pc-eyeb" data-act="travel" data-v="${i}" ${r.gone || traveled.has(r.id) ? 'disabled' : ''} title="${esc(t('price.travel'))}" aria-label="${esc(t('price.travel'))}">${SVG_HOME}</button>` : ''}
        ${r.whisper ? `<button type="button" class="pc-eyeb" data-act="whisper" data-v="${i}" ${r.gone ? 'disabled' : ''} title="${esc(t('price.whisper'))}" aria-label="${esc(t('price.whisper'))}">${SVG_CHAT}</button>`
          : `<button type="button" class="pc-eyeb" data-url="${esc(tradeUrl())}" ${r.gone || !tradeUrl() ? 'disabled' : ''} title="${esc(t('price.noWhisper'))}" aria-label="${esc(t('price.noWhisper'))}">${SVG_OUT}</button>`}</span>
      </div>`).join('')}</div>
      ${travelNote ? `<p class="pc-note">${esc(travelNote)}</p>` : ''}
      ${likelyFixed() && p.filters.currency !== 'exalted_divine' ? `<p class="pc-note fixed">${t('price.fixedNote')} <button type="button" class="lnk" data-pick="currency" data-v="exalted_divine">${t('price.fixedBtn')}</button></p>` : ''}
      ${ex ? `<div class="pc-extract" title="${esc(ex.names)}"><b>Σ</b><span>${t('price.extract.runes')} ${format(ex.total)}</span><span>− ${t('price.extract.orb')} ${format(ex.orb)}</span><span>= <b>${format(ex.profit)}</b></span><small>${esc(ex.names)}</small></div>` : ''}
      ${total > rows.length && tradeUrl() ? `<button type="button" class="pc-more" data-url="${esc(tradeUrl())}">${t('price.moreOnSite', { n: num(total) })} ↗</button>` : ''}
      ${lastQuery ? watchHTML() : ''}`;
  }

  function paint() {
    if (cmp) return paintCompare();
    const p = plan;
    const rc = 'r-' + String(p?.rarity || 'normal').toLowerCase();
    const hi = p ? headIcon(p) : '';
    const ht = p ? headTitle(p) : '';
    // height cap from the screen, not the window: the window follows the card, so a window-based cap would shrink both
    root.innerHTML = `<div class="pc ov-card" data-hit style="max-height:${Math.round(Math.max(240, screen.availHeight - 24) / zoom)}px">
      <div class="pc-top"><span class="ov-grip" data-drag title="${esc(t('nat.ov.drag'))}"></span>
        <button type="button" class="pc-lg" data-act="leagueMenu" title="${esc(t(autoLeague ? 'price.leagueAutoHint' : 'price.leagueSwitch'))}">${esc(league || t('price.title'))}${autoLeague ? ` <small class="auto">${t('price.leagueAuto')}</small>` : ''}${locked ? ' 🔒' : ''} <span class="chev">▾</span></button>
        ${leagueMenu ? `<div class="pc-lgmenu">${leagues.map((l) => `<button type="button" class="${l.id === league ? 'on' : ''}" data-act="league" data-v="${esc(l.id)}">${esc(l.text)}</button>`).join('') || `<span class="muted">${t('price.loading')}</span>`}</div>` : ''}
        <button type="button" class="pc-pin${pinned ? ' on' : ''}" data-act="pin" title="${esc(t(pinned ? 'price.unpin' : 'price.pin'))}" aria-label="pin">${SVG_PIN}</button>
        <button type="button" class="ov-x" data-act="close" title="${esc(t('price.close'))}" aria-label="${esc(t('price.close'))}">×</button></div>
      <div class="pc-body">
        ${preparing ? `<p class="pc-note">${t('price.loading')}</p>` : ''}${problem ? `<p class="pc-note bad">${esc(problem)}</p>` : ''}
        ${p ? `<div class="pc-head"><div class="pc-name ${rc}">${hi ? `<img src="${esc(hi)}" alt="" class="pc-hico">` : ''}${esc(ht)}</div>
            ${p.subtitle && ht === p.title ? `<div class="pc-base">${esc(p.subtitle)}</div>` : p.subtitleLevel ? `<div class="pc-base">${esc(t('price.gemLevelN', { n: p.subtitleLevel }))}</div>` : ''}</div>
          ${p.mode === 'bulk' && p.bulk ? bulkHead(p) : ''}${p.mode === 'search' ? filtersHTML(p) : ''}
          ${p.mode !== 'unsupported' ? actionsHTML(p) : ''}
          ${p.mode === 'bulk' ? bulkRowsHTML() : ''}${p.mode === 'search' && (listings.length || searched) ? listingsHTML(p) : ''}` : ''}
      </div></div>`;
  }

  // ---------------------------------------------------------------- events
  function chooseLeague(id) {
    leagueMenu = false;
    if (!id || id === league) return paint();
    resetResults();
    league = id; autoLeague = false;
    values.clear(); rates = {}; oilValues = {}; catPrices = new Map(); augPrices = new Map();
    currencyReady = loadCurrency();
    patchCfg({ league: id });
    if (catOpen || catSel) loadCatalystPrices().then((m) => { catPrices = m; paint(); });
    if (item) loadExtraction(item);
    if (plan?.stats.some((s) => s.tag === 'enchant')) loadOils();
    if (plan) search(); else paint();
  }
  root.addEventListener('click', (e) => {
    const url = e.target.closest('[data-url]')?.dataset.url;
    if (url) { native.call('open_url', { url }).catch(() => {}); return; }
    const d = e.target.closest('[data-dd]');
    if (d) { dd = dd === d.dataset.dd ? '' : d.dataset.dd; return paint(); }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      const v = pick.dataset.v;
      if (pick.dataset.pick === 'listing') listing = v; else plan.filters = { ...plan.filters, [pick.dataset.pick]: v };
      dd = '';
      return touch();
    }
    if (cmp) {
      const r = compareClick(cmp, e.target);
      if (r === 'rerun') return runCompare(cmp, undefined, { native, onChange: paint });
      if (r) return paint();
    }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const p = plan;
    const cycle = (key, order) => { p.filters = { ...p.filters, [key]: order[(order.indexOf(p.filters[key]) + 1) % order.length] }; };
    switch (b.dataset.act) {
      case 'close': native.call('price_hide').catch(() => {}); return;
      case 'pin': pinned = !pinned; native.call('price_pin', { on: pinned }).catch(() => {}); return paint();
      case 'leagueMenu': leagueMenu = !leagueMenu; if (leagueMenu) call('price_leagues').then((r) => { leagues = r.list ?? []; paint(); }).catch(() => {}); return paint();
      case 'league': return chooseLeague(b.dataset.v);
      case 'search': search(); return;
      case 'near': near = null; runNear(); return;
      case 'whisper': { const r = listings[Number(b.dataset.v)]; if (r?.whisper) native.call('chat_send', { text: r.whisper }).catch(() => {}); return; }
      case 'watchOpen': watchOpen = true; watchNote = ''; return paint();
      case 'watch': {
        const amount = Number(watchMax);
        const maxPrice = amount > 0 ? { amount, currency: watchCur } : null;
        native.call('overlay_reply', { kind: 'price', payload: { type: 'watch', league, query: lastQuery, name: String(item?.name || item?.baseType || '').slice(0, 60), maxPrice } }).catch(() => {});
        watchOpen = false; watchNote = t('live.watching');
        return paint();
      }
      case 'travel': {
        // one click = one request (the site's own button); the result shows in the note line
        const r = listings[Number(b.dataset.v)];
        if (!r?.travel || traveled.has(r.id)) return;
        native.call('trade_travel', { token: r.travel }).then((x) => {
          if (x?.success) traveled.add(r.id);
          travelNote = x?.success ? t('price.travel.ok') : t('price.travel.fail');
          paint();
        }).catch((e) => { travelNote = travelErr(e); paint(); });
        return;
      }
      case 'byBase': p.filters = { ...p.filters, byBase: !p.filters.byBase }; break;
      case 'corrupted': cycle('corrupted', ['any', 'yes', 'no']); break;
      case 'flag-foil': cycle('foil', ['any', 'yes']); break;
      case 'flag-mirrored': cycle('mirrored', ['any', 'yes', 'no']); break;
      case 'flag-sanctified': cycle('sanctified', ['any', 'yes', 'no']); break;
      case 'rarity': {
        const f = p.filters.rarity, r = item?.rarity;
        const exact = r === 'Normal' ? 'normal' : r === 'Magic' ? 'magic' : 'rare';
        p.filters = { ...p.filters, rarity: !f.enabled ? { enabled: true, value: exact } : f.value === exact ? { enabled: true, value: 'nonunique' } : { enabled: false, value: exact } };
        break;
      }
      case 'toggleNum': { const k = b.dataset.k; p.filters = { ...p.filters, [k]: { ...p.filters[k], enabled: !p.filters[k].enabled } }; break; }
      case 'preset':
        if (busy) return;
        plan = withDefaults(buildPlan(withCatalyst(item), data, rangePct(), p.preset === 'base' ? 'pseudo' : 'base'));
        augPicked = '';
        search(); return;
      case 'stat': { const s = p.stats[Number(b.dataset.i)]; s.enabled = !s.enabled; break; }
      case 'origin': { const s = p.stats[Number(b.dataset.i)]; s.anyOrigin = b.dataset.v === '1'; break; }
      case 'collapse': collapsed = !collapsed; return paint();
      case 'hidden': showHidden = !showHidden; return paint();
      case 'simReset': plan = applyQuality(p, item, null, rangePct()); break;
      case 'exact': {
        const ex = b.dataset.v === '1';
        if (ex === cfg().exact) return;
        patchCfg({ exact: ex });
        let next = applyRange(p, rangePct());
        if (item && p.simQuality !== null) next = applyQuality(next, item, p.simQuality, rangePct());
        plan = next;
        search(); return;
      }
      case 'unique':
        plan = { ...p, unique: { name: b.dataset.v, type: p.baseType ?? '' }, title: b.dataset.v, subtitle: p.baseType ?? '', candidates: [], reason: undefined, canToggleBase: false, fixedLabel: p.baseType ?? '', filters: { ...p.filters, byBase: false, mirrored: 'any', sanctified: 'any' } };
        search(); return;
      case 'aug':
        augOpen = !augOpen;
        if (augOpen && !augAll.length) data.augments().then((a) => { augAll = a; paint(); });
        return paint();
      case 'augKind': augKind = b.dataset.v; return paint();
      case 'augPick': {
        const r = augRows().find((x) => x.name === b.dataset.v);
        if (!r) return;
        const same = augPicked === r.name;
        augPicked = same ? '' : r.name;
        p.stats = p.stats.filter((s) => s.key !== 'aug');
        if (!same) p.stats.unshift({ key: 'aug', kind: 'stat', tradeId: r.id, tag: 'rune', text: `${r.text} (${r.name})`, value: r.value, enabled: true, min: r.value, max: null, editor: r.name });
        break;
      }
      case 'cat':
        catOpen = !catOpen;
        if (catOpen) { const lg = league; loadCatalystPrices().then((m) => { if (lg === league) { catPrices = m; paint(); } }); }
        return paint();
      case 'catPick': return pickCatalyst(b.dataset.v);
      case 'catAmount': return pickCatalyst(null, Number(b.dataset.v));
      case 'bulkSel': bulkSel = b.dataset.v; return paint();
      default: return;
    }
    touch();
  });

  // numeric fields (GdE NumFieldComponent): wheel / drag change the value, a click opens it for typing
  function setNum(key, v) {
    if (!plan) return;
    if (key === 'simq') { plan = applyQuality(plan, item, v === null ? null : Math.min(30, Math.max(0, v)), rangePct()); return touch(); }
    const [kind, a, b] = key.split('.');
    if (kind === 'f') plan.filters = { ...plan.filters, [a]: { ...plan.filters[a], [b]: v, enabled: true } };
    else plan.stats[Number(a)][b] = v;
    touch();
  }
  const numVal = (el) => (el.value.trim() === '' ? null : Number(el.value.replace(',', '.')));
  const floorOf = (el) => (el.dataset.num.startsWith('s.') ? -9999 : 0);
  root.addEventListener('wheel', (e) => {
    const el = e.target.closest?.('input[data-num][readonly]');
    if (!el) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    setNum(el.dataset.num, Math.max(floorOf(el), (numVal(el) ?? 0) + (e.deltaY < 0 ? step : -step)));
  }, { passive: false });
  root.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('input[readonly]');
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const key = el.dataset.num;
    const startY = e.clientY, base = key ? numVal(el) ?? 0 : 0, unit = e.shiftKey ? 10 : 1;
    let moved = false, last = 0;
    const move = (m) => {
      if (!key) return;
      const dy = startY - m.clientY;
      if (!moved && Math.abs(dy) < 4) return;
      moved = true;
      const steps = Math.trunc(dy / 6);
      if (steps !== last) { last = steps; setNum(key, Math.max(floorOf(el), base + steps * unit)); }
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (moved) return;
      // a plain click: the field opens for typing (the window takes the keyboard until Enter)
      const target = key ? root.querySelector(`[data-num="${key}"]`) : el;
      if (!target) return;
      target.readOnly = false;
      native.call('price_focus', { on: true }).then(() => { target.focus(); target.select?.(); }).catch(() => {});
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  const done = (el) => { el.readOnly = true; el.blur(); native.call('price_focus', { on: false }).catch(() => {}); };
  root.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Escape') { if (el.tagName === 'INPUT') done(el); else native.call('price_hide').catch(() => {}); return; }
    if (e.key === 'Enter' && el.tagName === 'INPUT') {
      if (el.dataset.num) setNum(el.dataset.num, numVal(el));
      done(el);
      if (el.dataset.num && dirty) search();
    }
  });
  root.addEventListener('input', (e) => {
    // the Vigiar form keeps its values without a repaint (the input keeps the focus)
    if (e.target.dataset.watch === 'max') { watchMax = e.target.value; return; }
    if (e.target.dataset.watch === 'cur') { watchCur = e.target.value; return; }
    if (e.target.dataset.text !== 'aug') return;
    augQuery = e.target.value;
    const l = root.querySelector('.pc-augl');
    if (!l) return;
    paint();
    const q = root.querySelector('.pc-augq');
    q.readOnly = false; q.focus(); q.setSelectionRange(augQuery.length, augQuery.length);
  });
  root.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el.tagName !== 'INPUT' || el.readOnly) return;
    if (el.dataset.num) setNum(el.dataset.num, numVal(el));
    done(el);
  });
  // listing preview beside the window (price-tip overlay)
  root.addEventListener('mouseover', (e) => {
    const eye = e.target.closest('[data-tip]');
    const r = eye ? listings[Number(eye.dataset.tip)] : null;
    if (!r?.tip) { if (tipId && !e.target.closest('.pc-tbl')) { tipId = ''; native.call('price_tip', { tip: null }).catch(() => {}); } return; }
    if (tipId === r.id) return;
    tipId = r.id;
    const row = eye.closest('.tr').getBoundingClientRect();
    native.call('price_tip', { tip: r.tip, rowTop: row.top, width: 380 * zoom, height: (60 + r.tip.sections.reduce((n, s) => n + 22 * s.length + 10, 0)) * zoom }).catch(() => {});
  });
  root.addEventListener('mouseleave', () => { if (tipId) { tipId = ''; native.call('price_tip', { tip: null }).catch(() => {}); } });

  paint();
  // warm up (site data, league, currency) so the first check does not wait for the network
  prepare();
  return {
    update(p) {
      if (p?.type === 'show') { if (p.mode === 'compare') startCompare(p.text, p.locked); else start(p.text, p.locked); }
      else if (p?.type === 'hidden') { tipId = ''; dd = ''; leagueMenu = false; }
    },
  };
}
