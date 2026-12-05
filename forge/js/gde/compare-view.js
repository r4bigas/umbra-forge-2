// PoB2 item comparison card ("Comparador PoB2"), shared by the in-game window (overlay/price.js, compare hotkey) and
// the Tools tab (views.js). Ported from Guia do Exilado 0.7.0 (MIT: renderer/src/web/compare/compare-result.component.*
// and compare-overlay.component.*). The engine compares the item against the build open in the Planner
// (app/engine/api.lua compare_item); the verdict and the texts come from compare-core.js.
import { engine } from '../engine.js';
import { isPtItemText } from './item-lang.js';
import { toEnglishAsync } from './client-lang.js';
import { load, save } from './store.js';
import {
  GROUP_ORDER, VERDICT_TONE, compactRows, errorCode, evaluateAll, headlineRow, isChanged, isResLow, itemTitle,
  rowDelta, rowGroup, rowLabel, rowTone, rowValues, slotLabel, stripBase, summaryText, warningText,
} from './compare-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const CONTEXTS = ['build', 'map', 'boss'];

/** State of one comparison card; `mode` 'overlay' (short card, "full comparison") or 'panel' (Tools: full table). */
export function createCompare(mode) {
  return { mode, status: 'idle', raw: '', ctx: CONTEXTS.includes(load('compare.ctx', 'build')) ? load('compare.ctx', 'build') : 'build', res: null, evals: [], selected: '', expanded: !!load('compare.expanded', false), error: '', run: 0 };
}

/**
 * Compares an item text (English, or Portuguese with the automatic translation) against the open build.
 * `native` is the overlay/main bridge (for the translation lists); `onChange` repaints.
 */
export async function runCompare(st, raw, { native, onChange }) {
  const run = ++st.run;
  if (raw !== undefined) st.raw = raw;
  st.status = 'loading'; st.error = ''; onChange();
  try {
    if (!engine) throw new Error('COMPARE:NO_ENGINE');
    let text = st.raw.replace(/\r/g, '');
    if (isPtItemText(text)) {
      const r = await toEnglishAsync(text, native);
      if (r.error) throw new Error('COMPARE:ITEM_PARSE_FAILED');
      text = r.text;
    }
    // a copied item ("Item Class:") or PoB's own text of a trade listing ("Rarity:", Buscar upgrade > Testar)
    if (!/^\s*(Item Class|Rarity):/.test(text)) throw new Error('COMPARE:ITEM_PARSE_FAILED');
    const res = await engine.call('compare_item', { raw: text, context: st.ctx });
    if (run !== st.run) return;
    st.res = res;
    st.evals = evaluateAll(res);
    if (!st.evals.some((e) => e.slot === st.selected)) st.selected = st.evals[0]?.slot ?? '';
    st.status = 'ready';
  } catch (e) {
    if (run !== st.run) return;
    st.status = 'error';
    st.error = errorCode(e);
    st.detail = st.error === 'generic' ? String(e?.message ?? e).slice(0, 300) : '';
  }
  onChange();
}

/** A click inside the card. Returns 'paint', 'rerun' or '' (not a comparison control). */
export function compareClick(st, target) {
  const b = target.closest('[data-cmp]');
  if (!b || b.disabled) return '';
  switch (b.dataset.cmp) {
    case 'slot': st.selected = b.dataset.v; return 'paint';
    case 'more': st.expanded = !st.expanded; save('compare.expanded', st.expanded); return 'paint';
    case 'ctx':
      if (b.dataset.v === st.ctx || !CONTEXTS.includes(b.dataset.v)) return '';
      st.ctx = b.dataset.v; save('compare.ctx', st.ctx);
      return st.raw ? 'rerun' : 'paint';
    default: return '';
  }
}

/** Build / Map / Boss switch (enemy configuration used only for this comparison). */
export function contextSwitch(st, t) {
  return `<div class="cmp-ctx" role="group" title="${esc(t('compare.ctxHint'))}">${CONTEXTS.map((c) => `<button type="button" class="${c === st.ctx ? 'on' : ''}" data-cmp="ctx" data-v="${c}"${st.status === 'loading' ? ' disabled' : ''}>${esc(t('compare.ctx.' + c))}</button>`).join('')}</div>`;
}

function rowView(t, locale, row) {
  const v = rowValues(row, locale);
  return { key: row.key, label: rowLabel(t, row), cur: v.cur, cand: v.cand, delta: rowDelta(row, locale), tone: rowTone(row) };
}

/** The card body for the current state. */
export function compareHTML(st, t, locale) {
  if (st.status === 'idle') return '';
  if (st.status === 'loading') return `<div class="cmp-state"><span class="cmp-spin"></span><p>${esc(t('compare.loading'))}</p></div>`;
  if (st.status === 'error') {
    const code = st.error;
    const known = ['NO_BUILD', 'NO_SLOT', 'ITEM_PARSE_FAILED', 'NO_ENGINE'].includes(code);
    return `<div class="cmp-state ${code === 'NO_BUILD' ? 'warn' : 'bad'}"><b>${esc(t(known ? `compare.err.${code}.title` : 'compare.err.generic.title'))}</b>
      <p>${esc(known ? t(`compare.err.${code}.body`) : st.detail || '')}</p></div>`;
  }
  const panel = st.mode === 'panel';
  const ev = st.evals.find((e) => e.slot === st.selected) ?? st.evals[0];
  if (!ev) return '';
  const { name, base } = itemTitle(st.res.item);
  const rarity = 'r-' + String(st.res.item?.rarity || 'normal').toLowerCase();
  const replacing = ev.equipped?.name ? stripBase(ev.equipped.name, ev.equipped.base || '') : t('compare.emptySlot');
  const verdictKey = 'compare.verdict.' + String(ev.verdict || '').toUpperCase();
  const verdict = t(verdictKey) !== verdictKey ? t(verdictKey) : ev.verdict;
  const tone = VERDICT_TONE[ev.verdict] ?? 'mid';
  const score = typeof ev.score === 'number' && Number.isFinite(ev.score) ? t('compare.score', { n: Math.round(ev.score) }) : '';
  const head = headlineRow(ev.rows);
  const hv = head && isChanged(head) ? { label: rowLabel(t, head), delta: rowDelta(head, locale), tone: rowTone(head) } : null;
  const views = (rows) => rows.map((r) => rowView(t, locale, r));
  const summary = summaryText(t, ev.rows);
  const out = [];
  if (!panel) out.push(`<header class="cmp-ihead"><div class="cmp-iname ${rarity}">${esc(name)}</div>${base ? `<div class="cmp-ibase">${esc(base)}</div>` : ''}<div class="cmp-irepl">${esc(t('compare.replacing', { item: replacing }))}</div></header>`);
  if (st.evals.length > 1) {
    out.push(`<div class="cmp-slots">${st.evals.map((s, i) => `<button type="button" class="cmp-slot${s.slot === ev.slot ? ' on' : ''}" data-cmp="slot" data-v="${esc(s.slot)}">${i === 0 ? `<span class="star" title="${esc(t('compare.bestSlot'))}">★</span>` : ''}${esc(slotLabel(t, s.label))}</button>`).join('')}</div>`);
  }
  out.push(`<section class="cmp-verdict tone-${tone}"><div class="v-main"><div class="v-title">${esc(verdict)}${score ? ` <span class="v-score">${esc(score)}</span>` : ''}</div>
    ${panel ? `<div class="v-item"><span class="${rarity}">${esc(name)}</span>${base ? `<span class="v-base"> · ${esc(base)}</span>` : ''}</div><div class="v-sub">${esc(t('compare.replacing', { item: replacing }))}</div>`
    : `<div class="v-sub">${esc(hv?.label ?? t('compare.sameAsEquipped'))}</div>`}</div>
    ${hv ? `<div class="v-num n-${hv.tone}"><b>${esc(hv.delta)}</b>${panel ? `<small>${esc(hv.label)}</small>` : ''}</div>` : ''}</section>`);
  if (ev.error) out.push(`<p class="cmp-warn crit">${esc(ev.error)}</p>`);
  if (ev.warnings.length) out.push(`<div class="cmp-warns">${ev.warnings.map((w) => `<p class="cmp-warn${w.severity === 'critical' ? ' crit' : ''}">${esc(warningText(t, w))}</p>`).join('')}</div>`);
  const all = views(GROUP_ORDER.flatMap((g) => ev.rows.filter((r) => rowGroup(r.key) === g)));
  if (panel) {
    if (all.length) {
      out.push(`<table class="cmp-tbl wide"><thead><tr><th>${esc(t('compare.col.stat'))}</th><th class="num">${esc(t('compare.col.cur'))}</th><th class="num">${esc(t('compare.col.new'))}</th><th class="num">${esc(t('compare.col.diff'))}</th></tr></thead><tbody>
        ${all.map((r) => `<tr class="t-${r.tone}"><td>${esc(r.label)}</td><td class="num dim">${esc(r.cur)}</td><td class="num">${esc(r.cand)}</td><td class="num delta">${esc(r.delta)}</td></tr>`).join('')}</tbody></table>`);
    }
    if (summary) out.push(`<p class="cmp-summary">${esc(summary)}</p>`);
    return out.join('');
  }
  const short = views(compactRows(ev.rows, ev.slot));
  if (!st.expanded) {
    if (short.length) {
      out.push(`<table class="cmp-tbl"><thead><tr><th>${esc(t('compare.col.stat'))}</th><th class="num">${esc(t('compare.col.range'))}</th><th class="num">${esc(t('compare.col.diffShort'))}</th></tr></thead><tbody>
        ${short.map((r) => `<tr class="t-${r.tone}"><td>${esc(r.label)}</td><td class="num rng">${esc(r.cur)} <i>→</i> ${esc(r.cand)}</td><td class="num delta">${esc(r.delta)}</td></tr>`).join('')}</tbody></table>`);
    }
  } else {
    for (const g of GROUP_ORDER) {
      const rows = views(ev.rows.filter((r) => rowGroup(r.key) === g && !r.key.endsWith('_res')));
      if (!rows.length) continue;
      out.push(`<div class="cmp-grp"><h4>${esc(t('compare.group.' + g))}</h4>${rows.map((r) => `<div class="gr t-${r.tone}"><span class="gr-l">${esc(r.label)}</span><span class="gr-r">${esc(r.cur)} <i>→</i> ${esc(r.cand)}</span><span class="gr-d delta">${esc(r.delta)}</span></div>`).join('')}</div>`);
    }
    const res = resistTiles(t, locale, ev);
    if (res.length) out.push(`<div class="cmp-grp"><h4>${esc(t('compare.group.res'))}</h4><div class="cmp-res">${res.join('')}</div></div>`);
    if (summary) out.push(`<p class="cmp-summary">${esc(summary)}</p>`);
  }
  const more = all.length > short.length || (ev.resists ?? []).length > 0;
  if (more) out.push(`<button type="button" class="cmp-more${st.expanded ? ' open' : ''}" data-cmp="more" aria-expanded="${st.expanded}">${esc(t(st.expanded ? 'compare.less' : 'compare.more'))} <span class="chev">▾</span></button>`);
  return out.join('');
}

/** Resistance tiles of the open card: the value with the item and the change. */
function resistTiles(t, locale, ev) {
  return (ev.resists ?? []).map((row) => {
    const k = row.key;
    const diff = Math.round(row.cand) - Math.round(row.cur);
    const tone = diff > 0 ? 'pos' : diff < 0 ? 'neg' : 'neu';
    const low = isResLow(k, row.cand, row.cap ?? undefined);
    return `<div class="rt res-${k}${low ? ' low' : ''}"><span>${esc(t('compare.resShort.' + k))}</span><b>${Math.round(row.cand).toLocaleString(locale)}%</b>${diff ? `<small class="t-${tone}">${diff > 0 ? '+' : '−'}${Math.abs(diff)}</small>` : ''}</div>`;
  }).filter(Boolean);
}

// ---------------------------------------------------------------- Tools tab panel (paste an item, compare, read the table)
let panel = null;
/** Puts an item in the Tools panel and compares it when the panel mounts (Buscar upgrade > Testar). */
export function queueComparePanel(raw) {
  panel ??= createCompare('panel');
  panel.raw = raw;
  panel.queued = true;
}
/** Mounts the Tools tab's PoB2 comparison panel into `host` (state kept across tab switches). */
export function mountComparePanel(host, { t, locale, native }) {
  panel ??= createCompare('panel');
  const st = panel;
  const paint = () => {
    if (!host.isConnected) return;
    const out = host.querySelector('.cmp-out');
    if (out) { out.innerHTML = compareHTML(st, t, locale()); host.querySelector('.cmp-ctxbox').innerHTML = contextSwitch(st, t); host.querySelector('[data-cmp="run"]').disabled = st.status === 'loading'; return; }
    host.innerHTML = `<section class="cmp-panel"><h3>${esc(t('compare.tool.title'))}</h3>
      <p class="muted">${esc(t('compare.tool.desc'))}</p>
      <textarea class="cmp-raw" rows="8" spellcheck="false" placeholder="${esc(t('compare.tool.placeholder'))}">${esc(st.raw)}</textarea>
      <div class="cmp-bar"><button type="button" class="btn primary" data-cmp="run"${st.status === 'loading' ? ' disabled' : ''}>${esc(t('compare.tool.run'))}</button><span class="cmp-ctxbox">${contextSwitch(st, t)}</span></div>
      <div class="cmp pc-body cmp-out">${compareHTML(st, t, locale())}</div>
      <p class="muted small">${esc(t('compare.tool.credit'))}</p></section>`;
  };
  host.onclick = (e) => {
    if (e.target.closest('[data-cmp="run"]')) {
      const raw = host.querySelector('.cmp-raw').value;
      if (raw.trim()) runCompare(st, raw, { native, onChange: paint });
      return;
    }
    const r = compareClick(st, e.target);
    if (r === 'rerun') runCompare(st, host.querySelector('.cmp-raw').value, { native, onChange: paint });
    else if (r) paint();
  };
  host.oninput = (e) => { if (e.target.matches('.cmp-raw')) st.raw = e.target.value; };
  paint();
  if (st.queued) { st.queued = false; runCompare(st, st.raw, { native, onChange: paint }); }
}
