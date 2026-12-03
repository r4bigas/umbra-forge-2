// Builds prontas tab: library of content creator builds (search, class, ascendancy, purpose, language, favourites) and a
// details page with the creator's links. Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/builds). The app does
// not make these builds: it shows them and opens the creator's guide in the system browser (native open_url, whose
// allowlist has only the guide sites of the catalog). Catalog: assets/gde/builds.json (from GdE's content/ folder).
import { load, save } from './store.js';
import { gi } from './icons.js';
import { t, uiLang, gameName, localize } from '../i18n.js';
import { native } from '../native.js';
import { parseCatalog, filterBuilds, PURPOSES, LANGS } from './builds-core.js';
import { REPO } from '../help.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CLASS_ICON = { Ranger: 'target', Warrior: 'swords', Witch: 'spark', Sorceress: 'bolt', Mercenary: 'shield', Monk: 'dumbbell', Huntress: 'hood', Druid: 'drop' };
// brand logos (simple-icons, CC0; GdE shared/brand-paths.ts)
const YT = 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z';
const TW = 'M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z';
const brand = (d, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;

let catalog = { creators: [], builds: [] };
let loaded = false;
let loading = null;
let favs = (load('builds.v1', []) ?? []).filter((x) => typeof x === 'string');
const S = { query: '', cls: '', asc: '', purpose: '', lang: '', onlyFavs: favs.length > 0, open: null };
let root = null;
let toast = null;

/** Catalog in the interface language: with English, summary, difficulty and link labels come from the *En fields. */
const builds = () => (uiLang() !== 'en' ? catalog.builds : catalog.builds.map((b) => ({ ...b, summary: b.summaryEn ?? b.summary, difficulty: b.difficultyEn ?? b.difficulty, links: b.links.map((l) => ({ ...l, label: l.labelEn ?? l.label })) })));
const creator = (id) => catalog.creators.find((c) => c.id === id);
const gn = (n) => (n ? gameName(n, 'classes') : '');
const loc = (s) => esc(localize(s ?? ''));
const isFav = (id) => favs.includes(id);
const classIcon = (c) => CLASS_ICON[c] ?? 'swords';
const art = (b, size) => (b.image ? `<img src="../assets/gde/${esc(b.image)}" alt="" loading="lazy" draggable="false">` : gi(classIcon(b.class), size, 1));

function ensure() {
  if (loaded || loading) return;
  loading = fetch('../assets/gde/builds.json').then((r) => r.json()).then((j) => { catalog = parseCatalog(j); })
    .catch(() => { catalog = { creators: [], builds: [] }; })
    .finally(() => { loaded = true; loading = null; paint(); });
}

function openLink(u) {
  if (!u) return;
  if (native.full()) native.call('open_url', { url: u }).catch(() => toast?.(t('builds.x.linkFail'), false, true));
  else window.open(u, '_blank', 'noopener,noreferrer');
}

function toggleFav(id) {
  favs = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id];
  save('builds.v1', favs);
}

const tags = (b) => `<div class="bd-tags">${b.purposes.map((p) => `<span class="bd-tag ${p}">${esc(t('builds.p.' + p))}</span>`).join('')}${b.languages.map((l) => `<span class="bd-tag lang">${gi('globe', 12)} ${esc(t('builds.l.' + l))}</span>`).join('')}</div>`;
const clsLine = (b) => `${esc(gn(b.class))}${b.ascendancy ? ` · ${esc(gn(b.ascendancy))}` : ''}`;

function libraryView() {
  const all = builds();
  const classes = [...new Set(all.map((b) => b.class))].sort();
  const ascs = S.cls ? [...new Set(all.filter((b) => b.class === S.cls).map((b) => b.ascendancy).filter(Boolean))].sort() : [];
  const list = filterBuilds(all, { ...S, favs }, (id) => creator(id)?.name ?? '');
  const has = !!(S.query.trim() || S.cls || S.asc || S.purpose || S.lang || S.onlyFavs);
  const chip = (on, act, v, body, small = false) => `<button type="button" class="bd-chip${small ? ' small' : ''}${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}">${body}</button>`;
  const cards = list.map((b) => {
    const c = creator(b.creator);
    return `<div class="bd-card" role="button" tabindex="0" data-act="open" data-v="${esc(b.id)}">
      <div class="bd-art" aria-hidden="true">${art(b, 72)}</div>
      <div class="bd-info">
        <div class="bd-meta"><span class="cl">${clsLine(b)}</span><button type="button" class="bd-star${isFav(b.id) ? ' on' : ''}" data-act="fav" data-v="${esc(b.id)}" title="${esc(t(isFav(b.id) ? 'builds.delFav' : 'builds.addFav'))}">${gi('star', 18)}</button></div>
        <h3>${esc(b.name)}</h3><p>${loc(b.summary)}</p>${tags(b)}
        <div class="bd-by"><span class="who">${gi('hood', 16)} ${esc(c?.name ?? '—')}</span><span class="soc">
          ${c?.youtube ? `<button type="button" class="yt" title="YouTube" data-act="link" data-v="${esc(c.youtube)}">${brand(YT)}</button>` : ''}
          ${c?.twitch ? `<button type="button" class="tw" title="Twitch" data-act="link" data-v="${esc(c.twitch)}">${brand(TW)}</button>` : ''}</span></div>
        <span class="bd-go">${esc(t('builds.view'))} →</span>
      </div></div>`;
  }).join('');
  const empty = !loaded ? 'builds.loading' : S.onlyFavs && !favs.length ? 'builds.emptyFavs' : 'builds.empty';
  return `<div class="bd-search">${gi('search', 20)}<input type="search" data-in="query" value="${esc(S.query)}" placeholder="${esc(t('builds.search'))}"></div>
    <div class="bd-filters">
      <div class="bd-row">${chip(S.onlyFavs, 'favs', '', `${gi('star', 16)} ${esc(t('builds.favs'))} <em>${favs.length}</em>`)}${chip(!S.onlyFavs && !S.cls, 'cls', '', `${gi('layers', 16)} ${esc(t('builds.allClasses'))}`)}${classes.map((c) => chip(!S.onlyFavs && S.cls === c, 'cls', c, `${gi(classIcon(c), 16)} ${esc(gn(c))}`)).join('')}</div>
      ${ascs.length > 1 ? `<div class="bd-row">${ascs.map((a) => chip(S.asc === a, 'asc', a, esc(gn(a)), true)).join('')}</div>` : ''}
      <div class="bd-row between"><div class="bd-row">${PURPOSES.map((p) => chip(S.purpose === p, 'purpose', p, esc(t('builds.p.' + p)), true)).join('')}<span class="bd-sep" aria-hidden="true"></span>
        ${LANGS.map((l) => chip(S.lang === l, 'lang', l, `${gi('globe', 14)} ${esc(t('builds.l.' + l))}`, true)).join('')}
        ${has ? `<button type="button" class="bd-chip small clear" data-act="clear">${esc(t('builds.clear'))}</button>` : ''}</div>
        <span class="bd-count">${esc(t('builds.count', { n: list.length }))}</span></div>
    </div>
    <div class="bd-grid">${cards || `<p class="bd-empty">${esc(t(empty))}</p>`}</div>`;
}

function detailView(b) {
  const c = creator(b.creator);
  const facts = [['playstyle', b.playstyle, ''], ['damage', b.damage, 'blue'], ['investment', b.investment, 'green'], ['difficulty', b.difficulty, '']].filter((f) => f[1]);
  const icon = { current: 'check', waiting: 'timer', old: 'folder' }[b.status];
  const linkIcon = (type) => (type === 'video' ? brand(YT, 16) : gi(type === 'pob' ? 'branch' : 'route', 16));
  return `<div class="bd-rtop"><button type="button" class="btn ghost" data-act="back">${gi('arrowLeft', 16)} ${esc(t('builds.back'))}</button>
      <button type="button" class="btn ghost bd-fav${isFav(b.id) ? ' on' : ''}" data-act="fav" data-v="${esc(b.id)}">${gi('star', 16)} ${esc(t(isFav(b.id) ? 'builds.delFav' : 'builds.addFav'))}</button></div>
    <div class="bd-detail"><div class="bd-dart" aria-hidden="true">${art(b, 96)}</div>
      <div class="bd-dinfo"><span class="cl">${clsLine(b)}</span><h2>${esc(b.name)}</h2>${tags(b)}<p class="lead">${loc(b.summary)}</p>
        ${!b.status && b.league ? `<p class="bd-status ver">${gi('info', 16)} ${esc(t('builds.forVersion', { v: b.league }))}</p>` : ''}
        ${b.status ? `<p class="bd-status ${b.status}">${gi(icon, 16)} ${esc(t('builds.s.' + b.status))}${b.league ? ` · ${esc(b.league)}` : ''}</p>` : ''}
        ${facts.length ? `<div class="bd-facts">${facts.map(([k, v, cls]) => `<div><small>${esc(t('builds.f.' + k))}</small><b class="${cls}">${loc(v)}</b></div>`).join('')}</div>` : ''}
      </div></div>
    <h3 class="bd-sec">${esc(t('builds.links'))}</h3>
    ${b.links.length ? `<div class="bd-links">${b.links.map((l) => `<button type="button" data-act="link" data-v="${esc(l.url)}">${linkIcon(l.type)}<span>${esc(t('builds.t.' + l.type))}${l.label ? ` · ${esc(l.label)}` : ''} ↗</span></button>`).join('')}</div>` : `<p class="muted">${esc(t('builds.noLinks'))}</p>`}
    ${c ? `<div class="bd-creator"><div><small>${esc(t('builds.by'))}</small><b>${esc(c.name)}</b></div><div class="bd-csoc">
      ${c.youtube ? `<button type="button" class="btn ghost yt" data-act="link" data-v="${esc(c.youtube)}">${brand(YT, 16)} YouTube</button>` : ''}
      ${c.twitch ? `<button type="button" class="btn ghost tw" data-act="link" data-v="${esc(c.twitch)}">${brand(TW, 16)} Twitch</button>` : ''}
      ${c.mobalytics ? `<button type="button" class="btn ghost" data-act="link" data-v="${esc(c.mobalytics)}">${gi('route', 16)} Mobalytics</button>` : ''}
      ${c.maxroll ? `<button type="button" class="btn ghost" data-act="link" data-v="${esc(c.maxroll)}">${gi('route', 16)} Maxroll</button>` : ''}
    </div></div>` : ''}
    <h3 class="bd-sec">${esc(t('builds.x.importH'))}</h3>
    <div class="bd-import"><p>${esc(t(b.pob ? 'builds.x.importDCode' : 'builds.x.importD'))}</p>
      <button type="button" class="btn primary" data-action="import" data-build="${esc(b.id)}">${gi('download', 16)} ${esc(t('builds.x.import'))}</button></div>
    <p class="bd-note">${esc(t('builds.x.note'))}</p>
    <button type="button" class="btn ghost bd-suggest" data-act="suggest" data-v="${esc(b.id)}" title="${esc(t('builds.x.suggestTip'))}">${gi('chat', 16)} ${esc(t('builds.x.fix'))} ↗</button>`;
}

// What the planner's import dialog needs to bring a ready build in (main.js openImport): its name, its PoB code when the
// catalog ships one, and the creator guides where the player copies the code (opened in the system browser).
export function importContext(id) {
  const b = builds().find((x) => x.id === id);
  if (!b) return null;
  return { name: b.name, code: b.pob ?? '', guides: b.links.filter((l) => l.type !== 'video').map((l) => ({ label: `${t('builds.t.' + l.type)}${l.label ? ` · ${l.label}` : ''}`, url: l.url })) };
}

// Suggestions go to THIS project's GitHub issues (never the Guia do Exilado's): a new build, or a fix for one.
function suggest(id) {
  const b = id && builds().find((x) => x.id === id);
  openLink(`${REPO}/issues/new?title=${encodeURIComponent(b ? t('builds.x.issueFix', { name: b.name }) : t('builds.x.issueNew'))}`);
}

function paint() {
  if (!root) return;
  const a = document.activeElement;
  const focus = a && root.contains(a) && a.dataset?.in ? [a.selectionStart, a.selectionEnd] : null;
  const b = S.open && builds().find((x) => x.id === S.open);
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${esc(t('builds.x.eyebrow'))}</span><h2>${esc(t('nav.builds'))}</h2></div>
      ${b ? '' : `<button type="button" class="btn ghost" data-act="suggest" data-v="" title="${esc(t('builds.x.suggestTip'))}">${gi('chat', 16)} ${esc(t('builds.x.suggest'))} ↗</button>`}</div>
    <div class="bd">${b ? detailView(b) : libraryView()}</div>`;
  if (focus) { const el = root.querySelector('[data-in="query"]'); el?.focus(); try { el?.setSelectionRange(...focus); } catch { /* */ } }
}

function onClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || !root.contains(el)) return;
  const { act, v } = el.dataset;
  switch (act) {
    case 'favs': S.onlyFavs = !S.onlyFavs; S.cls = ''; S.asc = ''; break;
    case 'cls': S.onlyFavs = false; S.cls = v && S.cls === v ? '' : v; S.asc = ''; break;
    case 'asc': S.asc = S.asc === v ? '' : v; break;
    case 'purpose': S.purpose = S.purpose === v ? '' : v; break;
    case 'lang': S.lang = S.lang === v ? '' : v; break;
    case 'clear': Object.assign(S, { query: '', cls: '', asc: '', purpose: '', lang: '', onlyFavs: false }); break;
    case 'open': S.open = v; root.scrollTop = 0; root.closest('.content, main')?.scrollTo?.({ top: 0 }); break;
    case 'back': S.open = null; break;
    case 'fav': e.stopPropagation(); toggleFav(v); break;
    case 'link': e.stopPropagation(); openLink(v); return;
    case 'suggest': suggest(v); return;
    default: return;
  }
  paint();
}

export function renderBuilds(el, c) {
  root = el;
  toast = c?.toast;
  el.onclick = onClick;
  el.oninput = (e) => { if (e.target.dataset?.in === 'query') { S.query = e.target.value; paint(); } };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.classList?.contains('bd-card')) { S.open = e.target.dataset.v; paint(); } };
  ensure();
  paint();
}

