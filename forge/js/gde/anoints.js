// Ferramentas → Unções: the notables the player's emotions can anoint, cheapest or rarest first. Ported from Guia do
// Exilado 0.8.0 (MIT: renderer/src/web/anoints/anoints.component.*). The recipes come from the open build's PoB2 tree
// (engine api.anoints, no network). The stock is typed here or set by the omnikey over an emotion stack (overlay/item.js
// writes gde.anoints.v1). A click copies the notable's search to the clipboard; nothing is sent to the game.
import { engine } from '../engine.js';
import { load, save } from './store.js';
import { copyText } from './clip.js';
import * as A from './anoints-core.js';
import { gameName } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PAGE = 60;
const CHIPS = 24;

const saved = load('anoints.v1', {});
const S = {
  stock: A.normalizeStock(saved.stock), reforge: saved.reforge !== false, desc: !!saved.desc,
  hidden: new Set(Array.isArray(saved.hidden) ? saved.hidden.map(Number) : []),
  list: null, dict: null, error: '', search: '', filter: { must: [], any: [], exclude: [] }, mode: 'must',
  shown: PAGE, allChips: false, confirmReset: false, notice: '',
};
// emotion icons (assets/gde/anoints.json, poecdn art the price check already uses)
let ICONS = null;
const iconOf = (e) => ICONS?.[A.EMOTION_ITEMS[e]] ?? '';
const persist = () => save('anoints.v1', { stock: S.stock, reforge: S.reforge, desc: S.desc, hidden: [...S.hidden] });

/** Mounts the panel into `host`. */
export function mountAnoints(host, { t, native, toast }) {
  let omnikey = mountAnoints.omnikey ?? '';
  if (native?.full?.() && mountAnoints.omnikey === undefined) {
    native.call('config_get').then((c) => { mountAnoints.omnikey = c?.omnikey === false ? '' : (c?.hotkeys?.omnikey ?? ''); omnikey = mountAnoints.omnikey; paint(); }).catch(() => {});
  }
  const flash = (msg) => { S.notice = msg; paint(); setTimeout(() => { if (S.notice === msg) { S.notice = ''; paint(); } }, 2200); };

  async function loadList() {
    if (!engine) { S.error = t('anoints.noEngine'); return paint(); }
    try {
      S.list = A.cleanAnoints(await engine.call('anoints'));
      S.dict = A.buildDictionary(S.list);
      S.error = S.list.length ? '' : t('anoints.noData');
    } catch { S.list = []; S.error = t('anoints.noData'); }
    paint();
  }

  function results() {
    const all = A.affordableAnoints(S.list ?? [], S.stock, S.reforge, S.desc);
    const shown = all.filter((r) => !S.hidden.has(r.anoint.id) && A.matchesKeywords(r.anoint.stats, S.filter) && A.matchesText(r.anoint.name, r.anoint.stats, S.search));
    return { all, shown };
  }

  const emoName = (e) => gameName(A.EMOTION_ITEMS[e]);
  const emoImg = (e, size) => (iconOf(e) ? `<img src="${esc(iconOf(e))}" alt="" width="${size}" height="${size}" loading="lazy" draggable="false">` : '');
  if (!ICONS) {
    ICONS = {};
    fetch('../assets/gde/anoints.json').then((r) => r.json()).then((j) => { for (const o of j.oils ?? []) if (o.en && o.icon) ICONS[o.en] = o.icon; paint(); }).catch(() => {});
  }
  const reforgeText = (n) => (n === 1 ? t('anoints.reforgeOne') : t('anoints.reforgeMany', { n }));
  const total = () => A.stockTotal(S.stock);

  function stockHTML() {
    return `<section class="an-card">
      <header class="an-head"><h3>${t('anoints.stockTitle')}</h3><span class="muted">${t('anoints.total', { n: total() })}</span>
        <button type="button" class="btn sm danger-ghost" data-an="reset" ${total() ? '' : 'disabled'}>${t(S.confirmReset ? 'anoints.resetConfirm' : 'anoints.reset')}</button></header>
      <p class="muted small">${t('anoints.stockHint', { key: esc(omnikey || 'Ctrl+Alt+C') })}</p>
      <div class="an-emos">${A.EMOTIONS.map((e) => `<div class="an-emo${S.stock[e] ? ' has' : ''}">
        <span class="an-emo-name" title="${esc(emoName(e))}">${emoImg(e, 22)}${esc(emoName(e))}</span>
        <div class="an-emo-count"><button type="button" data-an="step" data-e="${e}" data-d="-1" ${S.stock[e] ? '' : 'disabled'} aria-label="${esc(t('anoints.less', { name: emoName(e) }))}">−</button>
          <input type="number" min="0" max="${A.MAX_COUNT}" data-an-count="${e}" value="${S.stock[e]}" aria-label="${esc(emoName(e))}">
          <button type="button" data-an="step" data-e="${e}" data-d="1" aria-label="${esc(t('anoints.more', { name: emoName(e) }))}">+</button></div></div>`).join('')}</div>
      <div class="an-opts">
        <label class="an-switch"><input type="checkbox" data-an-opt="reforge" ${S.reforge ? 'checked' : ''}><span><b>${t('anoints.reforge')}</b><small class="muted">${t('anoints.reforgeHint')}</small></span></label>
        <div class="seg" role="radiogroup" aria-label="${esc(t('anoints.sort'))}">
          <button type="button" role="radio" data-an="sort" data-v="asc" aria-checked="${!S.desc}">${t('anoints.sortAsc')}</button>
          <button type="button" role="radio" data-an="sort" data-v="desc" aria-checked="${S.desc}">${t('anoints.sortDesc')}</button></div>
      </div></section>`;
  }

  function chipsHTML(shown) {
    const chips = A.keywordChips(shown.map((r) => r.anoint.stats), S.dict ?? new Map(), S.filter);
    const list = S.allChips ? chips : chips.slice(0, CHIPS);
    const chosen = ['must', 'any', 'exclude'].filter((k) => S.filter[k].length);
    const mode = (k) => `<button type="button" role="radio" data-an="mode" data-v="${k}" aria-checked="${S.mode === k}">${t('anoints.mode.' + k)}</button>`;
    return `<div class="an-kw">
      <div class="an-kw-head"><span class="muted small">${t('anoints.keywords')}</span>
        <span class="muted small">${t('anoints.clickAdds')}</span><div class="seg" role="radiogroup">${mode('must')}${mode('any')}${mode('exclude')}</div>
        ${chosen.length ? `<button type="button" class="btn sm ghost" data-an="clear">${t('anoints.clearKeywords')}</button>` : ''}</div>
      ${chosen.map((k) => `<div class="an-chosen"><span class="muted small">${t('anoints.group.' + k)}</span>${S.filter[k].map((w) => `<button type="button" class="an-chip ${k}" data-an="unchip" data-k="${k}" data-w="${esc(w)}" title="${esc(t('anoints.removeKeyword'))}">${esc(w)} ×</button>`).join('')}</div>`).join('')}
      <div class="an-chips">${list.map((c) => `<button type="button" class="an-chip" data-an="chip" data-w="${esc(c.word)}">${esc(c.word)} <small>${c.count}</small></button>`).join('')}
        ${chips.length > list.length ? `<button type="button" class="btn sm ghost" data-an="allchips">${t('anoints.moreKeywords', { n: chips.length - list.length })}</button>` : ''}</div>
      <p class="muted small">${t('anoints.keywordsHint')}</p></div>`;
  }

  function resultsHTML() {
    if (S.list === null) return `<p class="muted">${t('anoints.loading')}</p>`;
    if (S.error) return `<p class="muted">${esc(S.error)}</p>`;
    const { all, shown } = results();
    let body;
    if (!total()) body = `<p class="muted">${t('anoints.noStock')}</p>`;
    else if (!all.length) body = `<p class="muted">${t(S.reforge ? 'anoints.noneAffordable' : 'anoints.noneTryReforge')}</p>`;
    else {
      const rows = shown.slice(0, S.shown).map((r) => `<li class="an-row">
        <button type="button" class="an-main" data-an="copy" data-id="${r.anoint.id}" title="${esc(t('anoints.clickTitle'))}">
          <span class="an-recipe">${r.anoint.recipe.map((e) => (iconOf(e) ? `<span class="an-dot img" title="${esc(emoName(e))}">${emoImg(e, 24)}</span>` : `<span class="an-dot e${A.emotionIndex(e)}" title="${esc(emoName(e))}">${esc(e)}</span>`)).join('')}</span>
          <span class="an-body"><b>${esc(r.anoint.name)}</b>${r.reforges ? ` <span class="an-ref">${reforgeText(r.reforges)}</span>` : ''}
            ${r.anoint.stats.map((s) => `<span class="an-stat">${esc(s)}</span>`).join('')}</span></button>
        <button type="button" class="btn sm ghost" data-an="hide" data-id="${r.anoint.id}" title="${esc(t('anoints.hide'))}" aria-label="${esc(t('anoints.hide'))}">−</button></li>`).join('');
      body = `<input type="search" class="an-search" data-an-search placeholder="${esc(t('anoints.searchPh'))}" value="${esc(S.search)}">
        ${chipsHTML(shown)}
        ${shown.length ? `<p class="muted small">${t('anoints.clickHint')}</p><ul class="an-list">${rows}</ul>
          ${shown.length > S.shown ? `<button type="button" class="btn sm" data-an="more">${t('anoints.showMore', { n: shown.length - S.shown })}</button>` : ''}`
          : `<p class="muted">${t('anoints.noMatch')}</p>`}`;
    }
    return `<header class="an-head"><h3>${t('anoints.resultsTitle')}</h3>${all.length ? `<span class="muted">${t('anoints.resultsCount', { n: shown.length, all: all.length })}</span>` : ''}
        ${S.hidden.size ? `<button type="button" class="btn sm ghost" data-an="unhide">${t('anoints.unhide', { n: S.hidden.size })}</button>` : ''}</header>
      <p class="muted small">${t('anoints.namesEnglish')}</p>${body}`;
  }

  function paint() {
    if (!host.isConnected) return;
    const f = document.activeElement;
    const key = f && host.contains(f) ? (f.dataset.anCount ? `[data-an-count="${f.dataset.anCount}"]` : f.hasAttribute('data-an-search') ? '[data-an-search]' : null) : null;
    const caret = key && f.type !== 'number' ? [f.selectionStart, f.selectionEnd] : null;
    host.innerHTML = `<div class="an-panel">${stockHTML()}<section class="an-card">${resultsHTML()}</section>${S.notice ? `<p class="up-notice" role="status">${esc(S.notice)}</p>` : ''}</div>`;
    const g = key && host.querySelector(key);
    if (g) { g.focus({ preventScroll: true }); if (caret) try { g.setSelectionRange(caret[0], caret[1]); } catch { /* no caret */ } }
  }

  function setCount(e, v) { S.stock = { ...S.stock, [e]: A.clampCount(v) }; S.confirmReset = false; persist(); paint(); }
  function addChip(word, kind) {
    const f = { must: S.filter.must.filter((w) => w !== word), any: S.filter.any.filter((w) => w !== word), exclude: S.filter.exclude.filter((w) => w !== word) };
    f[kind] = [...f[kind], word];
    S.filter = f; S.shown = PAGE; paint();
  }

  host.onclick = async (ev) => {
    const b = ev.target.closest('[data-an]');
    if (!b || b.disabled) return;
    const id = Number(b.dataset.id);
    switch (b.dataset.an) {
      case 'step': setCount(b.dataset.e, S.stock[b.dataset.e] + Number(b.dataset.d)); return;
      case 'reset':
        if (!S.confirmReset) { S.confirmReset = true; paint(); setTimeout(() => { if (S.confirmReset) { S.confirmReset = false; paint(); } }, 3000); return; }
        S.stock = A.normalizeStock({}); S.confirmReset = false; persist(); break;
      case 'sort': S.desc = b.dataset.v === 'desc'; S.shown = PAGE; persist(); break;
      case 'mode': S.mode = b.dataset.v; break;
      case 'chip': addChip(b.dataset.w, S.mode); return;
      case 'unchip': S.filter = { ...S.filter, [b.dataset.k]: S.filter[b.dataset.k].filter((w) => w !== b.dataset.w) }; break;
      case 'clear': S.filter = { must: [], any: [], exclude: [] }; break;
      case 'allchips': S.allChips = true; break;
      case 'more': S.shown += PAGE; break;
      case 'hide': S.hidden.add(id); persist(); break;
      case 'unhide': S.hidden.clear(); persist(); break;
      case 'copy': {
        const a = S.list?.find((x) => x.id === id);
        const text = a && A.anointSearch(a.name);
        if (!text) return flash(t('anoints.searchFailed'));
        if (await copyText(text, toast)) flash(t('anoints.copied', { name: a.name }));
        return;
      }
      default: return;
    }
    paint();
  };
  host.oncontextmenu = (ev) => {
    const b = ev.target.closest('[data-an="chip"]');
    if (!b) return;
    ev.preventDefault();
    addChip(b.dataset.w, 'exclude');
  };
  host.onchange = (ev) => {
    const el = ev.target;
    if (el.dataset.anCount) setCount(el.dataset.anCount, el.value);
    else if (el.dataset.anOpt === 'reforge') { S.reforge = el.checked; S.shown = PAGE; persist(); paint(); }
  };
  host.oninput = (ev) => {
    if (!ev.target.hasAttribute('data-an-search')) return;
    S.search = ev.target.value; S.shown = PAGE; paint();
  };
  host.onwheel = (ev) => {
    const el = ev.target.closest?.('[data-an-count]');
    if (!el || document.activeElement !== el) return;
    ev.preventDefault();
    setCount(el.dataset.anCount, S.stock[el.dataset.anCount] + (ev.deltaY < 0 ? 1 : -1));
  };
  // the omnikey over an emotion stack (item popup window) writes the same key
  if (!mountAnoints.listening) {
    mountAnoints.listening = true;
    window.addEventListener('storage', (e) => {
      if (e.key !== 'gde.anoints.v1') return;
      const v = load('anoints.v1', {});
      S.stock = A.normalizeStock(v.stock);
      mountAnoints.repaint?.();
    });
  }
  mountAnoints.repaint = paint;
  paint();
  if (S.list === null) loadList();
}
