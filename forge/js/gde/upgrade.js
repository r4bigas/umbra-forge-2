// Tools > "Buscar upgrade": items for sale that improve the build open in the Planner, each one tried on the build by
// PoB2. Ported from Guia do Exilado 0.7.0 (MIT: renderer/src/web/tools/pob-upgrade.component.*, main/src/pob/pob-ipc.cjs).
// The engine builds the query (trader get_meta / generate_query), upgrade-core.js runs the searches and fetches through
// native/trade.rs (www.pathofexile.com only, waiting for the site's limits), poe.ninja gives the currency rates, and the
// engine tries every listing (evaluate_results). Started only by the player's click; nothing runs in the background.
// Signed in on the trade site (native trade_auth), the search uses PoB2's weighted query; a refused session falls back to
// the anonymous one. Not ported yet: the stat weight editor, required/blocked mods, the pasted trade link and the item
// card shortcut.
import { engine } from '../engine.js';
import { load, save } from './store.js';
import { DEFAULT_PAGES, DEFAULT_WEIGHTS, MAX_LIMIT_WAIT, MAX_PAGES, SORT_MODES, divineRates, errText, limitWait, normalizeAnonymousQuery, scoreTone, searchUpgrades, sortItems } from './upgrade-core.js';
import { errorCode, slotLabel } from './compare-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LISTINGS = ['securable', 'available', 'online', 'any'];
const PRICE_CURRENCIES = ['', 'divine', 'exalted', 'chaos'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const saved = load('upgrade.v1', {});
const S = {
  meta: null, metaKey: '', slot: saved.slot || '', league: '', leagues: [], listing: LISTINGS.includes(saved.listing) ? saved.listing : 'securable',
  pages: Math.max(1, Math.min(MAX_PAGES, Number(saved.pages) || DEFAULT_PAGES)), sort: SORT_MODES.includes(saved.sort) ? saved.sort : 'statValue',
  maxPrice: Number(saved.maxPrice) > 0 ? Number(saved.maxPrice) : null, maxPriceType: PRICE_CURRENCIES.includes(saved.maxPriceType) ? saved.maxPriceType : '',
  busy: false, progress: null, error: '', notice: '', result: null, open: '', run: 0, auth: { loggedIn: false, account: '' },
};
const persist = () => save('upgrade.v1', { slot: S.slot, listing: S.listing, pages: S.pages, sort: S.sort, maxPrice: S.maxPrice, maxPriceType: S.maxPriceType });

/** Mounts the panel into `host`; `onTest(raw)` opens a listing in the PoB2 comparison panel. */
export function mountUpgrade(host, { t, locale, native, onTest }) {
  const trader = (method, params = {}) => engine.call('trader', { method, params });
  const fmtPct = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : '0%');
  const slotName = (s) => (s ? slotLabel(t, s.label || s.slot_name) : '');
  const flash = (msg) => { S.notice = msg; paint(); setTimeout(() => { if (S.notice === msg) { S.notice = ''; paint(); } }, 2200); };

  function errMsg(e) {
    const code = errorCode(e);
    if (code === 'NO_BUILD') return t('compare.err.NO_BUILD.body');
    const tr = /TRADER:(\w+)/.exec(String(e?.message ?? e));
    if (tr) return t('pob.up.err.generic', { msg: String(e?.message ?? e).replace(/^[\s\S]*?TRADER:\w+:\s*/, '').split('\n')[0] || tr[1] });
    const m = errText(e);
    const n = /^(\w+):(\d+)$/.exec(m);
    if (n) return t({ wait: 'price.x.wait', limit: 'price.x.limit', status: 'price.x.status' }[n[1]] ?? 'price.x.status', { n: n[2] });
    return { offline: t('price.x.offline'), forbidden: t('price.x.forbidden') }[m] ?? t('pob.up.err.generic', { msg: m });
  }

  /** One native trade call; when the site asks to wait (up to 15 s), waits and tries again. `anon`: without the session. */
  async function req(cmd, args, anon) {
    args = { ...args, anon };
    for (let attempt = 0; ; attempt++) {
      try { return await native.call(cmd, args); } catch (e) {
        const w = limitWait(e);
        if (!w || w > MAX_LIMIT_WAIT || attempt >= 4) throw e;
        S.progress = { ...(S.progress ?? {}), wait: w }; paint();
        await sleep(w * 1000 + 250);
        S.progress = { ...S.progress, wait: 0 };
      }
    }
  }

  async function loadMeta() {
    if (!engine) { S.error = t('compare.err.NO_ENGINE.body'); return paint(); }
    try {
      const meta = await trader('get_meta');
      const key = `${meta.build_meta?.name}|${meta.build_meta?.class_name}|${meta.slots.map((s) => s.slot_name + (s.equipped?.name ?? '')).join(',')}`;
      if (key !== S.metaKey) { S.metaKey = key; S.result = null; }
      S.meta = meta;
      const ok = meta.slots.filter((s) => s.supported && !s.node_id);
      if (!ok.some((s) => s.slot_name === S.slot)) S.slot = (ok.find((s) => s.slot_name === 'Weapon 1') ?? ok[0])?.slot_name ?? '';
      S.error = '';
    } catch (e) { S.meta = null; S.error = errMsg(e); }
    paint();
  }
  async function loadLeagues() {
    if (!native.available() || S.leagues.length) return;
    try {
      const r = await native.call('price_leagues');
      S.leagues = r.list ?? [];
      S.league ||= load('price.cfg', {}).league || r.suggested || 'Standard';
      paint();
    } catch { S.league ||= load('price.cfg', {}).league || 'Standard'; }
  }

  async function runSearch() {
    const slot = S.meta?.slots.find((s) => s.slot_name === S.slot);
    if (!slot || S.busy) return;
    const run = ++S.run;
    S.busy = true; S.error = ''; S.result = null; S.open = ''; S.progress = { stage: 'weights' }; paint();
    try {
      const gen = normalizeAnonymousQuery(await trader('generate_query', {
        slot_name: slot.slot_name, jewel_type: 'Base', league: S.league, trade_type: S.listing, stat_weights: DEFAULT_WEIGHTS,
        include_corrupted: true, include_mirrored: false, include_runes: true,
        max_price: S.maxPrice || undefined, max_price_type: S.maxPriceType || undefined,
      }));
      // signed in: the weighted query; the site refusing the session (or the query) falls back to the anonymous one
      const progress = (p) => { if (run === S.run) { S.progress = p; paint(); } };
      let authed = !!S.auth.loggedIn;
      let expired = false;
      let found;
      try {
        found = await searchUpgrades({ gen, league: S.league, pages: S.pages, authed, req: (c, a) => req(c, a, !authed), progress });
      } catch (e) {
        const msg = errText(e);
        if (!authed || !(msg === 'loginExpired' || /too complex|complexity|exceeds|too many/i.test(msg))) throw e;
        expired = msg === 'loginExpired';
        if (expired) S.auth = { loggedIn: false, account: '' };
        authed = false;
        found = await searchUpgrades({ gen, league: S.league, pages: S.pages, authed, req: (c, a) => req(c, a, true), progress });
      }
      let rates = { divine: 1 };
      try { rates = divineRates(await native.call('price_ninja', { league: S.league, kind: 'Currency' })); } catch { /* prices stay in their own currency */ }
      if (run !== S.run) return;
      S.progress = { stage: 'evaluating', count: found.items.length }; paint();
      const ev = await trader('evaluate_results', {
        slot_name: gen.slot_name || slot.slot_name, listings: found.items, stat_weights: DEFAULT_WEIGHTS, augment_behaviour: 'Keep', anoint_behaviour: 'Keep',
        last_query: found.body, league: S.league, is_anonymous: !authed, currency_rates: rates,
      });
      if (run !== S.run) return;
      S.result = { ...ev, total: Number(found.res.total) || found.items.length, fetched: found.items.length, league: S.league, isWeapon: !!gen.is_weapon, fullTradeUrl: gen.full_trade_url || '', authed, expired };
    } catch (e) {
      if (run === S.run) S.error = errMsg(e);
    } finally {
      if (run === S.run) { S.busy = false; S.progress = null; paint(); }
    }
  }

  function progressText(p) {
    const wait = p.wait ? ` ${t('price.x.wait', { n: p.wait })}` : '';
    if (p.stage === 'fetching') return t('pob.up.prog.fetching', { page: p.page ?? 1, pages: p.pages ?? 1 }) + wait;
    if (p.stage === 'evaluating') return t('pob.up.prog.evaluating', { n: p.count ?? 0 });
    if (p.stage === 'searching') return t('pob.up.prog.searching') + wait;
    return t('pob.up.prog.weights');
  }
  const progressRatio = (p) => (p.stage === 'weights' ? 0.08 : p.stage === 'searching' ? 0.2 : p.stage === 'fetching' ? 0.2 + 0.7 * ((p.page ?? 1) / Math.max(1, p.pages ?? 1)) : 0.95);

  function resultHTML() {
    const r = S.result;
    if (!r) return '';
    const items = sortItems(r.items, S.sort);
    const head = `<div class="up-rhead"><b>${esc(t('pob.up.r.title'))}</b><span class="muted">${esc(t('pob.up.r.summary', { n: r.evaluated_count ?? items.length, total: r.total, league: r.league }))}</span>
      <select data-up="sort">${SORT_MODES.map((m) => `<option value="${m}"${m === S.sort ? ' selected' : ''}>${esc(t('pob.up.sort.' + m))}</option>`).join('')}</select>
      ${r.fullTradeUrl ? `<button type="button" class="btn ghost" data-up="site">${esc(t('pob.up.r.openSite'))}</button>` : ''}</div>
      ${r.expired ? `<p class="up-err small">${esc(t('pob.up.r.expired'))}</p>` : ''}${r.authed ? '' : `<p class="muted small">${esc(t(r.isWeapon ? 'pob.up.r.anonWeapon' : 'pob.up.r.anonOther'))}</p>`}`;
    if (!items.length) return head + `<p class="muted">${esc(t('pob.up.r.empty'))}</p>`;
    return head + `<div class="up-list">${items.map((it) => {
      const tone = scoreTone(it.score_percent ?? 0);
      const open = S.open === it.id;
      return `<div class="up-item tone-${tone}${open ? ' open' : ''}">
        <button type="button" class="up-row" data-up="open" data-id="${esc(it.id)}">
          <span class="up-name"><b class="r-${esc(it.rarity)}">${esc(it.name)}</b>${it.base_name && it.base_name !== it.name ? `<small>${esc(it.base_name)}</small>` : ''}</span>
          <span class="up-d ${it.dps_pct > 0.05 ? 'pos' : it.dps_pct < -0.05 ? 'neg' : ''}"><small>${esc(t('pob.up.dps'))}</small>${esc(fmtPct(it.dps_pct))}</span>
          <span class="up-d ${it.ehp_pct > 0.05 ? 'pos' : it.ehp_pct < -0.05 ? 'neg' : ''}"><small>${esc(t('pob.up.ehp'))}</small>${esc(fmtPct(it.ehp_pct))}</span>
          <span class="up-price">${esc(it.price_label || '—')}</span></button>
        ${open ? `<div class="up-detail"><p class="up-verdict">${esc(t('pob.up.c.verdict.' + tone))}</p>
          ${(it.compare_lines ?? []).length ? `<ul class="up-lines">${it.compare_lines.map((l) => `<li class="p-${esc(l.tone)}">${esc(l.text)}</li>`).join('')}</ul>` : `<p class="muted">${esc(t('pob.up.c.noChange'))}</p>`}
          <div class="up-acts">${it.exact_search_url ? `<button type="button" class="btn ghost" data-up="listing" data-id="${esc(it.id)}">${esc(t('pob.up.openListing'))}</button>` : ''}
            ${it.whisper ? `<button type="button" class="btn ghost" data-up="whisper" data-id="${esc(it.id)}">${esc(t('pob.up.whisper'))}</button>` : ''}
            ${it.item_raw ? `<button type="button" class="btn ghost" data-up="test" data-id="${esc(it.id)}">${esc(t('pob.up.test'))}</button>` : ''}</div></div>` : ''}
      </div>`;
    }).join('')}</div>`;
  }

  // a search outlives the tab: its updates repaint the panel that is mounted now
  const paint = () => S.repaint?.();
  function paintHere() {
    if (!host.isConnected) return;
    const slots = (S.meta?.slots ?? []).filter((s) => s.supported && !s.node_id);
    const slot = slots.find((s) => s.slot_name === S.slot);
    const eq = slot?.equipped?.name || slot?.equipped?.base_name || '';
    const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
    const p = S.progress;
    host.innerHTML = `<section class="up-panel"><h3>${esc(t('pob.up.title'))}</h3><p class="muted">${esc(t('pob.up.sub'))}</p>
      <div class="up-auth"><span class="up-auth-st${S.auth.loggedIn ? ' on' : ''}">${esc(S.auth.loggedIn ? (S.auth.account ? t('pob.up.auth.onAs', { name: S.auth.account }) : t('pob.up.auth.on')) : t('pob.up.auth.off'))}</span>
        ${S.auth.loggedIn ? '' : `<span class="muted small">${esc(t('pob.up.auth.hint'))}</span>${native.full() ? `<button type="button" class="btn ghost" data-up="login">${esc(t('set.price.login.login'))}</button>` : ''}`}</div>
      ${S.meta ? `<div class="up-form">
        <label><span>${esc(t('pob.up.slot'))}</span><select data-up="slot">${slots.map((s) => opt(s.slot_name, S.slot, slotName(s) + (s.equipped?.name ? ` — ${s.equipped.name}` : ''))).join('')}</select></label>
        <label><span>${esc(t('pob.up.league'))}</span><select data-up="league">${(S.leagues.length ? S.leagues : [{ id: S.league, text: S.league }]).map((l) => opt(l.id, S.league, l.text)).join('')}</select></label>
        <label><span>${esc(t('pob.up.listing'))}</span><select data-up="listing">${LISTINGS.map((l) => opt(l, S.listing, t('price.listing.' + l))).join('')}</select></label>
        <label title="${esc(t('pob.up.pages.d'))}"><span>${esc(t('pob.up.pages'))}</span><select data-up="pages">${Array.from({ length: MAX_PAGES }, (_, i) => opt(i + 1, S.pages, String(i + 1))).join('')}</select></label>
        <label><span>${esc(t('pob.up.maxPrice'))}</span><span class="up-price-in"><input type="number" min="0" step="any" data-up="maxPrice" value="${S.maxPrice ?? ''}" placeholder="${esc(t('pob.up.noLimit'))}">
          <select data-up="maxPriceType">${PRICE_CURRENCIES.map((c) => opt(c, S.maxPriceType, c ? c[0].toUpperCase() + c.slice(1) : t('pob.up.anyCurrency'))).join('')}</select></span></label>
      </div>
      <p class="muted small">${esc(eq ? t('pob.up.vsEquipped', { item: eq }) : t('pob.up.vsEmpty'))}</p>
      <div class="up-bar"><button type="button" class="btn primary" data-up="search"${S.busy || !slot || !native.available() ? ' disabled' : ''}>${esc(t(S.busy ? 'pob.up.searching' : 'pob.up.search'))}</button>
        ${S.notice ? `<span class="up-notice">${esc(S.notice)}</span>` : ''}</div>` : ''}
      ${p ? `<div class="up-prog"><div class="up-prog-bar"><i style="width:${Math.round(progressRatio(p) * 100)}%"></i></div><span>${esc(progressText(p))}</span></div>` : ''}
      ${S.error ? `<p class="up-err">${esc(S.error)}</p>` : ''}
      ${resultHTML()}</section>`;
  }

  host.onchange = (e) => {
    const k = e.target.dataset?.up;
    if (!k) return;
    const v = e.target.value;
    if (k === 'slot') { S.slot = v; S.result = null; }
    else if (k === 'league') S.league = v;
    else if (k === 'listing') S.listing = v;
    else if (k === 'pages') S.pages = Math.max(1, Math.min(MAX_PAGES, Number(v) || DEFAULT_PAGES));
    else if (k === 'sort') S.sort = v;
    else if (k === 'maxPrice') S.maxPrice = Number(v) > 0 ? Number(v) : null;
    else if (k === 'maxPriceType') S.maxPriceType = v;
    persist();
    paint();
  };
  host.onclick = (e) => {
    const b = e.target.closest('[data-up]');
    if (!b || b.disabled || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
    const it = S.result?.items?.find((x) => x.id === b.dataset.id);
    switch (b.dataset.up) {
      case 'search': runSearch(); break;
      case 'login': native.call('trade_login', { title: t('set.price.login') }).then(() => flash(t('set.price.login.waiting'))).catch((err) => { S.error = String(err?.message || err); paint(); }); break;
      case 'open': S.open = S.open === b.dataset.id ? '' : b.dataset.id; paint(); break;
      case 'site': if (S.result?.fullTradeUrl) native.call('open_url', { url: S.result.fullTradeUrl }).catch(() => {}); break;
      case 'listing': if (it?.exact_search_url) native.call('open_url', { url: it.exact_search_url }).catch(() => {}); break;
      case 'whisper': if (it?.whisper) navigator.clipboard.writeText(it.whisper).then(() => flash(t('pob.up.copied.whisper'))).catch(() => {}); break;
      case 'test': if (it?.item_raw) onTest?.(it.item_raw); break;
      default: break;
    }
  };
  S.repaint = paintHere;
  paint();
  loadLeagues();
  if (native.full()) native.call('trade_auth').then((st) => { S.auth = st; paint(); }).catch(() => {});
  S.unsubAuth?.();
  S.unsubAuth = native.on?.('native:trade-auth', (st) => { S.auth = st; paint(); });
  // the open build may have changed since the last visit: its slots and equipped items are read again
  if (!S.busy) loadMeta();
}
