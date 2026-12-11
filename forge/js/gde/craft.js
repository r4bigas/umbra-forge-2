// Craft workbench (BETA), the Ferramentas tab's Craft entry. Ported from Guia do Exilado 0.6.6 (MIT:
// src/app/features/craft/craft.component.ts + .html + .scss): pick a material (currency, essence, bone, alloy, flux,
// rune or omen), its icon follows the mouse and a click on the item applies it, as in game. Shows the modifier pool with
// each family's chance, the origin of each modifier (essence, desecration, alloys, other sources), the history with undo
// and the spending at poe.ninja prices. Rules in craft-engine.js, data in craft-data.js (PoE2DB, all local).
// State lives at module level, so the workbench survives switching tabs. All simulated: nothing touches the game.
import * as E from './craft-engine.js';
import * as CD from './craft-data.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { copyText } from './clip.js';
import { t, term, gameName, getLang, locale } from '../i18n.js';
import { GAME_TERMS as MARK_TERMS } from '../i18n/game-markers.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DEFAULT_SLUG = 'Bows';
const MAX_HISTORY = 200;
const TIER_ORDER = { lesser: 0, normal: 1, greater: 2, perfect: 3, corrupted: 4, alloy: 5 };
const ADDS = ['transmute', 'augment', 'regal', 'alchemy', 'chaos', 'exalt'];

const S = {
  slug: DEFAULT_SLUG, data: null, loading: false, failed: false, started: false,
  baseName: '', ilvl: 82, item: null,
  matQuery: '', collapsed: new Set(load('craft.collapsed', [])),
  sel: null, omens: [], keepOmens: false, repeat: 1,
  history: [], used: {}, usedOpen: false,
  toast: null, flash: new Set(),
  side: 'all', query: '', open: new Set(), origin: 'base', revealing: null,
};
// per-class derived data
const C = { tm: new Map(), essence: [], alloy: [], bones: [], socket: [], all: [], byId: new Map() };

let root = null;
let toastTimer = null;
let groups = []; // groups of the last draw (data-gi index)
let hovKey = '';
let mx = -100;
let my = -100;

// ---------------------------------------------------------------- language and names
const lang = () => (getLang() === 'pt' ? 'pt' : 'en');
const shown = (name) => gameName(name, 'items');
const gt = (key) => { const g = MARK_TERMS[key]; return g ? (getLang() === 'pt' ? g.pt : g.en) : term(key); };
const rowText = (row) => (lang() === 'pt' && row.pt ? row.pt : row.en).replace(/\(([^)—]*)—([^)]*)\)/g, '$1–$2');
const socketText = (s) => (lang() === 'pt' && s.pt ? s.pt : s.en);
const lordName = (l) => (l ? l.charAt(0).toUpperCase() + l.slice(1) : '');
const fmt = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100).toLocaleString(locale());
const pct = (x) => (x * 100).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
const img = (src, cls = '') => (src ? `<img${cls ? ` class="${cls}"` : ''} src="${esc(src)}" alt="" draggable="false">` : '');
const matIcon = (m) => CD.iconAny([m.name, E.essenceType(m.name)]);

function tierLabel(m) {
  if (m.action === 'desecrate') return shown(m.name).split(' ')[0];
  return t('craft.tierName.' + m.tier);
}

// ---------------------------------------------------------------- data
function setData(d) {
  S.data = d;
  C.tm = E.tierMap(d);
  C.essence = E.essenceMaterials(d);
  C.alloy = E.alloyMaterials(d);
  C.bones = E.boneMaterials(d);
  C.socket = E.socketMaterials(d);
  C.all = [...E.CURRENCIES, ...C.essence, ...C.alloy, ...C.bones, ...E.FLUXES, ...C.socket];
  C.byId = new Map(C.all.map((m) => [m.id, m]));
}

async function start() {
  if (S.started) return;
  S.started = true;
  S.loading = true;
  draw();
  CD.loadIcons().then(draw);
  CD.loadPrices(draw);
  try { await CD.loadIndex(); } catch { /* the class list stays empty; the class file still loads */ }
  await pickClass(S.slug);
}

async function pickClass(slug) {
  S.loading = true;
  S.failed = false;
  draw();
  try {
    const d = await CD.loadClass(slug);
    S.slug = slug;
    setData(d);
    S.baseName = [...d.bases].sort((a, b) => b.lvl - a.lvl)[0]?.name ?? '';
    resetItem();
  } catch {
    S.failed = true;
  } finally {
    S.loading = false;
    draw();
  }
}

function resetItem() {
  const d = S.data;
  if (!d) return;
  const base = d.bases.find((b) => b.name === S.baseName) ?? d.bases[0];
  S.item = base ? { slug: d.slug, base, ilvl: S.ilvl, rarity: 'normal', mods: [], sockets: E.defaultSockets(d), socketed: [], cap: E.rareCap(d) } : null;
  S.history = [];
  S.used = {};
  S.sel = null;
  S.omens = [];
  S.toast = null;
  S.open = new Set();
  S.revealing = null;
}

// ---------------------------------------------------------------- materials
function group(list, keyOf) {
  const out = [];
  for (const m of list) {
    const key = keyOf(m);
    let g = out.find((x) => x.key === key);
    if (!g) out.push((g = { key, list: [] }));
    g.list.push(m);
  }
  for (const g of out) g.list.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier]);
  return out;
}

function groupsOf(tab) {
  switch (tab) {
    case 'currencies': return group(E.CURRENCIES, (m) => m.action);
    case 'essences': return group(C.essence, (m) => E.essenceType(m.name));
    case 'desecrate': return C.bones.length ? [{ key: 'bones', list: C.bones }] : [];
    case 'alloys': return group(C.alloy, (m) => m.name);
    case 'fluxes': return E.FLUXES.map((m) => ({ key: m.id, list: [m] }));
    case 'sockets': return group(C.socket, (m) => E.essenceType(m.name));
    default: return [];
  }
}

function tabs() {
  const d = S.data;
  const first = (names) => names.filter(Boolean);
  const out = [{ id: 'currencies', label: 'craft.currencies', icon: ['Chaos Orb'] }];
  out.push({ id: 'essences', label: 'craft.essences', icon: first([...C.essence.map((m) => m.name), 'Essence of Abrasion']) });
  out.push({ id: 'desecrate', label: 'craft.desecrate', icon: first([(C.bones[1] ?? C.bones[0])?.name, 'Preserved Rib']) });
  if (C.alloy.length) out.push({ id: 'alloys', label: 'craft.alloys', icon: [C.alloy[0].name] });
  out.push({ id: 'fluxes', label: 'craft.fluxes', icon: ['Blazing Flux'] });
  if (d && E.maxSockets(d) > 0 && C.socket.length) out.push({ id: 'sockets', label: 'craft.augments', icon: first([...C.socket.map((m) => m.name), 'Desert Rune']) });
  out.push({ id: 'omens', label: 'craft.omens', icon: ['Omen of Whittling'] });
  return out;
}

function sections() {
  const q = S.matQuery.trim().toLowerCase();
  const hit = (n) => !q || n.toLowerCase().includes(q) || shown(n).toLowerCase().includes(q);
  const out = [];
  for (const tb of tabs()) {
    if (tb.id === 'omens') {
      const omens = E.OMENS.filter((o) => hit(o.name));
      if (omens.length) out.push({ ...tb, groups: [], omens });
      continue;
    }
    const gs = groupsOf(tb.id).filter((g) => g.list.some((m) => hit(m.name)));
    if (gs.length) out.push({ ...tb, groups: gs, omens: [] });
  }
  return out;
}

function blockedMap() {
  const out = new Map();
  if (!S.item || !S.data) return out;
  for (const m of C.all) {
    const w = E.whyNot(S.item, S.data, m, []);
    if (w) out.set(m.id, t(w.key, w.params));
  }
  return out;
}

const isCollapsed = (id) => !S.matQuery.trim() && S.collapsed.has(id);

function desc(m) {
  switch (m.action) {
    case 'essence': {
      const key = m.tier === 'alloy' ? 'craft.desc.alloy' : m.tier === 'perfect' || m.tier === 'corrupted' ? 'craft.desc.essencePerfect' : 'craft.desc.essence';
      return t(key) + (m.row ? ' ' + rowText(m.row) : '');
    }
    case 'desecrate':
      return t(m.altered ? 'craft.desc.altered' : 'craft.desc.desecrate') + (m.maxIlvl ? ' ' + t('craft.maxIlvl', { n: m.maxIlvl }) : '');
    case 'flux': return t('craft.desc.' + m.id.replace(':', '.'));
    case 'socket': return t('craft.desc.socket') + ' ' + socketText(m.socket);
    default: return t('craft.desc.' + m.action);
  }
}

function priceOf(name) {
  const ex = CD.info1(name)?.ex;
  return ex == null ? t('craft.noPrice') : fmt(ex) + ' ex';
}

// ---------------------------------------------------------------- pool and origin lists
function pool() {
  const it = S.item;
  const d = S.data;
  if (!it || !d) return { groups: [], totalWeight: 0 };
  const m = S.sel;
  const adds = !m || ADDS.includes(m.action);
  let rarity = it.rarity;
  if (rarity === 'normal') rarity = m?.action === 'alchemy' ? 'rare' : 'magic';
  else if (rarity === 'magic' && m?.action === 'regal') rarity = 'rare';
  const side = adds && m && S.omens.length && S.omens.every((o) => o.actions.includes(m.action)) ? E.sideOf(S.omens) : undefined;
  return E.poolGroups(it, d, { minLvl: adds ? (m?.minLvl ?? 0) : 0, side, rarity });
}

const sideOk = (gen) => S.side === 'all' || gen === S.side;

function desecratedList() {
  const q = S.query.trim().toLowerCase();
  const m = new Map();
  for (const r of S.data.desecrated) {
    const k = r.fam + '|' + r.gen;
    const g = m.get(k) ?? { key: k, gen: r.gen, text: E.genericText(r, lang()), lords: [] };
    if (r.lord && !g.lords.includes(r.lord)) g.lords.push(r.lord);
    m.set(k, g);
  }
  return [...m.values()].filter((g) => sideOk(g.gen) && (!q || g.text.toLowerCase().includes(q))).sort((a, b) => a.gen - b.gen || a.text.localeCompare(b.text));
}

function originOf(mats) {
  const q = S.query.trim().toLowerCase();
  return group(mats, (m) => E.essenceType(m.name))
    .map((g) => ({ type: g.key, name: shown(g.list[0].name), icons: g.list.map((m) => m.name), rows: g.list.map((m) => ({ id: m.id, row: m.row, label: tierLabel(m) })) }))
    .filter((g) => (S.side === 'all' || g.rows.some((r) => r.row.gen === S.side)) && (!q || g.name.toLowerCase().includes(q) || g.rows.some((r) => rowText(r.row).toLowerCase().includes(q))));
}

function otherList() {
  const q = S.query.trim().toLowerCase();
  return (S.data.sources ?? []).map((s) => {
    const fams = new Map();
    for (const r of s.rows) {
      const k = r.fam + '|' + r.gen;
      if (!fams.has(k)) fams.set(k, { key: k, gen: r.gen, text: E.genericText(r, lang()) });
    }
    const rows = [...fams.values()].filter((g) => !q || g.text.toLowerCase().includes(q)).sort((a, b) => a.gen - b.gen || a.text.localeCompare(b.text));
    return { id: s.id, title: s.title[lang()] || s.title.en, rows };
  }).filter((s) => s.rows.length);
}

// ---------------------------------------------------------------- item card
function view() {
  const it = S.item;
  if (!it) return null;
  const l = lang();
  const toView = (m) => ({
    uid: m.uid, text: E.modText(m, l), tier: E.tierOf(C.tm, m.row), name: m.row.name ? m.row.name[l] : '',
    fractured: m.fractured, unrevealed: !!m.unrevealed, origin: m.src, lord: m.row.lord ?? '',
  });
  const pre = it.mods.filter((m) => m.row.gen === 1).map(toView);
  const suf = it.mods.filter((m) => m.row.gen === 2).map(toView);
  const maxPre = E.sideMax(it, 1);
  const maxSuf = E.sideMax(it, 2);
  const base = l === 'pt' ? it.base.pt : it.base.name;
  return {
    name: it.rarity === 'magic' ? [pre[0]?.name, base, suf[0]?.name].filter(Boolean).join(' ') : base,
    base, img: CD.baseImg(it.base.img), rarity: it.rarity,
    props: (l === 'pt' ? it.base.ptProps : it.base.props).filter((p) => !/Movement Speed/i.test(p)),
    req: it.base.req,
    implicit: (l === 'pt' ? it.base.ptImplicit : it.base.implicit).filter((x) => !/hidden/i.test(x)),
    pre, suf, maxPre, maxSuf,
    freePre: Math.max(0, maxPre - pre.length), freeSuf: Math.max(0, maxSuf - suf.length),
    slotsPre: Math.max(3, maxPre), slotsSuf: Math.max(3, maxSuf),
    ilvl: it.ilvl, corrupted: !!it.corrupted,
    sockets: Array.from({ length: it.sockets }, (_, i) => ({ i, rune: it.socketed[i] ?? null })),
  };
}

function usedList() {
  const names = new Map();
  for (const m of C.all) names.set(m.id, m.name);
  for (const o of E.OMENS) names.set(o.id, o.name);
  return Object.entries(S.used).map(([id, n]) => {
    const name = names.get(id) ?? id;
    const ex = CD.info1(name)?.ex ?? null;
    return { id, n, name, icon: CD.iconAny([name, E.essenceType(name)]), total: ex === null ? null : ex * n };
  }).sort((a, b) => b.n - a.n);
}

// ---------------------------------------------------------------- actions
function say(text, kind) {
  S.toast = { text, kind };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { S.toast = null; draw(); }, kind === 'err' ? 4500 : 6000);
}

function flashUids(ids) {
  S.flash = ids;
  setTimeout(() => {
    S.flash = new Set();
    root?.querySelectorAll('.cr-mod.flash').forEach((el) => el.classList.remove('flash'));
  }, 1400);
}

function pushHistory(item, label) {
  S.history = [...S.history.slice(-(MAX_HISTORY - 1)), { item, used: S.used, label }];
}

function choose(m) { S.sel = S.sel?.id === m.id ? null : m; }

function chooseOmen(o) {
  if (S.omens.some((x) => x.id === o.id)) { S.omens = S.omens.filter((x) => x.id !== o.id); return; }
  const side = o.effect === 'sinistral' || o.effect === 'dextral';
  S.omens = [...S.omens.filter((x) => x.actions.some((a) => o.actions.includes(a)) && !(side && (x.effect === 'sinistral' || x.effect === 'dextral'))), o];
}

function resultText(m, added, removed, rerolled) {
  const l = lang();
  const parts = [t('craft.applied', { name: shown(m.name) })];
  for (const x of removed) parts.push(t('craft.removed', { mod: E.modText(x, l) }));
  for (const x of added) parts.push(x.unrevealed ? t('craft.addedUnrevealed') : t('craft.added', { mod: E.modText(x, l) }));
  if (rerolled) parts.push(t('craft.rerolled'));
  if (m.action === 'fracture') parts.push(t('craft.fracturedMsg'));
  if (m.action === 'socket' && m.socket) parts.push(socketText(m.socket));
  return parts.join(' · ');
}

/** Click on the item with a material in hand (repeats `repeat` times; shift keeps the material). */
function applyOnItem(shift) {
  const m = S.sel;
  const it = S.item;
  const d = S.data;
  if (!m || !it || !d) return;
  const os = S.omens;
  const keep = S.keepOmens;
  const n = Math.max(1, S.repeat);
  let cur = it;
  let live = os;
  let done = 0;
  let res = E.apply(it, d, m, live, Math.random);
  let err = res.ok ? null : res;
  let added = [];
  let removed = [];
  let rerolled = false;
  while (res.ok) {
    done++;
    cur = res.item;
    added = res.added;
    removed = res.removed;
    rerolled = res.rerolled;
    if (done >= n) break;
    if (!keep) live = [];
    res = E.apply(cur, d, m, live, Math.random);
    if (!res.ok) err = res;
  }
  if (!done && err) {
    say(t('craft.blocked', { why: t(err.key, err.params) }), 'err');
    draw();
    const card = root?.querySelector('.cr-card');
    card?.classList.add('shake');
    setTimeout(() => card?.classList.remove('shake'), 450);
    return;
  }
  pushHistory(it, m.name + (done > 1 ? ` ×${done}` : ''));
  S.item = cur;
  const u = { ...S.used, [m.id]: (S.used[m.id] ?? 0) + done };
  for (const o of os) u[o.id] = (u[o.id] ?? 0) + (keep ? done : 1);
  S.used = u;
  if (os.length && !keep) S.omens = [];
  const ids = new Set(added.map((x) => x.uid));
  if (rerolled) for (const x of cur.mods) ids.add(x.uid);
  flashUids(ids);
  const stopped = done < n && err ? ' · ' + t('craft.stoppedAt', { n: done, why: t(err.key, err.params) }) : '';
  say((done > 1 ? t('craft.appliedN', { name: shown(m.name), n: done }) + ' · ' : '') + resultText(m, added, removed, rerolled) + stopped, 'ok');
  if (!shift) S.sel = null;
}

function removeSocketed(i) {
  const it = S.item;
  if (!it || S.sel || !it.socketed[i]) return;
  if (E.isBound(it.socketed[i])) { say(t('craft.err.bound'), 'err'); return; }
  pushHistory(it, 'unsocket');
  S.item = { ...it, socketed: it.socketed.filter((_, k) => k !== i) };
}

/** Rows drawn in the pool table, by id, for the "+" button. */
const poolRows = new Map();

/** Puts a modifier picked in the pool table on the item (Guia do Exilado 0.8.4 "addManual"). */
function addFromPool(id) {
  const it = S.item;
  const row = poolRows.get(id);
  if (!it || !row) return;
  const res = E.addManual(it, row);
  if (!res.ok) { say(t('craft.blocked', { why: t(res.key, res.params) }), 'err'); return; }
  pushHistory(it, 'manual');
  S.item = res.item;
  flashUids(new Set(res.added.map((m) => m.uid)));
  say(t('craft.manualAdded', { mod: E.modText(res.added[0], lang()) }), 'ok');
}

function openReveal() {
  if (!S.item || !S.data || !E.firstUnrevealed(S.item)) return;
  S.sel = null;
  S.revealing = { opts: E.revealOptions(S.item, S.data), rerolled: false };
}

function rerollReveal() {
  const r = S.revealing;
  const o = S.omens.find((x) => x.effect === 'echoes');
  if (!S.item || !S.data || !r || r.rerolled || !o) return;
  S.used = { ...S.used, [o.id]: (S.used[o.id] ?? 0) + 1 };
  if (!S.keepOmens) S.omens = S.omens.filter((x) => x.id !== o.id);
  S.revealing = { opts: E.revealOptions(S.item, S.data), rerolled: true };
}

function pickReveal(i) {
  const it = S.item;
  const row = S.revealing?.opts[i];
  const r = it && row ? E.reveal(it, row) : null;
  if (!r) return;
  pushHistory(it, 'reveal');
  S.item = r.item;
  S.revealing = null;
  flashUids(new Set([r.added.uid]));
  say(t('craft.revealed', { mod: E.modText(r.added, lang()) }), 'ok');
}

function undoTo(i) {
  const st = S.history[i];
  if (!st) return;
  S.history = S.history.slice(0, i);
  S.item = st.item;
  S.used = st.used;
  S.flash = new Set();
  S.toast = null;
  S.revealing = null;
}

function stepLabel(label) {
  const m = /^(.*?)( ×\d+)?$/.exec(label);
  const base = m?.[1] ?? label;
  return (base === 'unsocket' || base === 'reveal' || base === 'manual' ? t('craft.step.' + base) : shown(base)) + (m?.[2] ?? '');
}

function optTag(o) {
  if (o.lord) return lordName(o.lord);
  return (S.data?.sources ?? []).some((s) => s.id === 'otherworldly' && s.rows.some((r) => r.id === o.id)) ? gt('craft.otherworldly') : '';
}

/** Copies the item in the game's text format (paste into other tools). */
function copyItem() {
  const v = view();
  const it = S.item;
  if (!v || !it) return;
  const lines = [`Item Class: ${S.data?.title.en ?? ''}`, `Rarity: ${v.rarity === 'rare' ? 'Rare' : v.rarity === 'magic' ? 'Magic' : 'Normal'}`, v.name, it.base.name, '--------', `Item Level: ${it.ilvl}`];
  if (it.socketed.length) { lines.push('--------'); for (const s of it.socketed) lines.push(s.en + ' (rune)'); }
  if (it.mods.length) {
    lines.push('--------');
    for (const m of it.mods) lines.push(m.unrevealed ? '(unrevealed desecrated modifier)' : E.modText(m, 'en') + (m.fractured ? ' (fractured)' : ''));
  }
  void copyText(lines.join('\n'), (msg) => say(msg, 'err')).then((ok) => { if (ok) say(t('craft.copied'), 'ok'); draw(); });
}

// ---------------------------------------------------------------- views
const CHEV = '<svg class="cr-car" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

function matsView(blocked) {
  groups = [];
  const secs = sections();
  const matBtn = (m) => `<button type="button" class="cr-mat${S.sel?.id === m.id ? ' on' : ''}${blocked.has(m.id) ? ' dim' : ''}" data-act="mat" data-id="${esc(m.id)}" data-hov="m:${esc(m.id)}" aria-label="${esc(shown(m.name))}">${img(matIcon(m)) || gi('gem', 20)}<span class="cr-tl">${esc(tierLabel(m).charAt(0).toUpperCase())}</span></button>`;
  const body = secs.map((sec) => {
    const shut = isCollapsed(sec.id);
    let grid = '';
    if (!shut) {
      if (sec.id === 'omens') {
        grid = sec.omens.map((o) => `<button type="button" class="cr-mat${S.omens.some((x) => x.id === o.id) ? ' on' : ''}" data-act="omen" data-id="${o.id}" data-hov="o:${o.id}" aria-label="${esc(shown(o.name))}">${img(CD.iconOf(o.name)) || gi('spark', 22)}</button>`).join('');
      } else {
        grid = sec.groups.map((g) => {
          if (g.list.length > 1) return `<div class="cr-tiers">${g.list.map(matBtn).join('')}</div>`;
          const m = g.list[0];
          const gi2 = groups.push(g) - 1;
          const on = !!S.sel && g.list.some((x) => x.id === S.sel.id);
          const dim = g.list.every((x) => blocked.has(x.id));
          const order = [...g.list].sort((a, b) => (a.tier === 'normal' ? -1 : 0) - (b.tier === 'normal' ? -1 : 0));
          return `<button type="button" class="cr-mat${on ? ' on' : ''}${dim ? ' dim' : ''}" data-act="grp" data-gi="${gi2}" data-hov="m:${esc(m.id)}" aria-label="${esc(shown(m.name))}">${img(CD.iconAny(order.map((x) => x.name))) || gi('gem', 20)}</button>`;
        }).join('');
      }
      grid = `<div class="cr-grid">${grid}</div>`;
    }
    const omenTools = sec.id === 'omens'
      ? `<span class="grow"></span>${S.omens.length ? `<button type="button" class="cr-x sm" data-act="omen-clear" title="${esc(t('craft.omenClear'))}">×</button>` : ''}<label class="cr-keep"><input type="checkbox" data-in="keep" ${S.keepOmens ? 'checked' : ''}> ${esc(t('craft.omenKeep'))}</label>`
      : '';
    return `<div class="cr-sec"><div class="cr-sech" role="button" tabindex="0" aria-expanded="${!shut}" data-act="sec" data-v="${sec.id}">${CHEV.replace('cr-car', 'cr-car' + (shut ? ' shut' : ''))}${img(CD.iconAny(sec.icon))}<span>${esc(gt(sec.label))}</span>${omenTools}</div>${grid}</div>`;
  }).join('');
  return `<section class="cr-panel cr-mats"><h3>${esc(t('craft.materials'))}</h3>
    <input class="cr-search" type="text" data-in="matQuery" placeholder="${esc(t('craft.searchMat'))}" value="${esc(S.matQuery)}">
    ${body || `<p class="muted">${esc(t('craft.noMat'))}</p>`}</section>`;
}

function cfgView() {
  const d = S.data;
  const all = CD.getIndex()?.classes ?? [];
  const cur = all.find((c) => c.slug === S.slug);
  const cat = cur ? E.categoryOf(cur) : 'weapon2';
  const have = new Set(all.map(E.categoryOf));
  const cats = E.CATEGORIES.filter((c) => have.has(c));
  const classes = cur ? all.filter((c) => E.categoryOf(c) === cat) : [{ slug: S.slug }];
  const bases = [...d.bases].sort((a, b) => b.lvl - a.lvl);
  const sockMax = E.maxSockets(d);
  return `<section class="cr-panel cr-cfg"><h3>${esc(t('craft.config'))}</h3><div class="cr-pickers">
    ${cats.length ? `<label class="cr-pk"><span>${esc(t('craft.cat'))}</span><select data-in="cat">${cats.map((c) => `<option value="${c}" ${c === cat ? 'selected' : ''}>${esc(t('craft.cat.' + c))}</option>`).join('')}</select></label>` : ''}
    <label class="cr-pk"><span>${esc(t('craft.class'))}</span><select data-in="class">${classes.map((c) => `<option value="${esc(c.slug)}" ${c.slug === S.slug ? 'selected' : ''}>${esc(t('craft.class.' + c.slug))}</option>`).join('')}</select></label>
    <label class="cr-pk"><span>${esc(t('craft.base'))}</span><select data-in="base">${bases.map((b) => `<option value="${esc(b.name)}" ${b.name === S.baseName ? 'selected' : ''}>${esc((lang() === 'pt' ? b.pt : b.name) + (b.lvl ? ` (${b.lvl})` : ''))}</option>`).join('')}</select></label>
    <div class="cr-pk2"><label class="cr-pk lvl"><span>${esc(t('craft.ilvl'))}</span><input type="number" min="1" max="100" data-in="ilvl" value="${S.ilvl}"></label>
    ${sockMax > 0 && S.item ? `<label class="cr-pk lvl"><span>${esc(gt('craft.sockets'))}</span><input type="number" min="0" max="${sockMax}" data-in="sockets" value="${S.item.sockets}"></label>` : ''}</div>
  </div></section>`;
}

function modRow(m) {
  const tags = m.unrevealed ? '' : `${m.origin === 'essence' ? `<em class="cr-org e">${esc(t('craft.craftTag'))}</em>` : m.origin === 'desecrated' ? `<em class="cr-org d">${esc(lordName(m.lord) || gt('craft.desecrated'))}</em>` : ''}${m.fractured ? `<em class="cr-org f">${esc(t('craft.fracturedTag'))}</em>` : ''}T${m.tier}`;
  const cls = ['cr-mod', S.flash.has(m.uid) && 'flash', m.fractured && 'frac', m.unrevealed && 'unrev', m.origin === 'desecrated' && !m.unrevealed && 'des', m.origin === 'essence' && 'ess'].filter(Boolean).join(' ');
  return `<div class="${cls}"${m.unrevealed ? ' data-act="reveal"' : ''}><span class="txt">${esc(m.unrevealed ? t('craft.unrevealed') : m.text)}</span><span class="tr">${tags}</span></div>`;
}

function itemView(v) {
  const dia = (n, full, max) => Array.from({ length: n }, (_, i) => `<i class="${i < full ? 'full' : ''}${i >= max ? ' lock' : ''}"></i>`).join('');
  const sockIcon = (s) => CD.iconAny([s.name.en, E.essenceType(s.name.en)]);
  const socks = v.sockets.length ? `<div class="cr-socks">${v.sockets.map((s) => `<button type="button" class="cr-sock${s.rune ? ' full' : ''}" data-act="sock" data-i="${s.i}" title="${esc(s.rune ? shown(s.rune.name.en) + ' — ' + socketText(s.rune) : t('craft.socketEmpty'))}">${s.rune ? img(sockIcon(s.rune)) : ''}</button>`).join('')}</div>
    ${v.sockets.filter((s) => s.rune).map((s) => `<div class="cr-runefx">${esc(socketText(s.rune))} <em class="cr-org r">${esc(shown(s.rune.name.en))}</em></div>`).join('')}` : '';
  const free = (n, key) => Array.from({ length: n }, () => `<div class="cr-free">${esc(t(key))}</div>`).join('');
  return `<div class="cr-card r-${v.rarity}${S.sel ? ' target' : ''}${v.corrupted ? ' corr' : ''}" data-act="apply" role="button" tabindex="0">
    <div class="cr-chead"><div class="cname">${esc(v.name)}</div>${v.rarity === 'magic' ? `<div class="cbase">${esc(v.base)}</div>` : ''}
      <div class="cmeta">${esc(term('rarity.' + v.rarity))} · iLvl ${v.ilvl}${v.corrupted ? ` · <span class="cor">${esc(t('craft.corrupted'))}</span>` : ''}</div></div>
    <div class="cr-cbody">
      ${v.img ? `<div class="cr-art"><img src="${esc(v.img)}" alt="" draggable="false" loading="lazy"></div>` : ''}
      ${S.sel ? `<div class="cr-apply">${esc(t('craft.clickToApply'))}</div>` : ''}
      <div class="cr-props">${v.props.map((p) => `<div>${esc(p)}</div>`).join('')}${v.req ? `<div class="req">${esc(v.req)}</div>` : ''}</div>
      ${socks}
      ${v.implicit.length ? `<div class="cr-sep"></div>${v.implicit.map((x) => `<div class="cr-imp">${esc(x)}</div>`).join('')}` : ''}
      <div class="cr-sep"></div>
      <div class="cr-side-h"><span>${esc(t('craft.prefixHead'))}</span><span class="dia">${dia(v.slotsPre, v.pre.length, v.maxPre)}</span></div>
      ${v.pre.map(modRow).join('')}${free(v.freePre, 'craft.prefixFree')}
      <div class="cr-sep"></div>
      <div class="cr-side-h"><span>${esc(t('craft.suffixHead'))}</span><span class="dia">${dia(v.slotsSuf, v.suf.length, v.maxSuf)}</span></div>
      ${v.suf.map(modRow).join('')}${free(v.freeSuf, 'craft.suffixFree')}
    </div></div>`;
}

function benchView(v) {
  const m = S.sel;
  const strip = S.toast
    ? `<span class="msg">${esc(S.toast.text)}</span>`
    : m ? `<span class="held">${img(matIcon(m))}${esc(t('craft.hint.active', { name: shown(m.name) }))}</span><button type="button" class="cr-x" data-act="cancel" aria-label="Esc">×</button>`
      : `<span class="msg dim">${esc(t('craft.hint.pick'))}</span>`;
  const rv = S.revealing;
  const echoes = S.omens.some((o) => o.effect === 'echoes');
  const reveal = rv ? `<div class="cr-reveal"><div class="rh"><b>${esc(t('craft.reveal.title'))}</b><button type="button" class="cr-x" data-act="reveal-close" aria-label="${esc(t('craft.reveal.close'))}">×</button></div>
    <p class="d sm">${esc(t('craft.reveal.hint', { n: rv.opts.length }))}</p>
    ${rv.opts.map((o, i) => { const tag = optTag(o); return `<button type="button" class="cr-opt" data-act="reveal-pick" data-i="${i}"><span class="ot">${esc(rowText(o))}</span>${tag ? `<em class="cr-org d">${esc(tag)}</em>` : ''}</button>`; }).join('') || `<p class="d sm bad">${esc(t('craft.err.noPool'))}</p>`}
    ${echoes && !rv.rerolled ? `<button type="button" class="btn ghost" data-act="reveal-reroll">${esc(t('craft.reveal.reroll'))}</button>` : ''}</div>` : '';
  const hist = S.history.map((s, i) => ({ i, label: s.label })).reverse();
  return `<section class="cr-panel cr-item"><h3>${esc(t('craft.item'))}</h3>
    ${itemView(v)}
    <div class="cr-strip${S.toast ? ' ' + S.toast.kind : ''}">${strip}</div>
    <label class="cr-rep"><span>${esc(t('craft.repeat'))}</span><input type="number" min="1" max="500" data-in="repeat" value="${S.repeat}"><small>${esc(t('craft.repeatHint'))}</small></label>
    <div class="cr-acts">
      <button type="button" class="btn ghost" data-act="undo" ${S.history.length ? '' : 'disabled'} title="${esc(t('craft.undo'))}">${gi('reset', 16)} ${esc(t('craft.undoBtn'))}</button>
      <button type="button" class="btn ghost" data-act="copy">${gi('copy', 16)} ${esc(t('craft.copyBtn'))}</button>
      <button type="button" class="btn ghost" data-act="reset">${gi('reset', 16)} ${esc(t('craft.reset'))}</button>
    </div>
    ${reveal}
    <p class="cr-keys">${esc(t('craft.keys'))}</p>
    <div class="cr-hist"><h3>${esc(t('craft.history'))} <span class="n">${esc(t('craft.actions', { n: S.history.length }))}</span></h3>
      <div class="cr-hlist">${hist.map((x) => `<button type="button" class="cr-hrow" data-act="undo-to" data-i="${x.i}" title="${esc(t('craft.history.back'))}"><span class="hn">${x.i + 1}</span><span class="hl">${esc(stepLabel(x.label))}</span></button>`).join('') || `<p class="muted">${esc(t('craft.history.empty'))}</p>`}</div>
    </div></section>`;
}

function poolView() {
  const essence = originOf(C.essence);
  const alloys = originOf(C.alloy);
  const others = otherList();
  const sideHead = (gen) => `<div class="cr-gh">${esc(t(gen === 1 ? 'craft.prefixHead' : 'craft.suffixHead'))}</div>`;
  const sideWord = (gen) => t(gen === 1 ? 'craft.prefixes' : 'craft.suffixes');
  const tabBtn = (id, label, icon = '') => `<button type="button" class="${S.origin === id ? 'on' : ''}" data-act="origin" data-v="${id}">${img(icon)}${esc(label)}</button>`;
  let body = '';
  let count = '';
  if (S.origin === 'desecrated') {
    const list = desecratedList();
    body = `<p class="d sm oh">${esc(t('craft.origin.desecratedHint'))}</p><div class="cr-plist">${list.map((g, i) => `${S.side === 'all' && (i === 0 || list[i - 1].gen !== g.gen) ? sideHead(g.gen) : ''}<div class="cr-orow"><span class="gt">${esc(g.text)}</span><span class="lords">${g.lords.map((l) => `<em class="cr-org d">${esc(lordName(l))}</em>`).join('')}</span></div>`).join('')}</div>`;
  } else if (S.origin === 'essence') {
    body = `<p class="d sm oh">${esc(t('craft.origin.essenceHint'))}</p><div class="cr-plist">${essence.map((g) => `<div class="cr-orow col"><span class="gt">${img(CD.iconAny(g.icons), 'oi')}<b>${esc(g.name)}</b></span>${g.rows.map((r) => `<span class="er"><em class="cr-org e">${esc(r.label)}</em> ${esc(sideWord(r.row.gen))}: ${esc(rowText(r.row))}</span>`).join('')}</div>`).join('')}</div>`;
  } else if (S.origin === 'alloy') {
    body = `<p class="d sm oh">${esc(t('craft.origin.alloyHint'))}</p><div class="cr-plist">${alloys.map((g) => `<div class="cr-orow col"><span class="gt">${img(CD.iconAny(g.icons), 'oi')}<b>${esc(g.name)}</b></span>${g.rows.map((r) => `<span class="er">${esc(sideWord(r.row.gen))} · iLvl ${r.row.lvl}: ${esc(rowText(r.row))}</span>`).join('')}</div>`).join('')}</div>`;
  } else if (S.origin === 'other') {
    body = `<div class="cr-plist">${others.map((s) => `<div class="cr-gh">${esc(s.title)}</div><p class="d sm oh">${esc(t('craft.src.' + s.id))}</p>${s.rows.map((r) => `<div class="cr-orow"><span class="gt">${esc(r.text)}</span><span class="lords"><em class="cr-org">${esc(r.gen === 1 ? t('craft.prefixes') : r.gen === 2 ? t('craft.suffixes') : t('craft.implicit'))}</em></span></div>`).join('')}`).join('')}</div>`;
  } else {
    const p = pool();
    const it = S.item;
    poolRows.clear();
    const q = S.query.trim().toLowerCase();
    const list = p.groups.filter((g) => sideOk(g.gen) && (!q || E.genericText(g.rows[0].row, lang()).toLowerCase().includes(q) || E.genericText(g.rows[0].row, 'en').toLowerCase().includes(q)));
    count = `<span class="cnt">${esc(t('craft.groups', { n: list.length }))}</span>`;
    body = `<div class="cr-phead"><span>${esc(t('craft.colMod'))}</span><span>${esc(t('craft.colChance'))}</span></div><div class="cr-plist">${list.map((g, i) => {
      const key = g.fam + '|' + g.gen;
      const open = S.open.has(key);
      const rows = open ? `<table class="cr-tt"><thead><tr><th>${esc(t('craft.tier'))}</th><th>${esc(t('craft.minLvlCol'))}</th><th>${esc(t('craft.weight'))}</th><th>${esc(t('craft.chance'))}</th><th aria-label="${esc(t('craft.addToItem'))}"></th></tr></thead><tbody>${g.rows.map((r) => { poolRows.set(r.row.id, r.row); const off = g.onItem || !it || it.corrupted || r.row.lvl > it.ilvl; return `<tr class="${r.chance ? '' : 'off'}"><td>T${E.tierOf(C.tm, r.row)}</td><td>${r.row.lvl}</td><td${r.row.unk ? ` title="${esc(t('craft.unknownWeightTip'))}"` : ''}>${r.row.unk ? '?' : r.row.w}</td><td>${r.row.unk ? '?' : r.chance ? pct(r.chance) : '—'}</td><td class="add"><button type="button" data-act="add-mod" data-v="${esc(r.row.id)}" ${off ? 'disabled' : ''} title="${esc(t('craft.addToItem'))}" aria-label="${esc(t('craft.addToItem') + ': ' + rowText(r.row))}">+</button></td></tr><tr class="rt"><td colspan="5">${esc(rowText(r.row))}</td></tr>`; }).join('')}</tbody></table>` : '';
      return `${S.side === 'all' && (i === 0 || list[i - 1].gen !== g.gen) ? sideHead(g.gen) : ''}<div class="cr-grp${g.onItem ? ' has' : ''}${!g.chance && !g.onItem ? ' none' : ''}"><button type="button" class="gr" data-act="grp-open" data-v="${esc(key)}" aria-expanded="${open}"><span class="car">${open ? '⌄' : '›'}</span><span class="gt">${esc(E.genericText(g.rows[0].row, lang()))}</span>${!g.onItem && g.rows.some((r) => r.row.unk) ? `<span class="gc unk" title="${esc(t('craft.unknownWeightTip'))}">${esc(t('craft.unknownWeight'))}</span>` : `<span class="gc">${g.onItem ? esc(t('craft.onItem')) : g.chance ? pct(g.chance) : '—'}</span>`}</button>${rows}</div>`;
    }).join('')}</div><p class="cr-tw">${esc(t('craft.totalWeight', { n: p.totalWeight }))}</p>`;
  }
  return `<section class="cr-panel cr-pool"><h3>${esc(t('craft.pool'))}</h3>
    <div class="cr-origin">${tabBtn('base', t('craft.origin.base'))}${tabBtn('desecrated', gt('craft.desecratedPl'), CD.iconOf((C.bones[1] ?? C.bones[0])?.name ?? ''))}${tabBtn('essence', gt('craft.essences'), CD.iconAny(essence[0]?.icons ?? []))}${alloys.length ? tabBtn('alloy', gt('craft.alloys'), CD.iconAny(alloys[0].icons)) : ''}${others.length ? tabBtn('other', t('craft.origin.other')) : ''}</div>
    <input class="cr-search" type="text" data-in="query" placeholder="${esc(t('craft.search'))}" value="${esc(S.query)}">
    <div class="cr-pf"><span class="cr-seg">${[['all', 'craft.all'], [1, 'craft.prefixes'], [2, 'craft.suffixes']].map(([v, k]) => `<button type="button" class="${S.side === v ? 'on' : ''}" data-act="side" data-v="${v}">${esc(t(k))}</button>`).join('')}</span>${count}</div>
    ${body}</section>`;
}

function barView() {
  const list = usedList();
  const n = list.reduce((s, x) => s + x.n, 0);
  const ex = list.reduce((s, x) => s + (x.total ?? 0), 0);
  const r = CD.getExPerDivine();
  const div = r ? ex / r : 0;
  return `<footer class="cr-bar"><button type="button" class="cr-used" data-act="used">${gi('coins', 18)} ${esc(t('craft.used', { n }))}</button>
    ${n ? `<span class="cr-cost">${esc(t('craft.cost'))}: <b>${fmt(ex)} ex</b>${div >= 0.01 ? ` · <b>${fmt(div)} div</b>` : ''}</span>` : ''}
    <span class="grow"></span><span class="cr-src">${esc(t('craft.prices'))}</span>
    ${S.usedOpen ? `<div class="cr-used-pop">${list.map((u) => `<div class="ur">${u.icon ? img(u.icon) : '<span></span>'}<span class="un">${esc(shown(u.name))}</span><span class="uc">×${u.n}</span><span class="up">${u.total === null ? esc(t('craft.noPrice')) : fmt(u.total) + ' ex'}</span></div>`).join('') || `<p class="muted">${esc(t('craft.noUsed'))}</p>`}</div>` : ''}
  </footer>`;
}

function mainView() {
  const head = `<header class="cr-top"><div><h2>${esc(t('craft.title'))} <span class="cr-beta">BETA</span></h2><p class="sub">${esc(t('craft.sub'))}</p></div></header>`;
  if (S.loading && !S.data) return head + `<p class="cr-state">${esc(t('craft.loading'))}</p>`;
  const v = S.data && view();
  if (S.failed || !v) return head + `<p class="cr-state err">${esc(t('craft.loadError'))}</p>`;
  const blocked = blockedMap();
  return head + `<div class="cr-cols"><div class="cr-col">${matsView(blocked)}</div><div class="cr-col">${cfgView()}${benchView(v)}</div>${poolView()}</div>${barView()}`;
}

// ---------------------------------------------------------------- tooltip and cursor
function tipHtml() {
  if (!hovKey) return '';
  const [k, id] = [hovKey[0], hovKey.slice(2)];
  if (k === 'o') {
    const o = E.OMENS.find((x) => x.id === id);
    return o ? `<b>${esc(shown(o.name))}</b><p>${esc(t('craft.desc.omen', { effect: t('craft.omenFx.' + o.effect) }))}</p><p class="sm price">${esc(priceOf(o.name))}</p>` : '';
  }
  const m = C.byId.get(id);
  if (!m) return '';
  const why = S.item && S.data ? E.whyNot(S.item, S.data, m, []) : null;
  return `<b>${esc(shown(m.name))}${m.tier !== 'normal' && m.action !== 'desecrate' ? ` <i>· ${esc(tierLabel(m))}</i>` : ''}</b><p>${esc(desc(m))}</p>
    ${m.minLvl ? `<p class="sm">${esc(t('craft.minLvl', { n: m.minLvl }))}</p>` : ''}<p class="sm price">${esc(priceOf(m.name))}</p>
    ${why ? `<p class="sm bad">${esc(t('craft.blocked', { why: t(why.key, why.params) }))}</p>` : ''}
    ${m.action === 'desecrate' && S.item && E.firstUnrevealed(S.item) ? `<p class="sm">${esc(t('craft.revealHint'))}</p>` : ''}`;
}

function paintTip() {
  const el = root?.querySelector('.cr-tip');
  if (!el) return;
  const html = tipHtml();
  el.innerHTML = html;
  el.classList.toggle('on', !!html);
  moveTip();
}

function moveTip() {
  const el = root?.querySelector('.cr-tip');
  if (!el || !el.classList.contains('on')) return;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const x = mx + 18 + w > window.innerWidth ? mx - w - 10 : mx + 18;
  const y = my + 18 + h > window.innerHeight ? Math.max(4, my - h - 10) : my + 18;
  el.style.transform = `translate3d(${Math.max(4, x)}px, ${y}px, 0)`;
}

function paintCursor(overMats) {
  const el = root?.querySelector('.cr-cursor');
  if (!el) return;
  const m = S.sel;
  const want = m ? m.id : '';
  if (el.dataset.id !== want) { el.dataset.id = want; el.innerHTML = m ? img(matIcon(m)) || gi('coins', 32) : ''; }
  el.classList.toggle('on', !!m && !overMats);
  el.style.transform = `translate3d(${mx + 6}px, ${my + 6}px, 0)`;
}

// ---------------------------------------------------------------- drawing and events
function draw() {
  if (!root?.isConnected) return;
  const main = root.querySelector('.cr-main');
  if (!main) return;
  const a = document.activeElement;
  const focus = a && main.contains(a) && a.dataset?.in ? { key: a.dataset.in, s: a.selectionStart, e: a.selectionEnd } : null;
  const scrolls = [...main.querySelectorAll('.cr-grid, .cr-plist, .cr-hlist')].map((el) => el.scrollTop);
  main.innerHTML = mainView();
  root.querySelector('.cr-bench')?.classList.toggle('carrying', !!S.sel);
  [...main.querySelectorAll('.cr-grid, .cr-plist, .cr-hlist')].forEach((el, i) => { if (scrolls[i]) el.scrollTop = scrolls[i]; });
  if (focus) {
    const el = main.querySelector(`[data-in="${focus.key}"]`);
    if (el) { el.focus(); try { if (focus.s != null) el.setSelectionRange(focus.s, focus.e); } catch { /* number inputs */ } }
  }
  paintTip();
  paintCursor(false);
}

function onClick(e) {
  if (e.target.closest('.cr-keep')) return; // the omen checkbox inside the section header
  if (S.usedOpen && !e.target.closest('.cr-bar')) { S.usedOpen = false; draw(); }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || !root.contains(b)) return;
  const { act, id, v, i } = b.dataset;
  switch (act) {
    case 'sec':
      if (!S.collapsed.delete(v)) S.collapsed.add(v);
      save('craft.collapsed', [...S.collapsed]);
      break;
    case 'mat': { const m = C.byId.get(id); if (m) choose(m); break; }
    case 'grp': {
      const g = groups[Number(b.dataset.gi)];
      if (!g) return;
      const keep = S.sel && g.list.some((m) => m.id === S.sel.id);
      choose(keep ? S.sel : (g.list.find((m) => m.tier === 'normal') ?? g.list[0]));
      break;
    }
    case 'omen': { const o = E.OMENS.find((x) => x.id === id); if (o) chooseOmen(o); break; }
    case 'omen-clear': S.omens = []; break;
    case 'apply': applyOnItem(e.shiftKey); break;
    case 'sock': if (S.sel) applyOnItem(e.shiftKey); else removeSocketed(Number(i)); break;
    case 'reveal': openReveal(); break;
    case 'add-mod': addFromPool(v); break;
    case 'reveal-close': S.revealing = null; break;
    case 'reveal-reroll': rerollReveal(); break;
    case 'reveal-pick': pickReveal(Number(i)); break;
    case 'cancel': S.sel = null; break;
    case 'undo': undoTo(S.history.length - 1); break;
    case 'undo-to': undoTo(Number(i)); break;
    case 'copy': copyItem(); break;
    case 'reset': resetItem(); break;
    case 'origin': S.origin = v; break;
    case 'side': S.side = v === 'all' ? 'all' : Number(v); break;
    case 'grp-open': if (!S.open.delete(v)) S.open.add(v); break;
    case 'used': S.usedOpen = !S.usedOpen; break;
    default: return;
  }
  draw();
}

function onInput(e) {
  const k = e.target.dataset?.in;
  if (k === 'matQuery' || k === 'query') { S[k] = e.target.value; draw(); }
}

function onChange(e) {
  const el = e.target;
  const k = el.dataset?.in;
  if (!k) return;
  if (k === 'keep') S.keepOmens = el.checked;
  else if (k === 'class') { void pickClass(el.value); return; }
  else if (k === 'cat') {
    const first = (CD.getIndex()?.classes ?? []).find((c) => E.categoryOf(c) === el.value);
    if (first && first.slug !== S.slug) void pickClass(first.slug);
    return;
  }
  else if (k === 'base') { S.baseName = el.value; resetItem(); }
  else if (k === 'ilvl') {
    S.ilvl = Math.max(1, Math.min(100, Math.round(Number(el.value)) || 82));
    if (S.item) S.item = { ...S.item, ilvl: S.ilvl };
  } else if (k === 'sockets' && S.item) {
    const it = S.item;
    const bound = it.socketed.filter(E.isBound).length;
    const n = Math.max(bound, Math.min(E.maxSockets(S.data), Math.round(Number(el.value)) || 0));
    S.item = { ...it, sockets: n, socketed: [...it.socketed.filter(E.isBound), ...it.socketed.filter((s) => !E.isBound(s))].slice(0, n) };
  } else if (k === 'repeat') S.repeat = Math.max(1, Math.min(500, Math.round(Number(el.value)) || 1));
  else return;
  draw();
}

function onMove(e) {
  mx = e.clientX;
  my = e.clientY;
  const h = e.target.closest?.('[data-hov]')?.dataset.hov ?? '';
  if (h !== hovKey) { hovKey = h; paintTip(); } else moveTip();
  paintCursor(!!e.target.closest?.('.cr-mats'));
}

function onLeave() {
  if (hovKey) { hovKey = ''; paintTip(); }
  root?.querySelector('.cr-cursor')?.classList.remove('on');
}

function onContext(e) {
  if (!S.sel) return;
  e.preventDefault();
  S.sel = null;
  draw();
}

function onKey(e) {
  if (!root?.isConnected || root.offsetParent === null) return;
  if (e.key === 'Escape' && S.revealing) { e.preventDefault(); S.revealing = null; draw(); }
  else if (e.key === 'Escape' && S.sel) { e.preventDefault(); S.sel = null; draw(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement) && S.history.length) {
    e.preventDefault();
    undoTo(S.history.length - 1);
    draw();
  } else if (e.key === 'Enter' && e.target.closest?.('.cr-sech')) { e.target.click(); }
}

let keyBound = false;
/** Mounts the workbench in `el` (a fresh element of the Ferramentas body on each paint). */
export function mountCraft(el) {
  root = el;
  el.innerHTML = '<div class="cr-bench"><div class="cr-main"></div><div class="cr-tip" role="tooltip"></div><div class="cr-cursor" aria-hidden="true"></div></div>';
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('mousemove', onMove);
  el.addEventListener('mouseleave', onLeave);
  el.addEventListener('contextmenu', onContext);
  if (!keyBound) { keyBound = true; window.addEventListener('keydown', onKey); }
  hovKey = '';
  draw();
  if (!S.started) void start();
  else CD.loadPrices(draw);
}
