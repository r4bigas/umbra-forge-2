// Ferramentas → Runas: the runeshape rewards with the poe.ninja price of each, to compare the ones the game offers.
// Ported from Guia do Exilado 0.8.0 (MIT: renderer/src/web/runes/runes-overlay.component.*). GdE shows it as an overlay;
// here Alt+R (hotkey runeshape) opens the app over the game on this tool, so the player can type. Nothing is read from
// the screen. Prices: poe.ninja exchange overviews (one GET per category, shared 5-minute cache with Economia).
import { load } from './store.js';
import { getJson } from './economy.js';
import * as E from './econ-core.js';
import * as R from './runes-core.js';
import { gameName } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MAX_ROWS = 80;
const CORE_NAMES = { exalted: 'Exalted Orb', chaos: 'Chaos Orb', divine: 'Divine Orb' };

const S = { defs: null, lines: [], rates: {}, league: '', leagueText: '', busy: false, error: '', query: '', picks: [], loadedAt: 0 };

export function mountRunes(host, { t, locale }) {
  const gn = (en) => gameName(en);
  const rows = () => R.buildRows(S.defs ?? [], S.lines);

  function priceHTML(div) {
    if (div === null) return `<span class="muted">${t('runesov.noPrice')}</span>`;
    const core = load('price.cfg', {}).coreCurrency || 'exalted';
    const inCore = R.toCore(div, S.rates, core);
    const cur = inCore === null ? 'divine' : core;
    const value = inCore ?? div;
    // big amounts read better in Divine (the game's own habit)
    const divRate = S.rates[core];
    const showDiv = cur !== 'divine' && Number.isFinite(divRate) && divRate > 0 && value >= divRate;
    return `<b>${R.formatAmount(showDiv ? div : value, locale())}</b> <span class="muted">${esc(gn(CORE_NAMES[showDiv ? 'divine' : cur]))}</span>`;
  }

  async function loadAll(force) {
    S.busy = true; S.error = ''; paint();
    try {
      if (!S.defs) {
        const j = await fetch('../assets/gde/runeshape-rewards.json').then((r) => r.json());
        S.defs = Array.isArray(j?.rewards) ? j.rewards : [];
      }
      const st = await getJson(E.leaguesUrl(), force);
      const { list, league } = E.pickLeague(st.economyLeagues, load('econ.league', ''));
      S.league = league; S.leagueText = list.find((l) => l.id === league)?.text ?? league;
      const cats = [...new Set(['Currency', ...S.defs.map((d) => d.cat)])];
      const answers = await Promise.allSettled(cats.map(async (cat) => ({ cat, r: E.parseOverview(cat, await getJson(E.overviewUrl(league, cat), force)) })));
      const lines = [];
      let failed = '';
      for (const a of answers) {
        if (a.status !== 'fulfilled') { failed ||= String(a.reason?.message ?? a.reason); continue; }
        const { cat, r } = a.value;
        if (cat === 'Currency' || !Object.keys(S.rates).length) S.rates = r.rates;
        for (const row of r.rows) lines.push({ name: row.name, cat, div: row.div, image: row.icon });
      }
      S.lines = lines; S.loadedAt = Date.now();
      if (!lines.length && failed) S.error = failed;
    } catch (e) { S.error = String(e?.message ?? e); }
    S.busy = false; paint();
  }

  function add(name) {
    S.picks = R.addPick(S.picks, name, R.parseQuick(S.query).qty);
    S.query = '';
    paint();
    host.querySelector('[data-rn-search]')?.focus();
  }

  function paint() {
    if (!host.isConnected) return;
    const f = document.activeElement;
    const typing = f && f.hasAttribute?.('data-rn-search') && host.contains(f);
    const caret = typing ? [f.selectionStart, f.selectionEnd] : null;
    const all = rows();
    const vis = R.visibleRows(all, S.query, gn);
    const totals = R.pickTotals(S.picks, all);
    const best = totals.length > 1 ? R.bestPick(totals) : null;
    const qty = R.parseQuick(S.query).qty;
    const icon = (src) => (src ? `<img src="${esc(src)}" alt="" width="26" height="26" loading="lazy" draggable="false">` : '');
    host.innerHTML = `<div class="rn-panel">
      <header class="an-head"><h3>${t('runesov.title')}</h3>${S.league ? `<span class="muted small">${t('runesov.source', { league: esc(S.leagueText) })}</span>` : ''}
        <button type="button" class="btn sm ghost" data-rn="reload" ${S.busy ? 'disabled' : ''}>${t('runes.reload')}</button></header>
      <p class="muted small">${t('runesov.hint')}</p>
      <div class="rn-sbox"><input type="search" data-rn-search spellcheck="false" autocomplete="off" value="${esc(S.query)}" placeholder="${esc(t('runesov.search'))}" aria-label="${esc(t('runesov.search'))}">
        ${qty > 1 ? `<span class="rn-q" title="${esc(t('runesov.qtyHint'))}">×${qty}</span>` : ''}</div>
      ${totals.length ? `<section class="rn-cmp"><div class="an-head"><b>${t('runesov.compare')}</b><button type="button" class="btn sm ghost" data-rn="clear">${t('runesov.clear')}</button></div>
        ${totals.map((p) => `<div class="rn-pick${best === p.name ? ' best' : ''}"><span class="rn-ic">${icon(p.row?.image)}</span>
          <span class="an-emo-count"><button type="button" data-rn="step" data-n="${esc(p.name)}" data-d="-1" ${p.qty <= 1 ? 'disabled' : ''} aria-label="${esc(t('runesov.less'))}">−</button><span class="rn-qty">${p.qty}×</span><button type="button" data-rn="step" data-n="${esc(p.name)}" data-d="1" aria-label="${esc(t('runesov.more'))}">+</button></span>
          <span class="rn-nm" title="${esc(gn(p.name))}">${esc(gn(p.name))}</span>${best === p.name ? `<span class="an-ref">${t('runesov.best')}</span>` : ''}
          <span class="rn-val">${priceHTML(p.total)}</span>
          <button type="button" class="btn sm ghost" data-rn="remove" data-n="${esc(p.name)}" aria-label="${esc(t('runesov.remove'))}" title="${esc(t('runesov.remove'))}">×</button></div>`).join('')}</section>` : ''}
      ${S.busy && !S.lines.length ? `<p class="muted">${t('runesov.loading')}</p>` : S.error ? `<p class="muted">${esc(S.error)}</p>` : S.defs && !S.defs.length ? `<p class="muted">${t('runesov.noList')}</p>` : ''}
      ${vis.length ? `<ul class="rn-list">${vis.slice(0, MAX_ROWS).map((r) => `<li><button type="button" class="rn-row" data-rn="add" data-n="${esc(r.name)}" title="${esc(t('runesov.add'))}">
          <span class="rn-ic">${icon(r.image)}</span><span class="rn-nm">${esc(gn(r.name))}${r.qty.length && r.known ? ` <small class="muted">${r.qty.map((q) => q + '×').join(' ')}</small>` : ''}</span><span class="rn-val">${priceHTML(r.div)}</span></button></li>`).join('')}</ul>
        ${vis.length > MAX_ROWS ? `<p class="muted small">${t('runesov.hidden', { n: vis.length - MAX_ROWS })}</p>` : ''}` : S.query ? `<p class="muted">${t('runesov.empty')}</p>` : ''}
    </div>`;
    if (typing) {
      const g = host.querySelector('[data-rn-search]');
      g.focus({ preventScroll: true });
      try { g.setSelectionRange(caret[0], caret[1]); } catch { /* no caret */ }
    }
  }

  host.onclick = (ev) => {
    const b = ev.target.closest('[data-rn]');
    if (!b || b.disabled) return;
    const n = b.dataset.n;
    switch (b.dataset.rn) {
      case 'add': return add(n);
      case 'step': S.picks = R.setPickQty(S.picks, n, (S.picks.find((p) => p.name === n)?.qty ?? 1) + Number(b.dataset.d)); break;
      case 'remove': S.picks = R.removePick(S.picks, n); break;
      case 'clear': S.picks = []; break;
      case 'reload': loadAll(true); return;
      default: return;
    }
    paint();
  };
  host.oninput = (ev) => { if (ev.target.hasAttribute('data-rn-search')) { S.query = ev.target.value; paint(); } };
  host.onkeydown = (ev) => {
    if (!ev.target.hasAttribute?.('data-rn-search')) return;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const hit = R.quickMatch(rows(), S.query, gn);
      if (hit) add(hit.name);
    } else if (ev.key === 'Escape' && S.query) { ev.stopPropagation(); S.query = ''; paint(); }
  };
  paint();
  host.querySelector('[data-rn-search]')?.focus({ preventScroll: true });
  if (!S.defs || Date.now() - S.loadedAt > 5 * 60 * 1000) loadAll(false);
}

/** A new runeshape window in the game (Alt+R): the comparison starts empty. */
export function resetRunes() { S.picks = []; S.query = ''; }
