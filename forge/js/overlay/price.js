// Price check window (overlay.html#price), ported from Guia do Exilado (MIT: src/app/price/price-check.component.*,
// core/price/price.service.ts; GdE follows Exiled Exchange 2). The app copies the item on the player's key press and
// sends its text here (native/price.rs); this page builds the filters, runs ONE search on the trade site (or the
// currency exchange) and shows the listings. Searching again needs a click. Network: native/trade.rs only.
// The window never takes the game's focus, except while the player types in a number field (price_focus).
import { parseItem } from '../gde/item-parser.js';
import { isPtItemText } from '../gde/item-lang.js';
import { noticeItem, toEnglishAsync } from '../gde/client-lang.js';
import * as P from '../gde/price-core.js';
import { load } from '../gde/store.js';
import { locale, uiLang } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NINJA_BASE = 'https://poe.ninja/poe2/economy';
export const PRICE_DEFAULTS = { enabled: true, league: '', statRange: 10, listing: 'securable', coreCurrency: 'exalted', showSeller: false };
const cfg = () => ({ ...PRICE_DEFAULTS, ...load('price.cfg', {}) });

export function mount(root, { t, native }) {
  document.body.classList.add('price-mode');
  let data = null;
  let league = '';
  let leagueFrom = null;
  const values = new Map();
  let rates = {};
  let token = 0;
  // view state
  let item = null, plan = null, locked = false, listing = 'securable', dirty = false, preparing = false, problem = '';
  let showHidden = false, collapsed = false, dd = '', augOpen = false, augAll = null, augKind = 'rune', augQuery = '', augPicked = '';
  // results
  let busy = false, error = '', listings = [], total = 0, bulk = [], reference = null, queryId = '', searched = false, tipId = '';

  // ---------------------------------------------------------------- service (GdE PriceService)
  const tradeErr = (e) => {
    let j = null;
    try { j = JSON.parse(String(e?.message ?? e)); } catch { /* plain text */ }
    const m = j?.tradeError ?? String(e?.message ?? e);
    const n = /^(\w+):(\d+)$/.exec(m);
    if (n) return t({ wait: 'price.x.wait', limit: 'price.x.limit', status: 'price.x.status' }[n[1]] ?? 'price.x.status', { n: n[2] });
    return { offline: t('price.x.offline'), forbidden: t('price.x.forbidden'), 'host not allowed': m }[m] ?? m;
  };
  const call = (cmd, args) => native.call(cmd, args);

  async function prepare() {
    try {
      if (!data) data = P.indexTradeData(await call('price_data'));
      let wanted = cfg().league;
      // GdE 0.6.6: a saved league that ended (no longer on the trade site) falls back to the automatic one
      if (wanted) {
        const leagues = await call('price_leagues').catch(() => null);
        if (leagues?.list?.length && !leagues.list.some((l) => l.id === wanted)) wanted = '';
      }
      if (wanted && wanted !== league) { league = wanted; values.clear(); }
      if (!wanted && leagueFrom === 'setting') { league = ''; values.clear(); }
      leagueFrom = wanted ? 'setting' : 'auto';
      if (!league) league = (await call('price_leagues')).suggested;
    } catch (e) { return tradeErr(e); }
    if (!values.size) {
      call('price_ninja', { league, kind: 'Currency' }).then((r) => {
        if (!r) return;
        rates = r.rates ?? {};
        for (const [id, l] of Object.entries(r.lines)) values.set(id, l.value);
        values.set(r.primary || 'divine', 1);
      }).catch(() => {});
    }
    return '';
  }
  const toDiv = (id, amount) => (values.has(id) ? values.get(id) * amount : null);
  const numFmt = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100).toLocaleString(locale());
  /** "1,5 div" or "420 ex": the most readable unit, in the chosen core currency. */
  function format(div) {
    if (div == null) return '—';
    const core = cfg().coreCurrency;
    const perDiv = rates[core];
    if (div >= 0.8 || !perDiv) return `${numFmt(div)} div`;
    return `${numFmt(div * perDiv)} ${core === 'exalted' ? 'ex' : 'c'}`;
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

  async function run() {
    const my = ++token;
    busy = true; error = ''; listings = []; bulk = []; total = 0; reference = null; queryId = '';
    paint();
    try {
      if (plan.mode === 'bulk' && plan.bulk) await runBulk(my);
      else if (plan.mode === 'search') await runSearch(my);
      searched = true;
    } finally { if (my === token) { busy = false; paint(); } }
  }
  async function runSearch(my) {
    let s;
    try { s = await call('price_search', { league, query: P.buildSearchQuery(plan, listing) }); } catch (e) { if (my === token) error = tradeErr(e); return; }
    if (my !== token) return;
    total = s.total; queryId = s.id;
    // the first two pages (10 + 10) go out together; the list shows as soon as the first one arrives (EE2)
    const pages = [s.result.slice(0, 10), s.result.slice(10, 20)].filter((p) => p.length);
    const done = [];
    await Promise.all(pages.map(async (ids, i) => {
      let f;
      try { f = await call('price_fetch', { ids, queryId: s.id }); } catch (e) { if (i === 0 && my === token) error = tradeErr(e); return; }
      if (my !== token) return;
      done[i] = f.map(toRow);
      listings = P.groupRows([].concat(...done.filter(Boolean)));
      paint();
    }));
  }
  function toRow(r) {
    const price = r.listing.price;
    const cur = price ? data.currency(price.currency) : undefined;
    const prop = (name) => r.item.properties?.find((p) => p.name === name)?.values?.[0]?.[0];
    const n = (v) => (v ? Number(/-?\d+/.exec(v)?.[0]) || null : null);
    return {
      id: r.id, amount: price?.amount ?? 0, currency: price?.currency ?? '', currencyText: cur?.text ?? price?.currency ?? '—', image: cur?.image ?? '',
      div: price ? toDiv(price.currency, price.amount) : null, ago: ago(r.listing.indexed), agoFull: new Date(r.listing.indexed).toLocaleString(locale()),
      status: statusOf(r.listing.account), instant: r.listing.fee != null, account: r.listing.account?.name ?? '', ign: r.listing.account?.lastCharacterName ?? '',
      ilvl: r.item.ilvl ?? null, level: n(prop('Level')), quality: n(prop('Quality')), corrupted: !!r.item.corrupted,
      dps: typeof r.item.extended?.dps === 'number' ? r.item.extended.dps : null, tip: P.toTip(r.item),
    };
  }
  async function runBulk(my) {
    const it = plan.bulk;
    const core = cfg().coreCurrency;
    const have = [core, 'divine', 'chaos'].filter((h, i, a) => a.indexOf(h) === i && h !== it.id);
    loadNinja(my);
    let r;
    try { r = await call('price_exchange', { league, query: P.buildExchangeQuery(it.id, have, listing) }); } catch (e) { if (my === token) error = tradeErr(e); return; }
    if (my !== token) return;
    total = r.total; queryId = r.id;
    const rows = [];
    for (const raw of r.result) {
      const offer = raw.listing?.offers?.[0];
      if (!offer || !offer.item.amount) continue;
      const cur = data.currency(offer.exchange.currency);
      const rate = offer.exchange.amount / offer.item.amount;
      rows.push({ have: offer.exchange.currency, haveText: cur?.text ?? offer.exchange.currency, image: cur?.image ?? '', rate, stock: offer.item.stock,
        ago: ago(raw.listing.indexed), status: statusOf(raw.listing.account), div: toDiv(offer.exchange.currency, rate) });
    }
    rows.sort((a, b) => (a.div ?? Infinity) - (b.div ?? Infinity));
    bulk = rows.slice(0, 12);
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
    const related = near.map(([, l]) => ({ name: l.name, div: l.value, image: l.image ? (l.image.startsWith('http') ? l.image : 'https://web.poecdn.com' + l.image) : '' }));
    reference = { name: line.name, div: line.value, change: line.change, url, spark: line.spark ?? [], related };
    paint();
  }

  // ---------------------------------------------------------------- flow
  async function start(text, lock) {
    locked = lock; problem = ''; showHidden = false; collapsed = false; dirty = false; plan = null; tipId = ''; augOpen = false; augPicked = ''; augQuery = ''; dd = '';
    token++; busy = false; error = ''; listings = []; bulk = []; total = 0; reference = null; queryId = ''; searched = false;
    native.call('price_tip', { tip: null }).catch(() => {});
    // an item copied on a Portuguese client is read as English (GdE 0.6.6 item-lang)
    if (isPtItemText(text)) {
      const my = token;
      preparing = true; paint();
      const r = await toEnglishAsync(text, native);
      if (my !== token) return;
      preparing = false;
      if (r.error) { problem = t('price.x.ptFailed'); return paint(); }
      text = r.text;
    } else noticeItem(text);
    item = parseItem(text);
    if (!item) { problem = t('price.notItem'); return paint(); }
    listing = cfg().listing;
    preparing = true; paint();
    const err = await prepare();
    preparing = false;
    if (err) { problem = err; return paint(); }
    plan = P.buildPlan(item, data, cfg().statRange);
    if (plan.mode === 'unsupported') { problem = t('price.unsupported') + (item.itemClass ? ` (${item.itemClass})` : ''); return paint(); }
    await search();
  }
  async function search() {
    if (!plan || busy) return;
    dirty = false; tipId = '';
    native.call('price_tip', { tip: null }).catch(() => {});
    await run();
  }
  const touch = () => { dirty = true; paint(); };

  // ---------------------------------------------------------------- view
  const NUM = (v, key, extra = '') => `<input type="number" class="pc-num" readonly data-num="${key}" value="${v ?? ''}" placeholder="${esc(extra)}" title="${esc(t('price.x.numHint'))}">`;
  function numChips(p) {
    if (p.mode !== 'search') return [];
    const f = p.filters, out = [];
    if (f.ilvl.min !== null && !p.unique && !p.gem && !p.isWaystone) out.push(['ilvl', 'price.ilvl', true]);
    if (p.isWaystone && f.tier.min) out.push(['tier', 'price.tier', true]);
    if (p.gem) out.push(['gemLevel', 'price.gemLevel', true]);
    if (f.quality.min) out.push(['quality', 'price.quality', true]);
    if (f.sockets.min) out.push(['sockets', 'price.sockets', true]);
    if (f.reqLevel.max && !p.gem && !p.unique && !p.isWaystone) out.push(['reqLevel', 'price.reqLevel', false, true]);
    return out;
  }
  const showFlags = (p) => p.mode === 'search' && !p.unique && !p.gem && !p.isWaystone;
  const spark = (d) => {
    if (!d || d.length < 2) return '';
    const min = Math.min(...d), span = Math.max(...d) - min || 1;
    return d.map((v, i) => `${((i / (d.length - 1)) * 60).toFixed(1)},${(16 - ((v - min) / span) * 14).toFixed(1)}`).join(' ');
  };
  const ddMenu = (which, cur, opts, label) => `<div class="pc-dd"><button type="button" class="pc-ddb" data-dd="${which}">${esc(label(cur))} ▾</button>
    ${dd === which ? `<div class="pc-ddl">${opts.map((o) => `<button type="button" class="pc-ddi${o === cur ? ' on' : ''}" data-pick="${which}" data-v="${esc(o)}">${esc(label(o))}</button>`).join('')}</div>` : ''}</div>`;
  function augRows(p) {
    if (!p?.augCategory || !augAll) return [];
    const n = Math.max(1, p.sockets.empty), q = augQuery.trim().toLowerCase(), rows = [];
    for (const a of augAll) {
      if (a.kind !== augKind) continue;
      const e = a.effects.find((x) => x.cats.includes(p.augCategory));
      if (!e) continue;
      let i = 0;
      const text = e.text.replace(/#/g, () => String((e.values[i++] ?? 0) * n));
      if (q && !a.name.toLowerCase().includes(q) && !text.toLowerCase().includes(q)) continue;
      rows.push({ name: a.name, icon: a.icon, text, id: e.id, value: (e.values[0] ?? 0) * n });
    }
    return rows.slice(0, 60);
  }

  function filtersHTML(p) {
    const f = p.filters;
    const visible = showHidden ? p.stats : p.stats.filter((s) => !s.hidden);
    const hiddenCount = p.stats.filter((s) => s.hidden).length;
    const enabled = p.stats.filter((s) => s.enabled).length;
    const exact = item.rarity === 'Normal' ? 'normal' : item.rarity === 'Magic' ? 'magic' : 'rare';
    return `${p.reason ? `<p class="pc-note">${t('price.x.unidentified')}</p>` : ''}
      <div class="pc-catbar">
        ${p.canToggleBase ? `<button type="button" class="pc-cat on" data-act="byBase" title="${esc(t('price.catHint'))}">${esc(f.byBase ? p.baseType : t('price.category') + ': ' + p.categoryLabel)}</button>`
          : `<span class="pc-cat">${esc(p.isWaystone || p.gem ? t('price.category') + ': ' + p.fixedLabel : p.fixedLabel)}</span>`}
        <button type="button" class="pc-corr ${f.corrupted}" data-act="corrupted">${t(f.corrupted === 'yes' ? 'price.corrupted' : f.corrupted === 'no' ? 'price.notCorrupted' : 'price.corruptedAny')}</button>
      </div>
      <div class="pc-form">
        ${showFlags(p) ? `<div class="pc-f${f.rarity.enabled ? '' : ' off'}"><span class="pc-fl">${t('price.rarity')}</span><button type="button" class="pc-sel" data-act="rarity" data-exact="${exact}" title="${esc(t('price.rarityHint'))}">${t(f.rarity.enabled ? 'price.rarity.' + f.rarity.value : 'price.rarityAnyShort')} ⌄</button></div>` : ''}
        ${numChips(p).map(([key, label, max, maxOnly]) => `<div class="pc-f${f[key].enabled ? '' : ' off'}"><span class="pc-fl click" data-act="toggleNum" data-k="${key}">${t(label)}${maxOnly ? ' ≤' : ''}</span>
          <span class="pc-fv">${maxOnly ? '' : NUM(f[key].min, `f.${key}.min`, t('price.min'))}${max || maxOnly ? NUM(f[key].max, `f.${key}.max`, t('price.max')) : ''}</span></div>`).join('')}
      </div>
      <div class="pc-checks">
        ${showFlags(p) ? `<button type="button" class="pc-ck${f.noMirrored ? ' on' : ''}" data-act="flag" data-k="noMirrored">${t('price.noMirrored')}</button><button type="button" class="pc-ck${f.noSanctified ? ' on' : ''}" data-act="flag" data-k="noSanctified">${t('price.noSanctified')}</button>` : ''}
        <span class="grow"></span>${p.stats.length ? `<span class="pc-cnt">${t('price.countOf', { n: enabled, m: p.stats.length })}</span>` : ''}
      </div>
      ${p.candidates.length ? `<div class="pc-row"><span class="pc-k">${t('price.candidates')}</span>${p.candidates.map((c) => `<button type="button" class="pc-tg" data-act="unique" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
      ${p.stats.some((s) => s.kind === 'prop' && ['ar', 'ev', 'es', 'pdps'].includes(s.propKey ?? '')) ? `<div class="pc-row"><span class="pc-k">${t('price.simQuality')}</span>${NUM(p.simQuality ?? p.itemQuality, 'simq')}<span>%</span>
        ${p.simQuality !== null ? `<button type="button" class="pc-tg on" data-act="simReset">${t('price.simReset', { q: p.itemQuality })}</button>` : ''}</div>` : ''}
      ${p.augCategory && p.sockets.empty > 0 ? `<div class="pc-aug"><button type="button" class="pc-tg${augOpen || augPicked ? ' on' : ''}" data-act="aug">${t('price.aug', { n: p.sockets.empty })}${augPicked ? ': ' + esc(augPicked) : ''}</button>
        ${augOpen ? `<div class="pc-augp"><div class="pc-row">${['rune', 'soulcore', 'idol'].map((k) => `<button type="button" class="pc-tg${augKind === k ? ' on' : ''}" data-act="augKind" data-v="${k}">${t('price.augKind.' + k)}</button>`).join('')}
          <input type="text" class="pc-augq" readonly data-text="aug" placeholder="${esc(t('price.augSearch'))}" value="${esc(augQuery)}"></div>
          <div class="pc-augl">${augRows(p).map((r) => `<button type="button" class="pc-augi${augPicked === r.name ? ' on' : ''}" data-act="augPick" data-v="${esc(r.name)}">${r.icon ? `<img src="${esc(r.icon)}" alt="">` : ''}<span class="an">${esc(r.name)}</span><span class="at">${esc(r.text)}</span></button>`).join('') || `<p class="pc-note">${t('price.augNone')}</p>`}</div></div>` : ''}</div>` : ''}
      ${visible.length && !collapsed ? `<div class="pc-stats-h"><span>${t('price.modifiers')}</span><span>${t('price.min')}</span><span>${t('price.max')}</span></div>
        <div class="pc-stats">${visible.map((s) => {
          const i = p.stats.indexOf(s);
          return `<div class="pc-stat${s.enabled ? '' : ' off'}${s.hidden ? ' hid' : ''}"><input type="checkbox" data-act="stat" data-i="${i}" ${s.enabled ? 'checked' : ''} aria-label="${esc(s.text)}">
            <div class="pc-st" data-act="stat" data-i="${i}"><div class="pc-stt${s.tag === 'pseudo' ? ' pseudo' : ''}">${esc(s.text)}</div>
              ${s.tag !== 'property' ? `<div class="pc-sts">${esc(t('price.tag.' + s.tag))}${s.tier != null ? ` <span class="pc-tier t-${s.tier > 3 ? 'low' : s.tier}">${t('price.tierShort')} ${s.tier}</span>` : ''}</div>` : ''}</div>
            ${s.value !== null ? `${NUM(s.min, `s.${i}.min`, t('price.min'))}${NUM(s.max, `s.${i}.max`, t('price.max'))}` : '<span></span><span></span>'}</div>`;
        }).join('')}</div>` : ''}
      ${p.stats.length ? `<div class="pc-row"><button type="button" class="pc-tg${collapsed ? ' on' : ''}" data-act="collapse">${t(collapsed ? 'price.expand' : 'price.collapse')}</button>
        ${hiddenCount ? `<button type="button" class="pc-tg${showHidden ? ' on' : ''}" data-act="hidden">${t('price.hidden')} (${hiddenCount})</button>` : ''}</div>` : ''}
      ${p.unmatched.length ? `<p class="pc-note" title="${esc(p.unmatched.join('\n'))}">${t('price.unmatched', { n: p.unmatched.length })}</p>` : ''}
      <div class="pc-opts">
        ${ddMenu('listed', f.listed, P.LISTED_OPTIONS, (v) => t('price.listed.' + (v || 'any')))}
        ${ddMenu('currency', f.currency, P.CURRENCY_OPTIONS, (v) => t('price.currency.' + (v || 'any')))}
        ${ddMenu('listing', listing, P.LISTINGS, (v) => t('price.listing.' + v))}
      </div>`;
  }

  function bulkHTML(p) {
    const ref = reference;
    return `<div class="pc-bulk">${p.bulk.image ? `<img src="${esc(p.bulk.image)}" alt="" class="pc-ico">` : ''}<span class="pc-note">${t('price.bulkHint')}</span></div>
      ${ref ? `<button type="button" class="pc-ref" data-url="${esc(ref.url)}" ${ref.url ? '' : 'disabled'} title="${esc(t('price.ninja'))}"><span class="pc-k">poe.ninja</span><b>${format(ref.div)}</b>
        ${p.bulk.stack > 1 ? `<span>${t('price.stackTotal', { n: p.bulk.stack })}: <b>${format(ref.div * p.bulk.stack)}</b></span>` : ''}
        ${spark(ref.spark) ? `<svg class="pc-spark" viewBox="0 0 60 18" aria-hidden="true"><polyline points="${spark(ref.spark)}"/></svg>` : ''}
        ${ref.change != null ? `<span class="${ref.change > 0 ? 'up' : ref.change < 0 ? 'down' : ''}">${ref.change > 0 ? '+' : ''}${numFmt(ref.change)}%</span>` : ''}</button>
        ${ref.related.length ? `<div class="pc-row pc-rel"><span class="pc-k">${t('price.related')}</span>${ref.related.map((x) => `<span title="${esc(x.name)}">${x.image ? `<img src="${esc(x.image)}" alt="" class="pc-ico s">` : ''}<span class="rn">${esc(x.name)}</span> <b>${format(x.div)}</b></span>`).join('')}</div>` : ''}` : ''}`;
  }

  function resultsHTML(p) {
    const est = P.estimate(p, listings.map((r) => r.div), total);
    const seller = cfg().showSeller;
    const gemCols = !!p.gem, dps = listings.some((r) => r.dps);
    const cols = ['26px', 'minmax(0,1fr)', ...(gemCols ? ['40px', '40px'] : []), ...(dps ? ['52px'] : []), ...(p.isWaystone ? [] : ['50px']), ...(seller ? ['104px'] : []), '84px'].join(' ');
    let rows = '';
    if (p.mode === 'bulk') {
      rows = bulk.length ? `<div class="pc-tbl bulk"><div class="th"><span>${t('price.th.price')}</span><span>${t('price.stock')}</span><span>${t('price.th.listed')}</span></div>
        ${bulk.map((r) => `<div class="tr"><span class="c-price"><span class="dot ${r.status}" title="${esc(t('price.status.' + r.status))}"></span>${numFmt(r.rate)}${r.image ? `<img src="${esc(r.image)}" alt="" class="pc-ico s">` : ''}<small>${esc(r.haveText)}</small>${r.div !== null ? `<small class="norm">(${format(r.div)})</small>` : ''}</span><span>${numFmt(r.stock)}</span><span>${esc(r.ago)}</span></div>`).join('')}</div>`
        : searched && !busy && !error ? `<p class="pc-note">${t('price.noResults')}</p>` : '';
    } else if (listings.length) {
      rows = `<div class="pc-tbl" style="--cols:${cols}"><div class="th"><span></span><span>${t('price.th.price')}</span>${gemCols ? `<span>${t('price.lvl')}</span><span>Q</span>` : ''}${dps ? '<span>DPS</span>' : ''}${p.isWaystone ? '' : '<span>iLvl</span>'}${seller ? `<span>${t('price.th.seller')}</span>` : ''}<span>${t('price.th.listed')}</span></div>
        ${listings.map((r, i) => `<div class="tr${tipId === r.id ? ' tipped' : ''}"><span class="pc-eye" data-tip="${i}" title="${esc(t('price.preview'))}" ${r.tip ? '' : 'aria-disabled="true"'}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></span>
          <span class="c-price"><span class="dot ${r.status}" title="${esc(t('price.status.' + r.status))}"></span>${numFmt(r.amount)}${r.image ? `<img src="${esc(r.image)}" alt="" class="pc-ico s">` : ''}<small>${esc(r.currencyText)}</small>${r.instant ? `<span title="${esc(t('price.instant'))}">⚡</span>` : ''}${r.count > 1 ? `<small>×${r.count}</small>` : ''}</span>
          ${gemCols ? `<span>${r.level ?? ''}</span><span>${r.quality ?? ''}</span>` : ''}${dps ? `<span>${r.dps ? numFmt(r.dps) : ''}</span>` : ''}${p.isWaystone ? '' : `<span class="${r.corrupted ? 'bad' : ''}">${r.ilvl ?? ''}${r.corrupted ? '*' : ''}</span>`}
          ${seller ? `<span class="who" title="${esc(r.ign ? r.ign + ' (' + r.account + ')' : r.account)}">${esc(r.ign || r.account)}</span>` : ''}<span title="${esc(r.agoFull)}">${esc(r.ago)}</span></div>`).join('')}</div>`;
    } else if (searched && !busy && !error) rows = `<p class="pc-note">${t('price.noResults')}</p>`;
    return `<div class="pc-matched"><span>${p.mode === 'search' ? `${t('price.matched')}: <b>${total}</b>` : t('price.cheapest')}</span>
        ${p.mode === 'bulk' ? ddMenu('listing', listing, P.LISTINGS, (v) => t('price.listing.' + v)) : ''}<span class="grow"></span>
        ${tradeUrl() ? `<button type="button" class="pc-trade" data-url="${esc(tradeUrl())}" title="${esc(t('price.openSiteHint'))}">${t('price.openSite')} ↗</button>` : ''}
        <button type="button" class="pc-go${dirty ? ' hot' : ''}" data-act="search" ${busy ? 'disabled' : ''}>${t(busy ? 'price.searching' : 'price.search')}</button></div>
      ${est ? `<div class="pc-est lv-${est.level}"><span class="pc-k">${t('price.estimate')}</span><b>${format(est.mid)}</b><span>(${format(est.low)} – ${format(est.high)})</span><span class="ec">${t('price.conf.' + est.level)}</span></div>` : ''}
      ${error ? `<p class="pc-note bad">${esc(error)}</p>` : ''}${rows}`;
  }

  function paint() {
    const p = plan;
    const rc = 'r-' + String(p?.rarity || 'normal').toLowerCase();
    // height cap from the screen, not the window: the window follows the card, so a window-based cap would shrink both
    root.innerHTML = `<div class="pc ov-card" data-hit style="max-height:${Math.max(240, screen.availHeight - 24)}px">
      <div class="pc-top"><span class="ov-grip" data-drag title="${esc(t('nat.ov.drag'))}"></span><span class="pc-lg">${esc(league || t('price.title'))}${locked ? ' 🔒' : ''}</span>
        <button type="button" class="ov-x" data-act="close" title="${esc(t('price.close'))}" aria-label="${esc(t('price.close'))}">×</button></div>
      <div class="pc-body">
        ${preparing ? `<p class="pc-note">${t('price.loading')}</p>` : ''}${problem ? `<p class="pc-note bad">${esc(problem)}</p>` : ''}
        ${p ? `<div class="pc-head"><div class="pc-name ${rc}">${esc(p.title)}</div>${p.subtitle || p.gemLevel ? `<div class="pc-base">${esc(p.gemLevel ? t('price.x.gemLevel', { n: p.gemLevel }) : p.subtitle)}</div>` : ''}</div>
          ${p.mode === 'bulk' && p.bulk ? bulkHTML(p) : ''}${p.mode === 'search' ? filtersHTML(p) : ''}${p.mode !== 'unsupported' ? resultsHTML(p) : ''}` : ''}
      </div></div>`;
  }

  // ---------------------------------------------------------------- events
  root.addEventListener('click', (e) => {
    const url = e.target.closest('[data-url]')?.dataset.url;
    if (url) { native.call('open_url', { url }).catch(() => {}); return; }
    const d = e.target.closest('[data-dd]');
    if (d) { dd = dd === d.dataset.dd ? '' : d.dataset.dd; return paint(); }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      const v = pick.dataset.v;
      if (pick.dataset.pick === 'listing') listing = v; else plan.filters[pick.dataset.pick] = v;
      dd = '';
      return touch();
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const p = plan;
    switch (b.dataset.act) {
      case 'close': native.call('price_hide').catch(() => {}); return;
      case 'search': search(); return;
      case 'byBase': p.filters.byBase = !p.filters.byBase; break;
      case 'corrupted': { const o = ['any', 'yes', 'no']; p.filters.corrupted = o[(o.indexOf(p.filters.corrupted) + 1) % 3]; break; }
      case 'rarity': {
        const f = p.filters.rarity, exact = b.dataset.exact;
        p.filters.rarity = !f.enabled ? { enabled: true, value: exact } : f.value === exact ? { enabled: true, value: 'nonunique' } : { enabled: false, value: exact };
        break;
      }
      case 'toggleNum': p.filters[b.dataset.k].enabled = !p.filters[b.dataset.k].enabled; break;
      case 'flag': p.filters[b.dataset.k] = !p.filters[b.dataset.k]; break;
      case 'stat': if (e.target.tagName !== 'INPUT' || e.target.type === 'checkbox') { const s = p.stats[Number(b.dataset.i)]; s.enabled = !s.enabled; } break;
      case 'collapse': collapsed = !collapsed; return paint();
      case 'hidden': showHidden = !showHidden; return paint();
      case 'simReset': plan = P.applyQuality(p, item, null, cfg().statRange); break;
      case 'unique':
        plan = { ...p, unique: { name: b.dataset.v, type: p.baseType ?? '' }, title: b.dataset.v, subtitle: p.baseType ?? '', candidates: [], reason: undefined, canToggleBase: false, fixedLabel: p.baseType ?? '', filters: { ...p.filters, byBase: false, noMirrored: false, noSanctified: false } };
        search(); return;
      case 'aug':
        augOpen = !augOpen;
        if (augOpen && !augAll) fetch('../assets/gde/augments.json').then((r) => r.json()).then((a) => { augAll = a; paint(); }).catch(() => { augAll = []; });
        return paint();
      case 'augKind': augKind = b.dataset.v; return paint();
      case 'augPick': {
        const r = augRows(p).find((x) => x.name === b.dataset.v);
        if (!r) return;
        const same = augPicked === r.name;
        augPicked = same ? '' : r.name;
        p.stats = p.stats.filter((s) => s.key !== 'aug');
        if (!same) p.stats.unshift({ key: 'aug', kind: 'stat', tradeId: r.id, tag: 'rune', text: `${r.text} (${r.name})`, value: r.value, enabled: true, min: r.value, max: null, editor: r.name });
        break;
      }
      default: return;
    }
    touch();
  });
  // number and text fields: read only until clicked (the window does not take the game's focus), Enter = done
  root.addEventListener('mousedown', (e) => {
    const el = e.target.closest('input[readonly]');
    if (!el) return;
    el.readOnly = false;
    native.call('price_focus', { on: true }).then(() => el.focus()).catch(() => {});
  });
  const done = (el) => { el.readOnly = true; el.blur(); native.call('price_focus', { on: false }).catch(() => {}); };
  root.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Escape') { if (el.tagName === 'INPUT') done(el); else native.call('price_hide').catch(() => {}); return; }
    if (e.key === 'Enter' && el.tagName === 'INPUT') { done(el); if (el.dataset.num && dirty) search(); }
  });
  root.addEventListener('change', (e) => {
    const el = e.target;
    const k = el.dataset.num;
    if (!k || !plan) return;
    const v = el.value === '' ? null : Number(el.value);
    if (k === 'simq') { plan = P.applyQuality(plan, item, v === null ? null : Math.min(30, Math.max(0, v)), cfg().statRange); return touch(); }
    const [kind, a, b] = k.split('.');
    if (kind === 'f') { plan.filters[a][b] = v; plan.filters[a].enabled = true; }
    else { plan.stats[Number(a)][b] = v; }
    dirty = true;
  });
  root.addEventListener('input', (e) => { if (e.target.dataset.text === 'aug') { augQuery = e.target.value; const l = root.querySelector('.pc-augl'); if (l) { paint(); const q = root.querySelector('.pc-augq'); q.readOnly = false; q.focus(); q.setSelectionRange(augQuery.length, augQuery.length); } } });
  root.addEventListener('focusout', (e) => { if (e.target.tagName === 'INPUT' && !e.target.readOnly) done(e.target); });
  // listing preview beside the window (price-tip overlay)
  root.addEventListener('mouseover', (e) => {
    const eye = e.target.closest('[data-tip]');
    const r = eye ? listings[Number(eye.dataset.tip)] : null;
    if (!r?.tip) { if (tipId && !e.target.closest('.pc-tbl')) { tipId = ''; native.call('price_tip', { tip: null }).catch(() => {}); } return; }
    if (tipId === r.id) return;
    tipId = r.id;
    const row = eye.closest('.tr').getBoundingClientRect();
    native.call('price_tip', { tip: r.tip, rowTop: row.top, height: 60 + r.tip.sections.reduce((n, s) => n + 22 * s.length + 10, 0) }).catch(() => {});
  });
  root.addEventListener('mouseleave', () => { if (tipId) { tipId = ''; native.call('price_tip', { tip: null }).catch(() => {}); } });

  paint();
  // warm up (site data, league, currency) so the first check does not wait for the network
  prepare();
  return {
    update(p) {
      if (p?.type === 'show') start(p.text, p.locked);
      else if (p?.type === 'hidden') { tipId = ''; dd = ''; }
    },
  };
}
