// Guias tab: guide library and reader with chapters (ported from Guia do Exilado: src/app/pages/guides, MIT).
// Content in guides-data.js (Craft básico, with the simulator) and guides-content.js (the other GdE 0.8.0 guides, pt
// and en, tools/gde_import_guides.mjs); list, routes and links in guides-core.js; craft simulator in workshop-core.js. Currency icons come from poe.ninja through
// Economia's cached fetch (engine host only), requested the first time the tab is opened; without the engine or
// the network the guides show neutral placeholders.
import { guidesFor, parseRoute, linkAllowed, codePattern } from './guides-core.js';
import { clientLang } from './client-lang.js';
import { copyText } from './clip.js';
import { native } from '../native.js';
import * as W from './workshop-core.js';
import * as E from './econ-core.js';
import { getJson } from './economy.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { t, term, uiLang } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ASSETS = '../assets/gde/';
// rarities are game terms (Portuguese only in mode 'pt'). Guide text follows the UI language (GdE 0.8.0 ships pt and
// en); Craft básico, its decision tree and the simulator's log stay in GdE's pt-BR in every mode.
const RARITY = new Proxy({}, { get: (_o, k) => term('rarity.' + String(k)) });

// Module state survives tab switches (renderGuides runs on every visit).
const S = { openId: null, chapter: 0, progress: load('guides.v1', {}), ws: W.newItem(), icons: {}, iconsStarted: false, copied: '' };
let root = null; let ctx = null;

const list = () => guidesFor(uiLang(), t('guides.about'));
const guide = () => list().find((g) => g.id === S.openId) ?? null;
/** GdE category and level ids as labels; the app's own guide already has display text. */
const label = (kind, v) => { const k = `guides.${kind}.${String(v).toLowerCase()}`; const s = t(k); return s === k ? String(v) : s; };
const num = (i) => String(i + 1).padStart(2, '0');
/** "text **bold** text" with each piece escaped. */
const segs = (text, tag = 'b') => String(text).split('**').map((s, i) => (i % 2 ? `<${tag}>${esc(s)}</${tag}>` : esc(s))).join('');
const icon = (name) => S.icons[String(name).toLowerCase()] ?? '';
const curImg = (name, size) => {
  const src = icon(name);
  return src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="gd-ph">${gi('hammer', size, 1.4)}</span>`;
};

/** Currency icons by English name, from the Currency, Essences and Runes overviews (GdE guide-icons.service). */
async function loadIcons() {
  if (S.iconsStarted || !ctx.engine) return;
  S.iconsStarted = true;
  try {
    const st = await getJson(E.leaguesUrl());
    const { league } = E.pickLeague(st.economyLeagues, load('econ.league', ''));
    const out = {};
    await Promise.all(['Currency', 'Essences', 'Runes'].map(async (k) => {
      try {
        for (const r of E.parseOverview(k, await getJson(E.overviewUrl(league, k))).rows) if (r.icon) out[r.name.toLowerCase()] = r.icon;
      } catch { /* this category stays without icons */ }
    }));
    S.icons = out;
    paint();
  } catch { /* no icons: placeholders stay */ }
}

// ---------------------------------------------------------------- library
function library() {
  return `<div class="gd-lib">${list().map((g) => `<button type="button" class="gd-card" data-act="open" data-id="${esc(g.id)}">
      <div class="gd-art" aria-hidden="true">${g.cover ? `<img src="${esc(ASSETS + g.cover)}" alt="" loading="lazy">` : gi('hammer', 84, 1.1)}</div>
      <div class="gd-info"><span class="gd-cat">${esc(label('cat', g.category))} · ${esc(label('lvl', g.level))}</span><h3>${esc(g.title)}</h3><p>${esc(g.desc)}</p>
        ${g.creator ? `<span class="gd-by">${esc(t('guides.by', { name: g.creator }))}</span>` : ''}
        <div class="gd-foot"><span class="gd-min">${gi('timer', 17)} ${g.readMin} ${t('guides.readMin')}</span><span class="gd-read">${t('guides.read')} →</span></div></div>
    </button>`).join('')}</div>
    <p class="gd-note">${gi('book', 20)} ${t('guides.more')}</p>${uiLang() === 'en' ? `<p class="gd-note">${t('guides.x.guideContentIsIn')}</p>` : ''}`;
}

// ---------------------------------------------------------------- reader blocks
const itemCard = (c) => `<div class="gd-item ${c.rarity}"><b>${esc(c.name)}</b>
    <div class="gd-mods">${c.mods.length ? c.mods.map((m) => `<span>${esc(m)}</span>`).join('') : `<span class="none">${esc(c.empty)}</span>`}</div>
    <small>${RARITY[c.rarity]}</small></div>`;

function decisionTree() {
  return `<div class="gd-tree" role="img" aria-label="Árvore de decisão do craft básico">
    <div class="gd-node n"><b>Item normal</b><span>0 modificadores</span></div>
    <div class="gd-edge"><span>Transmutation</span></div>
    <div class="gd-node m"><b>Item mágico</b><span>1 modificador</span></div>
    <div class="gd-edge"><span>Augmentation</span></div>
    <div class="gd-node m"><b>Item mágico</b><span>2 modificadores</span></div>
    <div class="gd-edge short"></div>
    <div class="gd-ask"><span>Os modificadores servem para a build?</span></div>
    <div class="gd-branches">
      <div class="gd-col yes"><em>SIM</em>
        <div class="gd-node ok"><b>Regal Orb ou Essência</b><span>Preserva os modificadores existentes</span></div>
        <div class="gd-edge short"></div>
        <div class="gd-node r"><b>Item raro</b><span>3 modificadores</span></div></div>
      <div class="gd-col no"><em>NÃO</em>
        <div class="gd-node bad"><b>Orb of Alchemy</b><span>Rerrola para 4 modificadores aleatórios</span></div>
        <div class="gd-edge short"></div>
        <div class="gd-node r"><b>Item raro</b><span>4 modificadores</span></div></div>
    </div>
    <div class="gd-tfoot">Avalie o resultado antes de usar Exalted Orbs.</div></div>`;
}

function workshop() {
  const w = S.ws;
  const c = W.cap(w.rarity);
  return `<div class="gd-ws">
    <header><h3>${gi('hammer', 22, 1.7)} ${t('guides.ws.title')}</h3>
      <button type="button" class="gd-pill" data-act="ws-new">${gi('reset', 16)} ${t('guides.ws.new')}</button></header>
    <div class="gd-wsitem ${w.rarity}" aria-live="polite">
      <div class="gd-wsname">${esc(w.base)}</div>
      <div class="gd-wsmeta">${RARITY[w.rarity]} · ${w.mods.length} ${t('guides.ws.mods')}</div>
      <div class="gd-wsmods">${w.mods.length ? w.mods.map((m) => `<div class="gd-mod"><i title="${m.kind === 'prefix' ? t('guides.x.prefix') : t('guides.x.suffix')}">${m.kind === 'prefix' ? 'P' : 'S'}</i><span>${esc(m.text)}</span></div>`).join('') : `<div class="gd-mod none">${t('guides.ws.none')}</div>`}</div>
      <div class="gd-slots">${t('guides.ws.prefixes')} ${W.count(w.mods, 'prefix')}/${c.p} · ${t('guides.ws.suffixes')} ${W.count(w.mods, 'suffix')}/${c.s}</div>
    </div>
    <span class="gd-cap">${t('guides.ws.currencies')}</span>
    <div class="gd-orbs">${W.ORBS.map((o) => {
      const why = W.why(w, o.id);
      return `<button type="button" data-act="ws-use" data-id="${o.id}" ${why ? `disabled title="${esc(why)}"` : `title="${esc(o.name)}"`}>
        ${icon(o.name) ? `<img src="${esc(icon(o.name))}" alt="" referrerpolicy="no-referrer">` : '<i class="gd-ph"></i>'}
        <span>${esc(o.short)}</span><small>× ${w.used[o.id] || 0}</small></button>`;
    }).join('')}</div>
    <div class="gd-log"><b>${esc(w.log || t('guides.ws.hint'))}</b><span>${t('guides.ws.used')}: ${W.total(w.used)}</span></div>
  </div>`;
}

const hostOf = (url) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } };

function block(b) {
  switch (b.t) {
    case 'p': return `<p class="gd-para">${segs(b.text)}</p>`;
    case 'h': return `<h3 class="gd-sub">${esc(b.text)}</h3>`;
    case 'code': {
      const pat = codePattern(b, clientLang());
      return `<div class="gd-code"><span class="gd-cap">${esc(b.label)}</span>
        ${pat ? `<div class="gd-coderow"><code>${esc(pat)}</code><button type="button" class="gd-pill" data-act="copy" data-v="${esc(pat)}">${gi(S.copied === pat ? 'check' : 'copy', 16)} ${t(S.copied === pat ? 'guides.copied' : 'guides.copy')}</button></div>`
          : `<small class="warn">${t('guides.noPtPattern')}</small>`}
        ${b.note ? `<small>${esc(b.note)}</small>` : ''}</div>`;
    }
    case 'goto': return parseRoute(b.route) ? `<div class="gd-links"><button type="button" class="gd-pill" data-act="goto" data-v="${esc(b.route)}">${esc(b.label)} →</button></div>` : '';
    case 'rarity': return `<div class="gd-rarities">${b.items.map((r) => `<div class="gd-rar ${r.cls}"><b>${RARITY[r.cls]}</b><span>${esc(r.desc)}</span></div>`).join('')}</div>`;
    case 'cur': return `<div class="gd-curs">${b.items.map((it) => `<div class="gd-cur">${curImg(it.cur, 26)}<div><b>${esc(it.name)}</b><p>${segs(it.desc, 'strong')}</p></div></div>`).join('')}</div>`;
    case 'flow': return `<div class="gd-flow">${itemCard(b.before)}
        <div class="gd-mid">${curImg(b.cur, 26)}<span>${esc(b.cur)}</span><i aria-hidden="true">→</i></div>${itemCard(b.after)}</div>
      <p class="gd-flownote">${segs(b.note)}</p>`;
    case 'callout': return `<div class="gd-callout ${b.kind}">${segs(b.text)}</div>`;
    case 'table': return `<div class="gd-table" role="table"${b.head.length !== 2 ? ` style="--cols: 1.4fr repeat(${b.head.length - 1}, minmax(0, 1fr))"` : ''}><div class="gd-tr head" role="row">${b.head.map((h) => `<span role="columnheader">${segs(h)}</span>`).join('')}</div>
      ${b.rows.map((row) => `<div class="gd-tr" role="row">${row.map((c) => `<span role="cell">${segs(c)}</span>`).join('')}</div>`).join('')}</div>`;
    case 'tree': return decisionTree();
    case 'image': return `<figure class="gd-img"><img src="${esc(ASSETS + b.src)}" alt="${esc(b.alt)}" loading="lazy">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>`;
    case 'workshop': return workshop();
    // a video card (GdE 0.8.4): opens the video in the browser, only on an allowed site
    case 'video': return linkAllowed(b.url)
      ? `<button type="button" class="gd-video" data-act="link" data-v="${esc(b.url)}" title="${esc(b.url)}"><span class="th"><img src="${esc(ASSETS + b.thumb)}" alt="" loading="lazy"><span class="play" aria-hidden="true">▶</span></span><span class="in"><b>${esc(b.title)}</b>${b.meta ? `<span class="meta">${esc(b.meta)}</span>` : ''}<span class="cta">${esc(b.label)} ↗</span></span></button>`
      : `<span class="gd-pill off" title="${esc(t('guides.linkOff'))}">${esc(b.title)} · ${esc(hostOf(b.url))}</span>`;
    // sites outside the open_url allowlist are named, not opened (the native allowlist is never widened for a guide)
    case 'links': return `<div class="gd-links">${b.items.map((l) => (linkAllowed(l.url)
      ? `<button type="button" class="gd-pill" data-act="link" data-v="${esc(l.url)}" title="${esc(l.url)}">${esc(l.label)} ↗</button>`
      : `<span class="gd-pill off" title="${esc(t('guides.linkOff'))}">${esc(l.label)} · ${esc(hostOf(l.url))}</span>`)).join('')}</div>`;
  }
  return '';
}

function reader(g) {
  const c = g.chapters[S.chapter];
  const last = g.chapters.length - 1;
  return `<button type="button" class="gd-back" data-act="back">${gi('arrowLeft', 16)} ${t('guides.library')}</button>
    <h1 class="gd-title">${esc(g.title)}</h1>${g.creator ? `<p class="gd-by">${esc(t('guides.by', { name: g.creator }))}</p>` : ''}
    <div class="gd-reader">
      <nav class="gd-toc" aria-label="${t('guides.contents')}"><span class="gd-cap">${t('guides.contents')}</span>
        ${g.chapters.map((ch, i) => `<button type="button" data-act="go" data-i="${i}" ${i === S.chapter ? 'aria-current="true"' : ''}><i>${num(i)}</i> ${esc(ch.title)}</button>`).join('')}
      </nav>
      <article class="gd-chap"><h2>${esc(c.title)}</h2>${c.intro ? `<p class="gd-intro">${esc(c.intro)}</p>` : ''}
        ${c.blocks.map(block).join('')}
        <footer class="gd-pager">
          <button type="button" class="gd-pill" data-act="go" data-i="${S.chapter - 1}" ${S.chapter === 0 ? 'disabled' : ''}>← ${t('guides.prev')}</button>
          <button type="button" class="gd-pill" data-act="go" data-i="${S.chapter + 1}" ${S.chapter === last ? 'disabled' : ''}>${t('guides.next')} →</button>
        </footer></article>
    </div>`;
}

function paint() {
  if (!root) return;
  // keep keyboard focus on the same control across re-renders (the view is rebuilt from state)
  const a = document.activeElement;
  const focus = root.contains(a) && a.dataset.act ? `[data-act="${a.dataset.act}"]${a.dataset.id ? `[data-id="${a.dataset.id}"]` : ''}${a.dataset.i ? `[data-i="${a.dataset.i}"]` : ''}` : null;
  const top = root.scrollTop;
  const g = guide();
  root.innerHTML = g ? reader(g) : `<div class="ev-head"><div><span class="eyebrow">${t('guides.library')}</span><h2>${t('nav.guides')}</h2></div></div>${library()}`;
  root.scrollTop = top;
  if (focus) root.querySelector(focus)?.focus({ preventScroll: true });
}

function go(i) {
  const g = guide();
  if (!g || i < 0 || i >= g.chapters.length) return;
  S.chapter = i;
  S.progress[g.id] = i;
  save('guides.v1', S.progress); // reading position is a convenience: a failed write is not worth a toast
  paint();
  root.scrollTop = 0;
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, id, i } = b.dataset;
  if (act === 'open') {
    const g = list().find((x) => x.id === id);
    if (!g) return;
    S.openId = id;
    S.chapter = Math.min(S.progress[id] ?? 0, g.chapters.length - 1);
    paint();
    root.scrollTop = 0;
    root.querySelector('.gd-back')?.focus({ preventScroll: true });
  } else if (act === 'back') {
    S.openId = null;
    paint();
    root.scrollTop = 0;
    root.querySelector('.gd-card')?.focus({ preventScroll: true });
  } else if (act === 'go') go(Number(i));
  else if (act === 'ws-use') { S.ws = W.use(S.ws, id); paint(); }
  else if (act === 'copy') copyPattern(b.dataset.v);
  else if (act === 'goto') { const r = parseRoute(b.dataset.v); if (r) ctx?.goto?.(r); }
  else if (act === 'link') openLink(b.dataset.v);
  else if (act === 'ws-new') { S.ws = W.newItem(); paint(); }
}

async function copyPattern(text) {
  if (!(await copyText(text, ctx?.toast))) return;
  S.copied = text;
  paint();
  setTimeout(() => { if (S.copied === text) { S.copied = ''; paint(); } }, 1600);
}

function openLink(url) {
  if (!linkAllowed(url)) return;
  if (native.full()) native.call('open_url', { url }).catch(() => ctx?.toast?.(t('builds.x.linkFail'), false, true));
  else window.open(url, '_blank', 'noopener,noreferrer');
}

function onKey(e) {
  if (e.key === 'Escape' && S.openId) onClick({ target: root.querySelector('.gd-back') });
}

export function renderGuides(el, c) {
  root = el;
  ctx = c;
  el.onclick = onClick;
  el.onkeydown = onKey;
  paint();
  loadIcons();
}
