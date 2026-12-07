// Tools > "Buscar upgrade": items for sale that improve the build open in the Planner, each one tried on the build by
// PoB2. Ported from Guia do Exilado 0.7.0 (MIT: renderer/src/web/tools/pob-upgrade.component.*, main/src/pob/pob-ipc.cjs).
// The engine builds the query (trader get_meta / generate_query), upgrade-core.js runs the searches and fetches through
// native/trade.rs (www.pathofexile.com only, waiting for the site's limits), poe.ninja gives the currency rates, and the
// engine tries every listing (evaluate_results). Started only by the player's click; nothing runs in the background.
// Signed in on the trade site (native trade_auth), the search uses PoB2's weighted query; a refused session falls back to
// the anonymous one. GdE 0.8.0 (upgrader/pob-upgrade.component): "More filters" with the stat weights, minimum score,
// level, sockets, jewel type, runes/anoint handling, corrupted/mirrored, required/blocked mods and a pasted trade link
// (one search, as it is). Jewel sockets of the tree are slots too. Not ported: the item card shortcut.
import { engine } from '../engine.js';
import { load, save } from './store.js';
import { DEFAULT_PAGES, DEFAULT_WEIGHTS, MAX_CONSTRAINTS, MAX_LIMIT_WAIT, MAX_PAGES, SORT_MODES, addConstraint, cleanWeights, divineRates, errText, isTradeSearchUrl, limitWait, normalizeAnonymousQuery, scoreTone, searchUpgrades, sortItems } from './upgrade-core.js';
import { errorCode, slotLabel } from './compare-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LISTINGS = ['securable', 'available', 'online', 'any'];
const PRICE_CURRENCIES = ['', 'divine', 'exalted', 'chaos'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BEHAVIOURS = ['Keep', 'Copy Current', 'Remove'];
const num = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const slotKey = (s) => (s.node_id ? `node:${s.node_id}` : s.slot_name);

const saved = load('upgrade.v1', {});
const S = {
  meta: null, metaKey: '', slot: saved.slot || '', league: '', leagues: [], listing: LISTINGS.includes(saved.listing) ? saved.listing : 'securable',
  pages: Math.max(1, Math.min(MAX_PAGES, Number(saved.pages) || DEFAULT_PAGES)), sort: SORT_MODES.includes(saved.sort) ? saved.sort : 'statValue',
  maxPrice: Number(saved.maxPrice) > 0 ? Number(saved.maxPrice) : null, maxPriceType: PRICE_CURRENCIES.includes(saved.maxPriceType) ? saved.maxPriceType : '',
  busy: false, progress: null, error: '', notice: '', result: null, open: '', run: 0, auth: { loggedIn: false, account: '' },
  // "More filters" (GdE 0.8.0): weights and toggles are saved, the per-search choices live while the app is open
  adv: !!saved.adv, weights: cleanWeights(saved.weights), corrupted: saved.corrupted !== false, mirrored: !!saved.mirrored,
  augment: BEHAVIOURS.includes(saved.augment) ? saved.augment : 'Keep', anoint: BEHAVIOURS.includes(saved.anoint) ? saved.anoint : 'Keep',
  minWeight: null, maxLevel: null, sockets: null, jewel: 'Base', cons: { required: [], blocked: [] }, url: '', mods: [], modsKey: '', modPick: '', modMin: '', statPick: '',
};
const persist = () => save('upgrade.v1', { slot: S.slot, listing: S.listing, pages: S.pages, sort: S.sort, maxPrice: S.maxPrice, maxPriceType: S.maxPriceType,
  adv: S.adv, weights: S.weights, corrupted: S.corrupted, mirrored: S.mirrored, augment: S.augment, anoint: S.anoint });
const activeSlot = () => S.meta?.slots.find((s) => s.supported && slotKey(s) === S.slot) ?? null;

/** Mounts the panel into `host`; `onTest(raw)` opens a listing in the PoB2 comparison panel. */
export function mountUpgrade(host, { t, locale, native, onTest }) {
  const trader = (method, params = {}) => engine.call('trader', { method, params });
  const fmtPct = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : '0%');
  const slotName = (s) => (s ? slotLabel(t, s.label || s.slot_name) : '');
  const statLabel = (stat, fallback) => { const k = 'pob.up.stat.' + stat; const v = t(k); return v === k ? fallback : v; };
  const modTypeLabel = (type) => { const k = 'pob.up.modType.' + String(type).toLowerCase(); const v = t(k); return v === k ? type : v; };
  const modText = (m) => (m.mod_type !== 'Explicit' ? `${m.text} (${modTypeLabel(m.mod_type)})` : m.text);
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
      const ok = meta.slots.filter((s) => s.supported);
      if (!ok.some((s) => slotKey(s) === S.slot)) { const first = ok.find((s) => s.slot_name === 'Weapon 1' && !s.node_id) ?? ok[0]; S.slot = first ? slotKey(first) : ''; }
      S.error = '';
      S.modsKey = '';
      if (S.adv) loadMods();
    } catch (e) { S.meta = null; S.error = errMsg(e); }
    paint();
  }
  // the mods the chosen slot can roll, for required / blocked (only while "More filters" is open)
  async function loadMods() {
    const slot = activeSlot();
    if (!slot || !engine) return;
    const key = `${slotKey(slot)}|${S.jewel}`;
    if (key === S.modsKey) return;
    S.modsKey = key;
    try {
      const r = await trader('list_slot_mods', { slot_name: slot.slot_name, node_id: slot.node_id ?? undefined, jewel_type: S.jewel });
      if (key === S.modsKey) { S.mods = r.mods ?? []; paint(); }
    } catch { if (key === S.modsKey) S.modsKey = ''; }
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
    const slot = activeSlot();
    if (!slot || S.busy) return;
    const positive = (v) => (v > 0 ? v : undefined);
    await runWith(slot, async () => normalizeAnonymousQuery(await trader('generate_query', {
      slot_name: slot.slot_name, node_id: slot.node_id ?? undefined, jewel_type: S.jewel, league: S.league, trade_type: S.listing, stat_weights: S.weights,
      include_corrupted: S.corrupted, include_mirrored: S.mirrored, include_runes: S.augment === 'Keep',
      max_price: S.maxPrice || undefined, max_price_type: S.maxPriceType || undefined,
      max_level: positive(S.maxLevel), sockets: positive(S.sockets), min_weight: S.minWeight ?? undefined,
      required_mods: S.cons.required.map((m) => ({ id: m.id, min: m.min ?? undefined })), blocked_mods: S.cons.blocked.map((m) => ({ id: m.id, min: m.min ?? undefined })),
    })), true);
  }

  // GdE 0.8.0: a search made on the trade site, pasted as a link; searched once as it is and every item tried on the build
  async function runUrl() {
    const slot = activeSlot();
    const url = S.url.trim();
    if (!slot || !url || S.busy) return;
    if (!isTradeSearchUrl(url)) { S.error = t('pob.up.url.invalid'); return paint(); }
    await runWith(slot, async () => {
      const p = await trader('parse_url', { url });
      let league = String(p.league || '');
      try { league = decodeURIComponent(league); } catch { /* as it is */ }
      if (league) S.league = league;
      return { post_body: p.post_body, anonymous_post_body: p.post_body, slot_name: slot.slot_name, full_trade_url: url };
    }, false);
  }

  async function runWith(slot, makeQuery, adjust) {
    const run = ++S.run;
    S.busy = true; S.error = ''; S.result = null; S.open = ''; S.progress = { stage: 'weights' }; paint();
    try {
      const gen = await makeQuery();
      // signed in: the weighted query; the site refusing the session (or the query) falls back to the anonymous one
      const progress = (p) => { if (run === S.run) { S.progress = p; paint(); } };
      let authed = !!S.auth.loggedIn;
      let expired = false;
      let found;
      try {
        found = await searchUpgrades({ gen, league: S.league, pages: S.pages, authed, req: (c, a) => req(c, a, !authed), progress, adjust });
      } catch (e) {
        const msg = errText(e);
        if (!authed || !(msg === 'loginExpired' || /too complex|complexity|exceeds|too many/i.test(msg))) throw e;
        expired = msg === 'loginExpired';
        if (expired) S.auth = { loggedIn: false, account: '' };
        authed = false;
        found = await searchUpgrades({ gen, league: S.league, pages: S.pages, authed, req: (c, a) => req(c, a, true), progress, adjust });
      }
      let rates = { divine: 1 };
      try { rates = divineRates(await native.call('price_ninja', { league: S.league, kind: 'Currency' })); } catch { /* prices stay in their own currency */ }
      if (run !== S.run) return;
      S.progress = { stage: 'evaluating', count: found.items.length }; paint();
      const ev = await trader('evaluate_results', {
        slot_name: gen.slot_name || slot.slot_name, node_id: slot.node_id ?? undefined, listings: found.items, stat_weights: S.weights, augment_behaviour: S.augment, anoint_behaviour: S.anoint,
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

  function advHTML(slot) {
    const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
    const used = new Set(S.weights.map((w) => w.stat));
    const stats = (S.meta?.power_stats ?? []).filter((s) => !used.has(s.stat));
    const chip = (kind, m) => `<span class="up-chip ${kind === 'required' ? 'req' : 'blk'}"><b>${esc(t(kind === 'required' ? 'pob.up.m.reqTag' : 'pob.up.m.blkTag'))}</b> ${esc(m.text)}${m.min !== null ? ` ≥ ${esc(m.min)}` : ''}<button type="button" data-up="unc" data-kind="${kind}" data-id="${esc(m.id)}" aria-label="${esc(t('pob.up.w.remove'))}">×</button></span>`;
    const beh = (k) => BEHAVIOURS.map((b) => opt(b, S[k], t('pob.up.beh.' + b.split(' ')[0].toLowerCase()))).join('');
    return `<div class="up-adv">
      <div class="up-box"><div class="up-box-h"><b>${esc(t('pob.up.w.title'))}</b><button type="button" class="btn ghost sm" data-up="wreset">${esc(t('pob.up.w.reset'))}</button></div>
        <p class="muted small">${esc(t('pob.up.w.sub'))}</p>
        ${S.weights.map((w) => `<div class="up-w"><span>${esc(statLabel(w.stat, w.label))}</span><input type="range" min="0" max="2" step="0.1" data-up="w" data-stat="${esc(w.stat)}" value="${w.weightMult}" aria-label="${esc(statLabel(w.stat, w.label))}">
          <input type="number" min="0" max="5" step="0.1" data-up="w" data-stat="${esc(w.stat)}" value="${w.weightMult}" aria-label="${esc(statLabel(w.stat, w.label))}">
          <button type="button" class="btn ghost sm" data-up="wdel" data-stat="${esc(w.stat)}"${S.weights.length <= 1 ? ' disabled' : ''} aria-label="${esc(t('pob.up.w.remove'))}">×</button></div>`).join('')}
        ${stats.length ? `<div class="up-pair"><select data-up="statPick"><option value="">${esc(t('pob.up.w.pick'))}</option>${stats.map((s) => opt(s.stat, S.statPick, statLabel(s.stat, s.label))).join('')}</select>
          <button type="button" class="btn sm" data-up="wadd"${S.statPick ? '' : ' disabled'}>${esc(t('pob.up.w.add'))}</button></div>` : ''}</div>
      <div class="up-box"><b>${esc(t('pob.up.o.title'))}</b><div class="up-form">
        <label title="${esc(t('pob.up.o.minWeight.d'))}"><span>${esc(t('pob.up.o.minWeight'))}</span><input type="number" min="0" step="0.1" data-up="minWeight" value="${S.minWeight ?? ''}" placeholder="${esc(t('pob.up.o.auto'))}"></label>
        <label><span>${esc(t('pob.up.o.maxLevel'))}</span><span class="up-pair"><input type="number" min="1" max="100" data-up="maxLevel" value="${S.maxLevel ?? ''}" placeholder="${esc(t('pob.up.noLimit'))}"><button type="button" class="btn ghost sm" data-up="buildLevel">${esc(t('pob.up.o.buildLevel'))}</button></span></label>
        ${slot?.is_jewel ? `<label><span>${esc(t('pob.up.o.jewelType'))}</span><select data-up="jewel">${opt('Base', S.jewel, t('pob.up.jewel.base'))}${opt('Radius', S.jewel, t('pob.up.jewel.radius'))}</select></label>`
          : `<label><span>${esc(t('pob.up.o.sockets'))}</span><input type="number" min="0" max="6" data-up="sockets" value="${S.sockets ?? ''}" placeholder="${esc(t('pob.up.noLimit'))}"></label>`}
        ${slot?.is_augmentable ? `<label title="${esc(t('pob.up.o.runes.d'))}"><span>${esc(t('pob.up.o.runes'))}</span><select data-up="augment">${beh('augment')}</select></label>` : ''}
        ${slot?.is_amulet ? `<label title="${esc(t('pob.up.o.anoint.d'))}"><span>${esc(t('pob.up.o.anoint'))}</span><select data-up="anoint">${beh('anoint')}</select></label>` : ''}
      </div><div class="up-checks"><label><input type="checkbox" data-up="corrupted"${S.corrupted ? ' checked' : ''}> ${esc(t('pob.up.o.corrupted'))}</label>
        <label><input type="checkbox" data-up="mirrored"${S.mirrored ? ' checked' : ''}> ${esc(t('pob.up.o.mirrored'))}</label></div></div>
      <div class="up-box"><b>${esc(t('pob.up.m.title'))}</b><p class="muted small">${esc(t('pob.up.m.sub'))}</p>
        <div class="up-pair"><input list="up-mods" data-up="modPick" value="${esc(S.modPick)}" placeholder="${esc(t('pob.up.m.pick'))}"><datalist id="up-mods">${S.mods.map((m) => `<option value="${esc(modText(m))}"></option>`).join('')}</datalist>
          <input class="up-min" type="number" data-up="modMin" value="${esc(S.modMin)}" placeholder="${esc(t('pob.up.m.min'))}" aria-label="${esc(t('pob.up.m.min'))}"></div>
        <div class="up-pair"><button type="button" class="btn sm" data-up="req"${S.cons.required.length >= MAX_CONSTRAINTS ? ' disabled' : ''}>${esc(t('pob.up.m.require'))}</button>
          <button type="button" class="btn sm" data-up="blk"${S.cons.blocked.length >= MAX_CONSTRAINTS ? ' disabled' : ''}>${esc(t('pob.up.m.block'))}</button></div>
        ${S.cons.required.length || S.cons.blocked.length ? `<div class="up-chips">${S.cons.required.map((m) => chip('required', m)).join('')}${S.cons.blocked.map((m) => chip('blocked', m)).join('')}</div>` : ''}</div>
      <div class="up-box wide"><b>${esc(t('pob.up.url.title'))}</b><p class="muted small">${esc(t('pob.up.url.sub'))}</p>
        <div class="up-pair"><input type="url" data-up="url" value="${esc(S.url)}" placeholder="https://www.pathofexile.com/trade2/search/..." aria-label="${esc(t('pob.up.url.title'))}">
          <button type="button" class="btn primary sm" data-up="runUrl"${S.busy || !S.url.trim() || !native.available() ? ' disabled' : ''}>${esc(t('pob.up.url.run'))}</button></div></div>
    </div>`;
  }

  // a search outlives the tab: its updates repaint the panel that is mounted now
  const paint = () => S.repaint?.();
  function paintHere() {
    if (!host.isConnected) return;
    const slots = (S.meta?.slots ?? []).filter((s) => s.supported);
    const slot = activeSlot();
    const eq = slot?.equipped?.name || slot?.equipped?.base_name || '';
    const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
    const p = S.progress;
    host.innerHTML = `<section class="up-panel"><h3>${esc(t('pob.up.title'))}</h3><p class="muted">${esc(t('pob.up.sub'))}</p>
      <div class="up-auth"><span class="up-auth-st${S.auth.loggedIn ? ' on' : ''}">${esc(S.auth.loggedIn ? (S.auth.account ? t('pob.up.auth.onAs', { name: S.auth.account }) : t('pob.up.auth.on')) : t('pob.up.auth.off'))}</span>
        ${S.auth.loggedIn ? '' : `<span class="muted small">${esc(t('pob.up.auth.hint'))}</span>${native.full() ? `<button type="button" class="btn ghost" data-up="login">${esc(t('set.price.login.login'))}</button>` : ''}`}</div>
      ${S.meta ? `<div class="up-form">
        <label><span>${esc(t('pob.up.slot'))}</span><select data-up="slot">${slots.map((s) => opt(slotKey(s), S.slot, slotName(s) + (s.equipped?.name ? ` — ${s.equipped.name}` : ''))).join('')}</select></label>
        <label><span>${esc(t('pob.up.league'))}</span><select data-up="league">${(S.leagues.length ? S.leagues : [{ id: S.league, text: S.league }]).map((l) => opt(l.id, S.league, l.text)).join('')}</select></label>
        <label><span>${esc(t('pob.up.listing'))}</span><select data-up="listing">${LISTINGS.map((l) => opt(l, S.listing, t('price.listing.' + l))).join('')}</select></label>
        <label title="${esc(t('pob.up.pages.d'))}"><span>${esc(t('pob.up.pages'))}</span><select data-up="pages">${Array.from({ length: MAX_PAGES }, (_, i) => opt(i + 1, S.pages, String(i + 1))).join('')}</select></label>
        <label><span>${esc(t('pob.up.maxPrice'))}</span><span class="up-price-in"><input type="number" min="0" step="any" data-up="maxPrice" value="${S.maxPrice ?? ''}" placeholder="${esc(t('pob.up.noLimit'))}">
          <select data-up="maxPriceType">${PRICE_CURRENCIES.map((c) => opt(c, S.maxPriceType, c ? c[0].toUpperCase() + c.slice(1) : t('pob.up.anyCurrency'))).join('')}</select></span></label>
      </div>
      <p class="muted small">${esc(eq ? t('pob.up.vsEquipped', { item: eq }) : t('pob.up.vsEmpty'))}</p>
      <div class="up-bar"><button type="button" class="btn ghost up-adv-t${S.adv ? ' open' : ''}" data-up="adv" aria-expanded="${S.adv}">${esc(t('pob.up.adv'))} ${S.adv ? '▴' : '▾'}</button>
        <span class="muted small up-wsum">${esc(S.weights.map((w) => `${statLabel(w.stat, w.label)} ${w.weightMult.toLocaleString(locale())}`).join(' · '))}</span>
        <button type="button" class="btn primary" data-up="search"${S.busy || !slot || !native.available() ? ' disabled' : ''}>${esc(t(S.busy ? 'pob.up.searching' : 'pob.up.search'))}</button>
        ${S.notice ? `<span class="up-notice">${esc(S.notice)}</span>` : ''}</div>
      ${S.adv ? advHTML(slot) : ''}` : ''}
      ${p ? `<div class="up-prog"><div class="up-prog-bar"><i style="width:${Math.round(progressRatio(p) * 100)}%"></i></div><span>${esc(progressText(p))}</span></div>` : ''}
      ${S.error ? `<p class="up-err">${esc(S.error)}</p>` : ''}
      ${resultHTML()}</section>`;
  }

  host.onchange = (e) => {
    const k = e.target.dataset?.up;
    if (!k) return;
    const v = e.target.value;
    if (k === 'slot') { S.slot = v; S.result = null; S.cons = { required: [], blocked: [] }; S.modsKey = ''; S.jewel = 'Base'; if (S.adv) loadMods(); }
    else if (k === 'w') { S.weights = cleanWeights(S.weights.map((w) => (w.stat === e.target.dataset.stat ? { ...w, weightMult: Number(v) || 0 } : w))); }
    else if (k === 'statPick') S.statPick = v;
    else if (k === 'minWeight') S.minWeight = num(v) !== null ? Math.max(0, num(v)) : null;
    else if (k === 'maxLevel') S.maxLevel = num(v) > 0 ? Math.min(100, Math.round(num(v))) : null;
    else if (k === 'sockets') S.sockets = num(v) > 0 ? Math.min(6, Math.round(num(v))) : null;
    else if (k === 'jewel') { S.jewel = v === 'Radius' ? 'Radius' : 'Base'; S.modsKey = ''; loadMods(); }
    else if (k === 'augment' || k === 'anoint') S[k] = BEHAVIOURS.includes(v) ? v : 'Keep';
    else if (k === 'corrupted' || k === 'mirrored') S[k] = e.target.checked;
    else if (k === 'modPick') S.modPick = v;
    else if (k === 'modMin') S.modMin = v;
    else if (k === 'url') S.url = v;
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
      case 'runUrl': S.url = host.querySelector('[data-up="url"]')?.value ?? S.url; runUrl(); break;
      case 'adv': S.adv = !S.adv; persist(); if (S.adv) loadMods(); paint(); break;
      case 'wreset': S.weights = DEFAULT_WEIGHTS.map((w) => ({ ...w })); persist(); paint(); break;
      case 'wdel': S.weights = cleanWeights(S.weights.length > 1 ? S.weights.filter((w) => w.stat !== b.dataset.stat) : S.weights); persist(); paint(); break;
      case 'wadd': { const d = S.meta?.power_stats?.find((s) => s.stat === S.statPick); if (d) S.weights = cleanWeights([...S.weights, { stat: d.stat, label: d.label, weightMult: 0.5 }]); S.statPick = ''; persist(); paint(); break; }
      case 'buildLevel': { const l = S.meta?.build_meta?.level; if (l > 0) { S.maxLevel = l; paint(); } break; }
      case 'req': case 'blk': {
        const text = host.querySelector('[data-up="modPick"]')?.value ?? S.modPick;
        const mod = S.mods.find((m) => modText(m) === text || m.text === text);
        if (!mod) { flash(t('pob.up.m.pick')); break; }
        S.cons = addConstraint(S.cons, b.dataset.up === 'req' ? 'required' : 'blocked', { id: mod.id, text: mod.text }, host.querySelector('[data-up="modMin"]')?.value ?? S.modMin);
        S.modPick = ''; S.modMin = ''; paint(); break;
      }
      case 'unc': S.cons = { ...S.cons, [b.dataset.kind]: S.cons[b.dataset.kind].filter((m) => m.id !== b.dataset.id) }; paint(); break;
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
