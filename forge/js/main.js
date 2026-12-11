import { loadTree, treeMismatch } from './tree.js';
import { Renderer } from './renderer.js';
import { summarize, nodeStats, aggregate, CAT_LABEL, ATTRS, attrStats } from './stats.js';
import { decodeCode, encodeCode, parseBuild, serializeBuild, packShare, unpackShare } from './pob.js';
import { engine } from './engine.js';
import { renderMaps, mapsBuildChanged } from './gde/maps.js';
import { renderRegex, selectRegexCat } from './gde/regex.js';
import { renderEconomy } from './gde/economy.js';
import { renderGuides } from './gde/guides.js';
import { renderBuilds, importContext } from './gde/builds.js';
import { native } from './native.js';
import { renderTools, startAlarms, TOOL_TABS, selectTool } from './gde/tools.js';
import { resetRunes } from './gde/runes.js';
import { startTreeOverlay, treeOverlayChanged } from './gde/tree-overlay-main.js';
import { THEMES, getTheme, setTheme } from './theme.js';
import { initPalette } from './palette.js';
import { renderOptimize, optimizeUndoTab } from './optimize.js';
import { popView, TAB_VIEWS, broadcast, onBroadcast, openTabWindow, gotoMain } from './windows.js';
import { renderCampaign, startCampaign } from './gde/campaign.js';
import { renderMyBuild, startFollow } from './gde/follow.js';
import { startLive } from './gde/live.js';
import { startMapTracker } from './gde/map-tracker.js';
import { t, tp, term, locale, getLang, setLang, LANGS, LANG_NAMES, applyI18n, onLangChange } from './i18n.js';
import { openSettings, startPrice, startPopups, startObs } from './settings.js';
import { openHelp } from './help.js';
import { startUpdates, openUpdate } from './update.js';
import { initEngineViews, renderSidebar, renderSkills, renderItems, renderCalcs, renderConfig, renderNotes, pobTextHTML, openBuildsDialog , renderSurface, openPobPopup, mountPowerPanel, slotPt } from './views.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 0) => Number(v).toLocaleString(locale(), { maximumFractionDigits: d, minimumFractionDigits: 0 });
const STORE = 'umbra-forge:v1';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// PoE2 class name (tree.classes names) in the game language of the current mode
const className = (n) => term('class.' + n, n);
// a class's attributes: the ones its base exceeds the lowest base in ('all' when equal)
const classAttr = (c) => { const b = { str: c.base_str, dex: c.base_dex, int: c.base_int }, lo = Math.min(...Object.values(b)); return Object.keys(b).filter((k) => b[k] > lo).join(' ') || 'all'; };

let tree, renderer, gamedata = { gems: {}, displayStats: [] };
// ws: PoE2 weapon set (1|2) of allocated nodes; attr: chosen attribute ('Str'|'Dex'|'Int') of attribute nodes
const state = { classIndex: 0, ascIndex: 0, ascId: null, level: 90, alloc: new Set(), mastery: new Map(), ws: new Map(), attr: new Map() };
const ui = { allocMode: 0, hover: null, preview: { add: new Set(), remove: new Set() }, matches: new Set(), matchList: [], focus: null, view: 'tree', imported: null, touchArmed: null };
const undoStack = { past: [], future: [] };

// ---------------------------------------------------------------- state
function snapshot() {
  return JSON.stringify({ c: state.classIndex, a: state.ascIndex, l: state.level, n: [...state.alloc], m: [...state.mastery], w: [...state.ws], t: [...state.attr] });
}
function restore(json) {
  const s = JSON.parse(json);
  state.classIndex = s.c; state.ascIndex = s.a; state.level = s.l;
  state.ascId = tree.ascendancyId(s.c, s.a);
  state.alloc = new Set(s.n.filter((id) => tree.nodes.has(String(id))).map(String));
  state.mastery = new Map(s.m);
  state.ws = new Map(s.w || []); state.attr = new Map(s.t || []);
}
function commit(mutator) {
  const before = snapshot();
  mutator();
  for (const m of [state.ws, state.attr]) for (const id of m.keys()) if (!state.alloc.has(id)) m.delete(id); // PoB2 drops both on deallocation
  if (snapshot() === before) return;
  undoStack.past.push(before);
  if (undoStack.past.length > 200) undoStack.past.shift();
  undoStack.future = [];
  changed();
}
// in Itens/Skills/Config the buttons drive PoB's history, so they stay enabled there
function syncUndoButtons() {
  const pob = engine && pobUndoTab();
  const gde = document.body.dataset.group === 'gde'; // Exilado tabs have no undo history
  $('#undo').disabled = gde || (!pob && !undoStack.past.length);
  $('#redo').disabled = gde || (!pob && !undoStack.future.length);
}
// Undo/redo follow the open tab: the tree keeps the planner's own history; Itens, Skills and Config use PoB's.
const POB_UNDO = { items: 'items', skills: 'skills', config: 'config' };
// Otimizar: a gem swap made there is undone in PoB's Skills history, a node allocated there in the tree's
const pobUndoTab = () => POB_UNDO[ui.view] || (ui.view === 'optimize' ? optimizeUndoTab() : null);
async function pobUndo(redo) {
  const tab = pobUndoTab();
  try {
    const st = await engine.call('undo_state');
    if (!st[tab][redo ? 'redo' : 'undo']) { toast(t(redo ? 'toast.nothingRedo' : 'toast.nothingUndo'), true); return; }
    await engine.call('undo', { tab, redo });
  } catch (e) { toast(String(e), false, true); return; }
  setView(ui.view);
  refreshEngine(tab);
  toast(t(redo ? 'toast.redone' : 'toast.undone'), true);
}
function undo() {
  if (engine && pobUndoTab()) return pobUndo(false);
  if (!undoStack.past.length) return; undoStack.future.push(snapshot()); restore(undoStack.past.pop()); changed(); toast(t('toast.undone'));
}
function redo() {
  if (engine && pobUndoTab()) return pobUndo(true);
  if (!undoStack.future.length) return; undoStack.past.push(snapshot()); restore(undoStack.future.pop()); changed(); toast(t('toast.redone'));
}

function changed() {
  clearPreview();
  save();
  renderSide();
  renderCharacter();
  syncUndoButtons();
  requestDraw();
  if (engine && !ui.pulling) syncTree();
}

// ---------------------------------------------------------------- PoB engine (desktop app)
// The planner keeps its own fast pathing; PoB receives the full allocation and recalculates everything.
let syncTimer;
function syncTree() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      const node = (id) => state.ws.has(id) || state.attr.has(id) ? { id, ws: state.ws.get(id), attr: state.attr.get(id) } : id;
      await engine.call('set_tree', { classId: tree.classId(state.classIndex), ascendClassId: state.ascIndex, nodes: [...[...state.alloc].map(node), ...(ui.extra || [])],
        mastery: Object.fromEntries(state.mastery) }, 'tree');
      refreshEngine('tree');
    } catch (e) { toast('PoB: ' + e, false, true); }
  }, 60);
}

// Pull PoB's tree after it loaded or changed a build (import, open, new). remote: another window made the change.
async function pullTree(remote = false) {
  const t = await engine.call('tree_state');
  treeOverlayChanged();
  ui.pulling = true;
  const ci = tree.classIndexOf(t.classId); // unknown classId (not in this tree): keep the current class
  if (ci >= 0) { state.classIndex = ci; state.ascIndex = t.ascendClassId; }
  state.ascId = tree.ascendancyId(state.classIndex, state.ascIndex);
  state.alloc = new Set(t.alloc.filter((id) => tree.nodes.has(id) && tree.nodes.get(id).type !== 'classStart'));
  ui.extra = [...t.extra, ...t.alloc.filter((id) => !tree.nodes.has(id))]; // cluster-jewel nodes live only in PoB
  state.mastery = new Map(Object.entries(t.mastery));
  state.ws = new Map(Object.entries(t.ws || {})); state.attr = new Map(Object.entries(t.attr || {}));
  ui.tattoos = t.tattoos || {};
  const info = await engine.call('info');
  state.level = info.level;
  undoStack.past = []; undoStack.future = [];
  changed();
  ui.pulling = false;
  refreshEngine('load', remote);
}

// Cluster-jewel subgraphs exist only in PoB: rebuild them in the planner after every engine change.
// Their allocation comes from PoB unless the change was the planner's own tree edit (a later click may be in flight).
function applyExtra(x, kind) {
  // most refreshes (every allocation) return the same subgraphs: rebuilding them would re-render the tree layer
  const sig = JSON.stringify([x.graphs.map((g) => [g.socket, g.nodes.map((n) => n.id).join()]), x.sockets]);
  if (sig !== ui.extraSig) { ui.extraSig = sig; tree.setExtra(x); renderer.buildGrid(); }
  else for (const g of x.graphs) for (const n of g.nodes) { const node = tree.nodes.get(n.id); if (node) node.alloc = n.alloc; }
  if (kind !== 'tree') {
    for (const n of tree.extraNodes) { if (n.alloc) state.alloc.add(n.id); else state.alloc.delete(n.id); }
    for (const id of state.alloc) if (!tree.nodes.has(id)) state.alloc.delete(id);
  }
  ui.extra = (ui.extra || []).filter((id) => !tree.nodes.has(id));
  renderSide(); renderCharacter(); requestDraw();
}

let autosaveTimer;
/** Saves the open build to the autosave now (before the app closes for an update). */
async function saveNow() {
  clearTimeout(autosaveTimer);
  const info = await engine.call('info');
  localStorage.setItem(STORE + ':xml', (await engine.call('export')).xml);
  localStorage.setItem(STORE + ':name', info.name || '');
}
// remote: another window changed the build and said so; this one only redraws (no echo, no autosave of its own)
async function refreshEngine(kind, remote = false) {
  if (!remote) broadcast({ type: 'edited', kind });
  mapsBuildChanged();
  renderSidebar($('#pob-side'));
  engine.call('jewel_radii').then((j) => { ui.jewels = j; requestDraw(); }).catch(() => {});
  engine.call('tree_extra', {}, 'extra').then((x) => { if (x) applyExtra(x, kind); }).catch(() => {});
  const info = await engine.call('info');
  $('#build-name').textContent = info.name || '';
  if (info.level !== state.level) { state.level = info.level; renderCharacter(); save(); } // PoB's auto level follows points
  // an older tree version (imported build, old save): PoB offers to convert it; the planner draws the latest tree only
  const mm = treeMismatch(tree.version, info.latestTreeVersion), tm = $('#tree-mismatch');
  tm.hidden = !mm;
  if (mm) tm.innerHTML = `<span>${t('tree.mismatch', { ui: esc(mm.ui), pob: esc(mm.pob), cmd: esc('tools/build_tree_data.py --poe2 ' + mm.pob.replace('.', '_')) })}</span>`;
  const tc = $('#tree-convert');
  tc.hidden = !info.treeOld;
  if (info.treeOld) {
    tc.innerHTML = `<span>${t('tree.old', { old: esc(info.treeVersionLabel), latest: esc(info.latestTreeLabel) })}</span>
      <button type="button" class="btn sm primary" data-convert="one">${t('tree.convertOne', { v: esc(info.latestTreeLabel) })}</button>
      <button type="button" class="btn sm" data-convert="all">${t('tree.convertAll')}</button>`;
    tc.onclick = (e) => { const b = e.target.closest('[data-convert]'); if (b) openPobPopup('tree_convert_open', { all: b.dataset.convert === 'all' }); };
  }
  // the level slider stays in view on Cálculos: its numbers follow it too (remote edits redraw in remoteEdit)
  if ((['skills', 'items', 'config', 'main'].includes(kind) || (kind === 'level' && !remote)) && ui.view === 'calcs') renderCalcs($('#view-calcs'));
  if (popView) return; // the main window saves the build, also after a torn-off window's edit
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(async () => {
    try {
      localStorage.setItem(STORE + ':xml', (await engine.call('export')).xml);
      localStorage.setItem(STORE + ':name', info.name || '');
    } catch { /* storage full or engine busy */ }
  }, 800);
}

async function engineAction(act) {
  try {
    if (act === 'new-build') {
      if (!confirm(t('toast.newConfirm'))) return;
      await engine.call('new_build');
      await pullTree();
      goClass();
      toast(t('toast.newBuild'));
    } else if (act === 'open-build') {
      openBuildsDialog(async (name) => { await pullTree(); goClass(); toast(t('toast.opened', { name })); });
    } else if (act === 'save-build') {
      const d = $('#save-dialog');
      $('#save-name').value = $('#build-name').textContent && $('#build-name').textContent !== 'Nova build' ? $('#build-name').textContent : '';
      d.showModal();
      $('#save-form').onsubmit = async () => {
        const r = await engine.call('save_build', { name: $('#save-name').value.trim() });
        $('#build-name').textContent = r.name;
        toast(t('toast.saved', { name: r.name }));
      };
    }
  } catch (e) { toast(String(e), false, true); }
}

function save() {
  if (popView) return;
  try { localStorage.setItem(STORE, snapshot()); } catch { /* storage unavailable */ }
  history.replaceState(null, '', '#b=' + packShare(state));
}

// ---------------------------------------------------------------- camera
const cam = { vx: 0, vy: 0, targetS: null, anchor: null, fly: null };
let raf = 0, lastT = 0;
function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(t) {
  raf = 0;
  const dt = Math.min(48, t - (lastT || t));
  lastT = t;
  const c = renderer.cam;
  let moving = false;
  if (cam.fly) {
    // critically damped approach toward a destination (response ~0.35s)
    const k = 1 - Math.exp(-dt / (reduced ? 1 : 85));
    c.x += (cam.fly.x - c.x) * k; c.y += (cam.fly.y - c.y) * k;
    c.s = Math.exp(Math.log(c.s) + (Math.log(cam.fly.s) - Math.log(c.s)) * k);
    if (Math.abs(cam.fly.x - c.x) * c.s < 0.4 && Math.abs(cam.fly.y - c.y) * c.s < 0.4 && Math.abs(cam.fly.s / c.s - 1) < 0.002) { Object.assign(c, cam.fly); cam.fly = null; }
    else moving = true;
  }
  if (cam.targetS) {
    const [ax, ay] = cam.anchor;
    const [wx, wy] = renderer.toWorld(ax, ay);
    const k = 1 - Math.exp(-dt / (reduced ? 1 : 60));
    c.s = Math.exp(Math.log(c.s) + (Math.log(cam.targetS) - Math.log(c.s)) * k);
    const [wx2, wy2] = renderer.toWorld(ax, ay);
    c.x += wx - wx2; c.y += wy - wy2;
    if (Math.abs(cam.targetS / c.s - 1) < 0.002) cam.targetS = null; else moving = true;
  }
  if (Math.abs(cam.vx) + Math.abs(cam.vy) > 0.002) {
    c.x -= cam.vx * dt; c.y -= cam.vy * dt;
    const decay = Math.pow(0.996, dt); // momentum deceleration
    cam.vx *= decay; cam.vy *= decay;
    moving = true;
  } else { cam.vx = cam.vy = 0; }
  clampCam();
  renderer.time = t;
  renderer.moving = moving; // while the camera animates, the renderer scales its cached layer instead of redrawing it
  renderer.draw(viewState());
  renderer.drawMinimap($('#minimap'), viewState());
  if (moving || (ui.matches.size && !reduced) || ui.preview.add.size) requestDraw();
}
function clampCam() {
  const c = renderer.cam, b = tree.bounds, m = 2500;
  c.s = Math.min(Math.max(c.s, minScale()), 1.6);
  c.x = Math.min(Math.max(c.x, b.x0 - m), b.x1 + m);
  c.y = Math.min(Math.max(c.y, b.y0 - m), b.y1 + m);
}
function minScale() { const b = tree.bounds; return Math.min(renderer.w / (b.x1 - b.x0), renderer.h / (b.y1 - b.y0)) * 0.8; }
function flyTo(x, y, s) { cam.vx = cam.vy = 0; cam.targetS = null; cam.fly = { x, y, s: s ?? renderer.cam.s }; requestDraw(); }
function zoomBy(f, ax = renderer.w / 2, ay = renderer.h / 2) {
  cam.fly = null;
  cam.targetS = Math.min(Math.max((cam.targetS || renderer.cam.s) * f, minScale()), 1.6);
  cam.anchor = [ax, ay];
  requestDraw();
}
function fitAll() { const b = tree.bounds; flyTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, minScale() / 0.8 * 0.95); }
function goClass() { const n = tree.classStart.get(state.classIndex); if (n) flyTo(n.x, n.y, 0.28); }
function goAsc() { const n = state.ascId && tree.ascStart.get(state.ascId); if (n) flyTo(n.groupRef.x, n.groupRef.y, 0.32); else toast(t('toast.chooseAsc')); }

function viewState() {
  return { alloc: state.alloc, mastery: state.mastery, ws: state.ws, attr: state.attr, classIndex: state.classIndex, ascId: state.ascId, hover: ui.hover, preview: ui.preview, matches: ui.matches, focus: ui.focus, heat: ui.heat, jewels: ui.jewels, tattoos: ui.tattoos };
}

// ---------------------------------------------------------------- interaction
function clearPreview() { ui.preview = { add: new Set(), remove: new Set() }; }

function previewFor(node) {
  clearPreview();
  if (!node) return null;
  if (state.alloc.has(node.id)) {
    const orphans = tree.orphansOf(node, state);
    ui.preview.remove = new Set(orphans.map((n) => n.id));
    return { remove: orphans };
  }
  const path = tree.pathTo(node, state);
  if (path) ui.preview.add = new Set(path.map((n) => n.id));
  return { path };
}

function activate(node) {
  if (!node) return;
  if (engine && node.type !== 'classStart') {
    if (node.isAttribute && !state.alloc.has(node.id)) openAttr(node);
    else engineTree(state.alloc.has(node.id) ? 'dealloc_node' : 'alloc_node', { id: node.id });
    return;
  }
  if (state.alloc.has(node.id)) {
    const orphans = tree.orphansOf(node, state);
    commit(() => orphans.forEach((n) => state.alloc.delete(n.id)));
    toast(orphans.length > 1 ? t('toast.removedMany', { n: orphans.length }) : t('toast.removedOne', { name: node.name }), true);
    return;
  }
  const path = tree.pathTo(node, state);
  if (!path) {
    if (node.ascendancyName && node.ascendancyName !== state.ascId) toast(t('toast.otherAsc'));
    else if (node.type === 'classStart') toast(t('toast.changeClass'));
    else toast(t('toast.noPath'));
    return;
  }
  if (node.type === 'mastery') { openMastery(node, path); return; }
  if (node.isAttribute) { openAttr(node, path); return; }
  commit(() => allocPath(path));
  const pts = tree.countPoints(state);
  if (pts.main > pts.mainMax || pts.asc > pts.ascMax) toast(t('toast.overLimit'), true);
}

function allocPath(path) { for (const n of path) state.alloc.add(n.id); }

// With the engine, tree clicks are PoB2's own: AllocNode / DeallocNode in the weapon set mode, its tree view guards,
// SwitchAttributeNode. The planner adopts PoB2's resulting tree (one undo step) without sending it back.
async function engineTree(method, args) {
  try { adoptTree(await engine.call(method, { ...args, mode: ui.allocMode })); }
  catch (e) { toast(String(e).replace(/^(?:[\w ]*error: )+/i, '').replace(/\nstack traceback[\s\S]*/, ''), false, true); }
}
function adoptTree(t) {
  ui.pulling = true;
  commit(() => {
    state.alloc = new Set(t.alloc.filter((id) => tree.nodes.has(id) && tree.nodes.get(id).type !== 'classStart'));
    state.ws = new Map(Object.entries(t.ws || {})); state.attr = new Map(Object.entries(t.attr || {}));
  });
  ui.pulling = false;
  refreshEngine('tree');
}
// Hover preview from PoB2 (GetEffectiveAllocationPath / depends), replacing the planner's guess when it arrives
function enginePreview(node) {
  engine.call('alloc_path', { id: node.id, mode: ui.allocMode }, 'path').then((p) => {
    if (!p || ui.hover !== node) return;
    ui.preview = { add: new Set(p.add || []), remove: new Set(p.remove || []) };
    const foot = $('#tip footer'), n = (p.add || p.remove).length;
    if (foot && p.blocked) foot.innerHTML = `<span class="tip-blocked">${esc(p.blocked)}</span>`;
    else if (foot?.querySelector('.tip-cost')) foot.querySelector('.tip-cost').textContent = (p.remove ? '−' : '+') + tp('tip.points', n);
    requestDraw();
  }).catch(() => {});
}

// PoE2 attribute node: choose Strength, Dexterity or Intelligence (on allocation, or right click to change)
function openAttr(node, path) {
  const pop = $('#mastery');
  $('#tip').hidden = true;
  const cur = state.attr.get(node.id);
  pop.innerHTML = `<header><span class="eyebrow">${t('pop.attr')}</span><h3>${esc(node.name)}</h3></header>
    <ul role="listbox" aria-label="${t('pop.attrList')}">${ATTRS.map((a) => `
      <li><button type="button" role="option" class="attr-opt attr-${a.toLowerCase()}" data-attr="${a}" aria-selected="${a === cur}"><span class="eyebrow">${term('attr.' + a)}</span><br>${attrStats(node, a).map(statHTML).join('<br>')}</button></li>`).join('')}
    </ul>`;
  const [sx, sy] = renderer.toScreen(node.x, node.y);
  placeFloating(pop, sx, sy);
  pop.hidden = false;
  pop.querySelector(`[data-attr="${cur || 'Str'}"]`)?.focus();
  pop.onclick = (ev) => {
    const b = ev.target.closest('button[data-attr]');
    if (!b) return;
    const attr = b.dataset.attr;
    closeMastery();
    if (engine) { engineTree(state.alloc.has(node.id) ? 'set_attribute' : 'alloc_node', { id: node.id, attr }); return; }
    commit(() => { if (path) allocPath(path); state.attr.set(node.id, attr); });
  };
}

// PoB2's weapon set allocation mode (its point display toggle): new allocations go to set I or II
function setAllocMode(m) {
  ui.allocMode = ui.allocMode === m ? 0 : m;
  for (const b of $$('[data-action^="ws-"]')) b.setAttribute('aria-pressed', String(b.dataset.action === 'ws-' + ui.allocMode));
  toast(ui.allocMode ? t('toast.wsMode', { s: ui.allocMode === 1 ? 'I' : 'II' }) : t('toast.wsNormal'));
}

function openMastery(node, path) {
  const pop = $('#mastery');
  $('#tip').hidden = true;
  const taken = new Set([...state.mastery].filter(([id]) => state.alloc.has(id) && tree.nodes.get(id)?.name === node.name && id !== node.id).map(([, e]) => String(e)));
  pop.innerHTML = `<header><span class="eyebrow">${term('node.mastery')}</span><h3>${esc(node.name)}</h3></header>
    <ul role="listbox" aria-label="${t('pop.masteryList', { name: esc(node.name) })}">${node.masteryEffects.map((e) => `
      <li><button type="button" role="option" data-effect="${e.effect}" ${taken.has(String(e.effect)) ? `disabled title="${t('pop.taken')}"` : ''}>${e.stats.map(statHTML).join('<br>')}</button></li>`).join('')}
    </ul>`;
  const [sx, sy] = renderer.toScreen(node.x, node.y);
  placeFloating(pop, sx, sy);
  pop.hidden = false;
  pop.querySelector('button:not([disabled])')?.focus();
  pop.onclick = (ev) => {
    const b = ev.target.closest('button[data-effect]');
    if (!b) return;
    commit(() => { path.forEach((n) => state.alloc.add(n.id)); state.mastery.set(node.id, b.dataset.effect); });
    closeMastery();
  };
}
function closeMastery() { $('#mastery').hidden = true; }

function placeFloating(el, sx, sy) {
  el.style.visibility = 'hidden'; el.hidden = false;
  const host = $('#view-tree').getBoundingClientRect();
  const r = el.getBoundingClientRect();
  let x = sx + 22, y = sy + 18;
  if (x + r.width > host.width - 12) x = sx - r.width - 22;
  if (y + r.height > host.height - 12) y = Math.max(12, host.height - r.height - 12);
  el.style.transform = `translate(${Math.max(12, x)}px, ${Math.max(12, y)}px)`;
  el.style.visibility = '';
}

function statHTML(s) {
  return esc(s).replace(/(\+?-?\d+(?:\.\d+)?%?)/g, '<b>$1</b>');
}

function showTip(node, sx, sy, info) {
  const tip = $('#tip');
  if (!node) { tip.hidden = true; return; }
  const asc = node.ascendancyName ? tree.ascendancyList(state.classIndex).find((a) => a.id === node.ascendancyName)?.name || node.ascendancyName : '';
  const alloc = state.alloc.has(node.id);
  let body = '';
  if (node.type === 'mastery') {
    const chosen = state.mastery.get(node.id);
    body = `<ul class="tip-effects">${node.masteryEffects.map((e) => `<li class="${String(e.effect) === String(chosen) ? 'on' : ''}">${e.stats.map(statHTML).join('<br>')}</li>`).join('')}</ul>`;
  } else {
    body = `<ul class="tip-stats">${nodeStats(node, state).map((s) => `<li>${statHTML(s)}</li>`).join('')}</ul>`;
    const ws = state.ws.get(node.id);
    if (ws) body += `<p class="tip-ws ws-${ws}">${t('tip.weaponSet', { s: ws === 1 ? 'I' : 'II' })}</p>`;
    if (node.reminderText?.length) body += `<p class="tip-reminder">${node.reminderText.map(esc).join('<br>')}</p>`;
    if (node.flavourText) body += `<p class="tip-flavour">${esc(node.flavourText)}</p>`;
  }
  let foot = '';
  if (alloc) {
    const n = info?.remove?.length || 1;
    foot = `<span class="tip-cost remove">−${tp('tip.points', n)}</span><span>${t(n > 1 ? 'tip.removeMany' : 'tip.clickRemove')}</span>`;
  } else if (info?.path) {
    const n = info.path.length;
    const extra = info.path.length > 1 ? aggregate(info.path.slice(0, -1).flatMap((p) => p.stats || [])) : [];
    if (extra.length) body += `<div class="tip-path"><span class="eyebrow">${t('tip.onPath', { n: n - 1 })}</span><ul>${extra.slice(0, 6).map((e) => `<li>${statHTML(e.text)}</li>`).join('')}${extra.length > 6 ? `<li class="more">${t('tip.more', { n: extra.length - 6 })}</li>` : ''}</ul></div>`;
    foot = `<span class="tip-cost">+${tp('tip.points', n)}</span><span>${t(ui.touchArmed === node ? 'tip.tapAgain' : 'tip.clickAlloc')}</span>`;
  } else if (!tree.usable(node, state)) {
    foot = `<span>${t(node.ascendancyName ? 'tip.otherAsc' : 'tip.unavailable')}</span>`;
  } else foot = `<span>${t('tip.noPath')}</span>`;
  tip.className = 'tip t-' + node.type + (alloc ? ' is-alloc' : '');
  const tattoo = ui.tattoos?.[node.id];
  if (tattoo) body = `<p class="tip-tattoo">${t('tip.tattoo', { name: esc(node.name) })}</p><ul class="tip-stats">${(tattoo.stats || []).map((x) => `<li>${statHTML(x)}</li>`).join('')}</ul>`;
  if (node.isAttribute && alloc) foot += `<span class="tip-hint">${t('tip.swapAttr')}</span>`;
  tip.innerHTML = `<header><span class="eyebrow">${term('node.' + node.type)}${asc ? ' · ' + esc(asc) : ''}</span><h3>${esc(tattoo?.name || node.name)}</h3></header>${body}<div class="tip-pob"></div><footer>${foot}</footer>`;
  placeFloating(tip, sx, sy);
  if (engine) pobDiff(node, sx, sy);
}

// PoB's own "Allocating this node will give you" block (real DPS/defence deltas), fetched after a short hover.
let diffTimer;
function pobDiff(node, sx, sy) {
  clearTimeout(diffTimer);
  diffTimer = setTimeout(async () => {
    const lines = await engine.call('node_tooltip', { node: node.id }, 'tip').catch(() => null);
    const box = $('#tip .tip-pob');
    if (!lines || !box || ui.hover !== node || $('#tip').hidden) return; // hidden: a choice popup took its place
    const text = (l) => (l.runs || []).map(([t]) => t).join('');
    const start = lines.findIndex((l) => /^(Allocating|Unallocating|Removing)/.test(text(l)));
    if (start < 0) return;
    const rows = [];
    for (const l of lines.slice(start + 1)) { if (l.sep || /^Tip:/.test(text(l))) break; rows.push(l); }
    box.innerHTML = `<span class="eyebrow">${esc(text(lines[start]).replace(/:$/, ''))}</span>`
      + (rows.length ? `<ul>${rows.map((l) => /^(Allocating|Unallocating|Removing)/.test(text(l))
        ? `<li class="eyebrow sub">${esc(text(l).replace(/:$/, ''))}</li>`
        : `<li>${l.runs.map(([t, c]) => `<span style="color:${c}">${esc(t)}</span>`).join('')}</li>`).join('')}</ul>` : `<p class="muted">${t('tip.noChange')}</p>`);
    placeFloating($('#tip'), sx, sy);
  }, 140);
}

function bindCanvas() {
  const cv = $('#tree');
  const pointers = new Map();
  let press = null, pinch = null;
  const hist = [];

  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    cam.vx = cam.vy = 0; cam.fly = null;
    closeMastery();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: renderer.cam.s };
      press = null;
    } else press = { x: e.offsetX, y: e.offsetY, moved: false, type: e.pointerType };
    hist.length = 0;
  });
  cv.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (p) { p.px = p.x; p.py = p.y; p.x = e.offsetX; p.y = e.offsetY; }
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      cam.targetS = Math.min(Math.max(pinch.s * (d / pinch.d), minScale()), 1.6);
      cam.anchor = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      requestDraw();
      return;
    }
    if (press) {
      const dx = e.offsetX - press.x, dy = e.offsetY - press.y;
      if (!press.moved && Math.hypot(dx, dy) > (press.type === 'touch' ? 9 : 4)) { press.moved = true; cv.classList.add('grabbing'); hideHover(); }
      if (press.moved) {
        renderer.cam.x -= (e.offsetX - (p.px ?? e.offsetX)) / renderer.cam.s;
        renderer.cam.y -= (e.offsetY - (p.py ?? e.offsetY)) / renderer.cam.s;
        hist.push({ x: e.offsetX, y: e.offsetY, t: e.timeStamp });
        if (hist.length > 6) hist.shift();
        requestDraw();
      }
      return;
    }
    if (e.pointerType === 'mouse') hoverAt(e.offsetX, e.offsetY);
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    cv.classList.remove('grabbing');
    if (press && !press.moved && e.type === 'pointerup') {
      const n = renderer.hit(e.offsetX, e.offsetY);
      if (press.type === 'mouse') activate(n);
      else if (n && ui.touchArmed === n) { activate(n); ui.touchArmed = null; hideHover(); }
      else if (n) { ui.touchArmed = n; hoverAt(e.offsetX, e.offsetY); }
      else { ui.touchArmed = null; hideHover(); }
      if (press.type === 'mouse') hoverAt(e.offsetX, e.offsetY);
    } else if (press?.moved && hist.length > 1) {
      const a = hist[0], b = hist[hist.length - 1];
      const dt = b.t - a.t;
      if (dt > 0 && e.timeStamp - b.t < 60) { cam.vx = (b.x - a.x) / dt / renderer.cam.s; cam.vy = (b.y - a.y) / dt / renderer.cam.s; requestDraw(); }
    }
    press = null;
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !press) hideHover(); });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    zoomBy(Math.exp(-dy * 0.0016), e.offsetX, e.offsetY);
  }, { passive: false });
  cv.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // right click on an allocated attribute node: change its attribute (PoB2 has no tattoos)
    const n = renderer.hit(e.offsetX, e.offsetY);
    if (n?.isAttribute && state.alloc.has(n.id)) { hideHover(); openAttr(n, null); }
  });

  const mini = $('#minimap');
  const miniMove = (e) => { const [x, y] = renderer.miniToWorld(e.offsetX, e.offsetY); cam.fly = null; cam.vx = cam.vy = 0; renderer.cam.x = x; renderer.cam.y = y; requestDraw(); };
  mini.addEventListener('pointerdown', (e) => { mini.setPointerCapture(e.pointerId); miniMove(e); mini.onpointermove = miniMove; });
  mini.addEventListener('pointerup', () => (mini.onpointermove = null));
}

function hoverAt(x, y) {
  const n = renderer.hit(x, y);
  if (n !== ui.hover) {
    ui.hover = n;
    const info = previewFor(n && renderer.visible(n, viewState()) ? n : null);
    $('#tree').style.cursor = n ? 'pointer' : '';
    showTip(n, x, y, info);
    if (engine && info) enginePreview(n);
    requestDraw();
  } else if (n) placeFloating($('#tip'), x, y);
}
function hideHover() { ui.hover = null; clearPreview(); $('#tip').hidden = true; requestDraw(); }

// ---------------------------------------------------------------- search
function runSearch(q) {
  const list = tree.search(q).filter((n) => renderer.visible(n, viewState()));
  ui.matchList = list;
  ui.matches = new Set(list.map((n) => n.id));
  ui.focus = null;
  const out = $('#search-count');
  out.textContent = q.trim().length < 2 ? '' : list.length ? tp('tree.count', list.length) : t('tree.countNone');
  $('#search-nav').hidden = !list.length;
  requestDraw();
}
function stepSearch(dir) {
  const L = ui.matchList;
  if (!L.length) return;
  let i = L.findIndex((n) => n.id === ui.focus);
  i = (i + dir + L.length) % L.length;
  ui.focus = L[i].id;
  $('#search-count').textContent = t('tree.countPos', { i: i + 1, n: L.length });
  flyTo(L[i].x, L[i].y, Math.max(renderer.cam.s, 0.3));
}

// ---------------------------------------------------------------- side panel
function renderCharacter() {
  const cls = tree.classes[state.classIndex];
  $('#class-grid').innerHTML = tree.classes.map((c, i) => `
    <button type="button" class="class-btn a-${classAttr(c).replace(' ', '-')}" aria-pressed="${i === state.classIndex}" data-class="${i}">
      <span class="attr-dots" aria-hidden="true">${classAttr(c).split(' ').map((a) => `<i class="d-${a}"></i>`).join('')}</span>${esc(className(c.name))}
    </button>`).join('');
  const asc = tree.ascendancyList(state.classIndex);
  $('#asc-grid').innerHTML = asc.map((a, i) => `
    <button type="button" class="asc-btn" aria-pressed="${i + 1 === state.ascIndex}" data-asc="${i + 1}">
      <span class="asc-art" style="${ascArtStyle(a.id, 46)}" aria-hidden="true"></span>
      <span class="asc-name">${esc(a.name)}</span>
    </button>`).join('');
  $('#char-title').textContent = state.ascIndex ? asc[state.ascIndex - 1].name : className(cls.name);
  $('#char-sub').textContent = t('side.levelSub', { cls: className(cls.name), n: state.level });
  $('#level').value = state.level;
  $('#level-out').textContent = state.level;
  $('#go-asc').disabled = !state.ascId;
}

function ascArtStyle(id, size) {
  const { sheet: sh, c } = tree.poe2 ? tree.asset(tree.ascArt(id)) || tree.asset('Classes' + id) || {} : { sheet: tree.sprites.ascendancy, c: tree.sprites.ascendancy.coords['Classes' + id] };
  if (!c) return '';
  const k = size / c[2];
  return `background-image:url(../assets/tree/${sh.file});background-size:${sh.w * k}px ${sh.h * k}px;background-position:${-c[0] * k}px ${-c[1] * k}px`;
}

function renderSide() {
  const sum = summarize(tree, state);
  const pts = tree.countPoints(state);
  const meter = (v, max) => `<div class="meter ${v > max ? 'over' : ''}" role="meter" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${v}"><i style="--p:${Math.min(1, v / max)}"></i></div>`;
  $('#points').innerHTML = `
    <div class="pt"><div class="pt-row"><span>${t('side.passives')}</span><b class="num">${pts.main}<small>/${pts.mainMax}</small></b></div>${meter(pts.main, pts.mainMax)}</div>
    <div class="pt"><div class="pt-row"><span>${t('side.asc')}</span><b class="num">${pts.asc}<small>/${pts.ascMax}</small></b></div>${meter(pts.asc, pts.ascMax)}</div>
    ${pts.ws1 || pts.ws2 ? `<p class="pt-ws">${t('side.weaponSets')} <b class="ws-1 num">I ${pts.ws1}</b> · <b class="ws-2 num">II ${pts.ws2}</b></p>` : ''}`;
  $('#core').innerHTML = `
    <div class="pool life"><span>${term('stat.life')}</span><b class="num">${sum.ci ? '1 <small>CI</small>' : fmt(sum.life)}</b><small>${sum.incLife ? t('side.incLife', { n: sum.incLife }) : t('side.noIncLife')}</small></div>
    <div class="pool mana"><span>${term('stat.mana')}</span><b class="num">${fmt(sum.mana)}</b><small>${t('side.manaSub')}</small></div>
    <div class="attrs">
      <div class="attr str"><span>${term('attr.short.Str')}</span><b class="num">${sum.str}</b></div>
      <div class="attr dex"><span>${term('attr.short.Dex')}</span><b class="num">${sum.dex}</b></div>
      <div class="attr int"><span>${term('attr.short.Int')}</span><b class="num">${sum.int}</b></div>
    </div>
    <div class="res">${['Fire', 'Cold', 'Lightning', 'Chaos'].map((el) => `<div class="r r-${el.toLowerCase()}"><span>${term('element.' + el)}</span><b class="num">+${sum.res[el]}%</b></div>`).join('')}</div>
    <p class="hint">${t('side.hint', { link: `<button type="button" class="linkish" data-goto="build">${t('nav.build')}</button>` })}</p>`;
  $('#keystones').innerHTML = sum.keystones.length
    ? sum.keystones.map((k) => `<button type="button" class="chip" data-focus="${k.id}">${esc(k.name)}</button>`).join('')
    : `<span class="muted">${t('side.noKeystones')}</span>`;
  const byCat = {};
  for (const e of sum.agg) (byCat[e.cat] ||= []).push(e);
  const order = ['off', 'def', 'life', 'attr', 'misc'];
  const f = ($('#stat-filter').value || '').toLowerCase();
  const body = order.filter((c) => byCat[c]?.length).map((c) => {
    const rows = byCat[c].filter((e) => !f || e.text.toLowerCase().includes(f)).sort((a, b) => a.text.localeCompare(b.text));
    if (!rows.length) return '';
    return `<details open><summary><span>${t(CAT_LABEL[c])}</span><small class="num">${rows.length}</small></summary><ul>${rows.map((e) => `<li>${statHTML(e.text)}</li>`).join('')}</ul></details>`;
  }).join('');
  $('#stat-list').innerHTML = body || `<div class="empty"><p>${t(state.alloc.size ? 'side.noMatch' : 'side.empty')}</p></div>`;
}

// ---------------------------------------------------------------- import / export
// ctx (from Builds prontas, gde/builds.js importContext): { name, code, guides: [{ label, url }] } of a ready build
function openImport(ctx = null) {
  const d = $('#import-dialog');
  $('#import-error').hidden = true;
  $('#import-code').value = ctx?.code ?? '';
  const src = $('#import-source');
  src.hidden = !ctx;
  src.innerHTML = ctx ? `<p>${t('import.fromBuild', { name: esc(ctx.name) })}</p>${ctx.guides.length ? `<div class="import-guides">${ctx.guides.map((g) => `<button type="button" class="btn ghost" data-url="${esc(g.url)}">${esc(g.label)} ↗</button>`).join('')}</div>` : ''}` : '';
  d.showModal();
  $('#import-code').focus();
}
async function doImport(ev) {
  ev.preventDefault();
  const btn = $('#import-go');
  const err = $('#import-error');
  const code = $('#import-code').value;
  if (!code.trim()) { err.textContent = t('import.empty'); err.hidden = false; return; }
  btn.disabled = true; btn.textContent = t('import.going');
  if (engine) {
    try {
      await engine.call('load_code', { code: code.trim() });
      $('#import-dialog').close();
      await pullTree();
      if (groupOf(ui.view) !== 'build') setView('tree'); // imported from the Exilado tabs (Builds prontas)
      goClass();
      toast(t('toast.imported'));
    } catch (e) { err.textContent = String(e).replace(/^.*?error: /i, ''); err.hidden = false; }
    finally { btn.disabled = false; btn.textContent = t('import.go'); }
    return;
  }
  try {
    const xml = await decodeCode(code);
    const b = parseBuild(xml);
    b.classIndex = tree.classIndexOf(b.classIndex); // the build stores PoB2's classId
    if (b.classIndex < 0 || b.classIndex >= tree.classes.length) throw new Error(t('import.badClass'));
    ui.imported = b;
    commit(() => {
      state.classIndex = b.classIndex; state.ascIndex = b.ascIndex; state.ascId = tree.ascendancyId(b.classIndex, b.ascIndex);
      state.level = Math.min(100, Math.max(1, b.level));
      state.alloc = new Set(b.nodes.filter((id) => tree.nodes.has(id) && tree.nodes.get(id).type !== 'classStart'));
      state.mastery = new Map(b.mastery);
    });
    const missing = b.nodes.filter((id) => !tree.nodes.has(id)).length;
    $('#import-dialog').close();
    renderBuild();
    if (groupOf(ui.view) !== 'build') setView('tree');
    goClass();
    toast(t('toast.importedWeb', { tree: b.treeVersion && b.treeVersion !== tree.version.replace('.', '_') ? t('toast.importTree', { from: b.treeVersion.replace('_', '.'), to: tree.version }) : '',
      missing: missing ? t('toast.importMissing', { n: missing }) : '' }));
  } catch (e) {
    err.textContent = e.message; err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = t('import.go'); }
}
async function doExport() {
  try {
    const code = engine ? (await engine.call('export')).code : await encodeCode(serializeBuild(ui.imported, state, tree));
    await navigator.clipboard.writeText(code);
    toast(t('toast.exported'));
  } catch (e) { toast(t('toast.copyFail', { err: e.message }), false, true); }
}
async function doShare() {
  try { await navigator.clipboard.writeText(location.href); toast(t('toast.shared')); }
  catch { toast(t('toast.shareFail'), false, true); }
}

// ---------------------------------------------------------------- build view
// "R-R-G B" -> linked groups of coloured sockets
function socketPips(sockets) {
  if (!sockets) return '';
  const groups = sockets.trim().split(/\s+/).map((grp) => grp.split('-').map((c) => `<i class="sock s-${c.toLowerCase()}"></i>`).join('<b class="link"></b>'));
  return `<div class="sockets" aria-label="Sockets ${esc(sockets)}">${groups.map((g) => `<span>${g}</span>`).join('')}</div>`;
}

function renderBuild() {
  const root = $('#view-build');
  const b = ui.imported;
  if (!b) {
    root.innerHTML = `<div class="empty-state">
      <div class="glyph" aria-hidden="true">${icon('import', 28)}</div>
      <h2>${t('build.emptyTitle')}</h2>
      <p>${t('build.emptyText')}</p>
      <button type="button" class="btn primary" data-action="import">${icon('import')}${t('build.emptyCta')}</button>
    </div>`;
    return;
  }
  const S = b.stats;
  const has = (k) => S[k] !== undefined && !Number.isNaN(S[k]);
  const dpsKey = ['FullDPS', 'CombinedDPS', 'TotalDPS', 'TotalDotDPS'].find((k) => has(k) && S[k] > 0);
  const tiles = [
    dpsKey && ['DPS', S[dpsKey], dpsKey === 'FullDPS' ? 'Full DPS' : dpsKey === 'CombinedDPS' ? 'Combined DPS' : 'Hit DPS', 'dps'],
    has('Life') && [term('stat.life'), S.Life, has('LifeUnreserved') ? t('build.free', { n: fmt(S.LifeUnreserved) }) : '', 'life'],
    has('EnergyShield') && S.EnergyShield > 0 && [term('stat.es'), S.EnergyShield, '', 'es'],
    has('Mana') && [term('stat.mana'), S.Mana, has('ManaUnreserved') ? t('build.free', { n: fmt(S.ManaUnreserved) }) : '', 'mana'],
    has('TotalEHP') && ['EHP', S.TotalEHP, 'Effective Hit Pool', 'ehp'],
    has('PhysicalMaximumHitTaken') && [t('build.maxPhys'), S.PhysicalMaximumHitTaken, '', 'phys'],
  ].filter(Boolean);
  const res = ['Fire', 'Cold', 'Lightning', 'Chaos'].filter((el) => has(el + 'Resist'));
  const known = new Set(['Life', 'EnergyShield', 'Mana', 'TotalEHP', 'PhysicalMaximumHitTaken', 'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist', dpsKey]);
  const rows = gamedata.displayStats.filter(([k]) => has(k) && !known.has(k) && S[k] !== 0);
  const asc = tree.ascendancyList(state.classIndex)[state.ascIndex - 1];
  const gemColor = (g) => (gamedata.gems[g.name] || gamedata.gems[g.name.replace(/ Support$/, '')] || ['w'])[0];
  // Socket groups belong to the item in their slot; the rest (item-granted, no slot) are listed apart.
  const equipped = new Set(b.slots.map((s) => s.slot));
  const groups = b.skills.map((s, i) => ({ ...s, index: i + 1 }));
  const groupsFor = (slot) => groups.filter((s) => s.slot === slot);
  const loose = groups.filter((s) => !s.slot || !equipped.has(s.slot));
  const skillGroup = (s) => `
        <div class="sk ${s.enabled ? '' : 'off'} ${s.index === b.mainGroup ? 'main' : ''}">
          <div class="sk-head"><span>${esc(s.label || s.gems.find((g) => !g.support && !/Support$/.test(g.name))?.name || t('build.group', { n: s.index }))}</span>${s.index === b.mainGroup ? `<em>${t('build.main')}</em>` : s.enabled ? '' : `<em class="dim">${t('build.disabled')}</em>`}</div>
          <ul>${s.gems.map((g) => `<li class="${g.enabled ? '' : 'off'}"><i class="gem g-${gemColor(g)}" aria-hidden="true"></i><span>${esc(g.name)}</span><small class="num">${g.level}${g.quality ? '/' + g.quality : ''}</small></li>`).join('')}</ul>
        </div>`;
  root.innerHTML = `
    <header class="build-head">
      <div class="build-id">
        ${asc ? `<span class="asc-art lg" style="${ascArtStyle(asc.id, 84)}" aria-hidden="true"></span>` : ''}
        <div><span class="eyebrow">${t('build.eyebrow', { v: esc((b.treeVersion || tree.version).replace('_', '.')) })}</span>
        <h2>${esc(asc ? asc.name : className(tree.classes[state.classIndex].name))} <small>${t('build.level', { n: b.level })}</small></h2>
        <p class="muted">${esc(b.skills[b.mainGroup - 1]?.gems.find((g) => !g.support)?.name || t('build.noMain'))}</p></div>
      </div>
      <div class="build-actions"><button type="button" class="btn" data-goto="tree">${icon('tree')}${t('build.viewTree')}</button><button type="button" class="btn primary" data-action="export">${icon('copy')}${t('build.copyCode')}</button></div>
    </header>
    <section class="tiles" aria-label="${t('build.tiles')}">${tiles.map(([l, v, sub, cls]) => `<div class="tile ${cls}"><span>${l}</span><b class="num">${fmt(v, v < 100 ? 1 : 0)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`).join('')}
      ${res.length ? `<div class="tile res-tile"><span>${term('stat.resists')}</span><div class="res">${res.map((el) => `<div class="r r-${el.toLowerCase()}"><span>${term('element.' + el)}</span><b class="num ${S[el + 'Resist'] < (el === 'Chaos' ? 0 : 75) ? 'low' : ''}">${fmt(S[el + 'Resist'])}%</b></div>`).join('')}</div></div>` : ''}
    </section>
    <div class="build-cols">
      <section class="panel"><h3>${t('build.gear')}</h3><div class="items">${b.slots.map(({ slot, item }) => `
        <article class="item r-${item.rarity.toLowerCase()}"><header><span class="slot">${esc(slotPt(slot))}</span><h4>${esc(item.name)}</h4>${item.base ? `<p>${esc(item.base)}</p>` : ''}${socketPips(item.sockets)}</header>
        ${groupsFor(slot).map(skillGroup).join('')}
        ${item.implicits.length ? `<ul class="impl">${item.implicits.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
        <ul>${item.mods.slice(0, 10).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>${item.flags?.length ? `<p class="flags">${item.flags.map(esc).join(' · ')}</p>` : ''}</article>`).join('') || `<p class="muted">${t('build.noItems')}</p>`}
        ${loose.length ? `<article class="item loose"><header><span class="slot">${t('build.noSlot')}</span><h4>${t('build.looseGems')}</h4><p>${t('build.looseHint')}</p></header>${loose.map(skillGroup).join('')}</article>` : ''}</div></section>
      <section class="panel"><h3>${t('build.allNumbers')}</h3>${rows.length ? `<table class="stat-table"><tbody>${rows.map(([k, label, f]) => `<tr><th scope="row">${esc(label)}</th><td class="num">${fmt(S[k], /\.\d/.test(f) ? 2 : 0)}${f.includes('%%') ? '%' : f.endsWith('s') ? 's' : ''}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${t('build.noStats')}</p>`}
      ${b.notes ? `<h3>${t('build.notes')}</h3><pre class="notes">${pobTextHTML(b.notes)}</pre>` : ''}</section>
    </div>`;
}

// ---------------------------------------------------------------- shell
const ICONS = {
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.5"/><path d="M12 17h.01"/>',
  import: '<path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  compare: '<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/><path d="M10 12h4"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  tree: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v5m0 0-6 5m6-5 6 5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4"/>',
  home: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/>',
  crown: '<path d="m3 8 4 4 5-7 5 7 4-4-2 11H5z"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  gem: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M12 21 8 9l4-6 4 6z"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2m4 0h2M8 16h2m4 0h2"/>',
  sliders: '<path d="M4 6h10m4 0h2M4 12h4m4 0h8M4 18h12m4 0h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  note: '<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4M8 12h8M8 16h6"/>',
  folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v6h8V3M7 21v-7h10v7"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M14 9.5h-3a1.5 1.5 0 0 0 0 3h2a1.5 1.5 0 0 1 0 3h-3M12 7.5v1.8M12 15.5v1.8"/>',
  book: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7h6"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5l-9.4 9.4a2.1 2.1 0 0 1-3-3z"/><path d="M14.7 6.3 17 4l3 3-2.3 2.3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c1.4 0 2-1 2-2 0-1.5-1.5-1.7-1.5-3 0-1.1.9-2 2-2H17a4 4 0 0 0 4-4c0-4-4-7-9-7z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  bolt: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  popout: '<path d="M14 4h6v6M20 4l-8 8"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
export function icon(name, size = 18) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

let toastTimer;
function toast(msg, withUndo = false, isError = false) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${withUndo ? `<button type="button" data-action="undo">${t('toast.undo')}</button>` : ''}`;
  el.classList.toggle('err', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), withUndo ? 5000 : 3200);
}

// ---------------------------------------------------------------- language (header globe button, every tab)
function renderVersions() {
  $('#tree-version').textContent = t('side.treeBadge', { v: tree.version });
  // game version from PoB2's tree data (latest tree), never a hardcoded league
  $('#game-version').textContent = 'PoE2 ' + tree.version;
}
function renderLangMenu() {
  const cur = getLang(), m = $('#lang-menu');
  m.setAttribute('aria-label', t('lang.menu'));
  m.innerHTML = LANGS.map((l) => `<button type="button" role="menuitemradio" aria-checked="${l === cur}" data-lang="${l}" lang="${l === 'en' ? 'en' : 'pt-BR'}">${esc(LANG_NAMES[l])}</button>`).join('')
    + `<p>${esc(t('lang.note'))}</p>`;
}
function langMenu(open) {
  const m = $('#lang-menu'), b = $('#lang-btn');
  if (open === undefined) open = m.hidden;
  if (open) renderLangMenu();
  m.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
  if (open) (m.querySelector('[aria-checked="true"]') || m.querySelector('button'))?.focus();
}
function langMenuKeys(e) {
  const items = $$('#lang-menu button'), i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); langMenu(false); $('#lang-btn').focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1]?.focus(); }
  else if (e.key === 'Tab') langMenu(false);
}
// ---------------------------------------------------------------- colour theme (header palette button)
function renderThemeMenu() {
  const cur = getTheme(), m = $('#theme-menu');
  m.setAttribute('aria-label', t('theme.menu'));
  m.innerHTML = THEMES.map(([id, key, [a, b]]) => `<button type="button" role="menuitemradio" aria-checked="${id === cur}" data-theme-id="${id}"><i class="sw" style="--a:${a};--b:${b}"></i>${esc(t(key))}</button>`).join('');
}
function themeMenu(open) {
  const m = $('#theme-menu'), b = $('#theme-btn');
  if (open === undefined) open = m.hidden;
  if (open) renderThemeMenu();
  m.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
  if (open) (m.querySelector('[aria-checked="true"]') || m.querySelector('button'))?.focus();
}
function themeMenuKeys(e) {
  const items = $$('#theme-menu button'), i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); themeMenu(false); $('#theme-btn').focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1]?.focus(); }
  else if (e.key === 'Tab') themeMenu(false);
}
function pickTheme(id) {
  setTheme(id);
  requestDraw();
  toast(t('theme.set', { name: t(THEMES.find(([x]) => x === id)[1]) }));
}

// ---------------------------------------------------------------- command palette (Ctrl+K)
// Entries are built on every open, so they follow the mode (engine or web), the language and the class.
function paletteItems() {
  const G = { tab: t('cmdk.g.tabs'), tool: t('cmdk.g.tools'), act: t('cmdk.g.actions'), look: t('cmdk.g.look'), node: t('cmdk.g.nodes') };
  const out = [];
  const label = (b) => (b.textContent || '').trim();
  for (const b of $$('.tabs [data-goto]')) {
    const v = b.dataset.goto;
    if (!usable(v)) continue;
    out.push({ group: G.tab, label: label(b), hint: b.dataset.g === 'gde' ? t('nav.gde') : t('nav.build'), icon: b.dataset.icon || 'search', keys: v, run: () => setView(v) });
  }
  for (const [k, , key] of TOOL_TABS) out.push({ group: G.tool, label: t(key), hint: t('nav.tools'), icon: 'wrench', keys: k, run: () => { selectTool(k); setView('tools'); } });
  const act = (key, ic, run, opts = {}) => out.push({ group: G.act, label: t(key), icon: ic, run, ...opts });
  act('cmdk.a.import', 'import', () => openImport());
  act('cmdk.a.export', 'copy', doExport);
  if (engine) {
    act('cmdk.a.new', 'plus', () => engineAction('new-build'));
    act('cmdk.a.open', 'folder', () => engineAction('open-build'));
    act('cmdk.a.save', 'save', () => engineAction('save-build'));
    act('cmdk.a.options', 'sliders', () => openPobPopup('options_open'));
    if (!popView && TAB_VIEWS.includes(ui.view)) act('cmdk.a.popout', 'popout', () => openTabWindow(ui.view));
    act('cmdk.a.timeless', 'search', () => openPobPopup('timeless_open'), { min: 1 });
    act('cmdk.a.treeImport', 'link', () => openPobPopup('tree_link_open'), { min: 1 });
    act('cmdk.a.treeExport', 'link', () => openPobPopup('tree_link_open', { export: true }), { min: 1 });
  }
  act('cmdk.a.undo', 'undo', undo, { kbd: 'Ctrl Z', min: 1 });
  act('cmdk.a.redo', 'redo', redo, { kbd: 'Ctrl Y', min: 1 });
  act('cmdk.a.fit', 'fit', () => { setView('tree'); fitAll(); }, { kbd: '0', min: 1 });
  act('cmdk.a.class', 'home', () => { setView('tree'); goClass(); }, { kbd: 'C', min: 1 });
  act('cmdk.a.settings', 'gear', () => openSettings({ toast, icon }));
  act('cmdk.a.help', 'help', openHelp);
  if (native.full()) act('cmdk.a.update', 'download', () => openUpdate(null));
  for (const [id, key] of THEMES) out.push({ group: G.look, label: t('cmdk.theme', { name: t(key) }), icon: 'palette', keys: 'theme tema ' + id, hint: id === getTheme() ? t('cmdk.current') : '', run: () => pickTheme(id) });
  for (const l of LANGS) out.push({ group: G.look, label: t('cmdk.lang', { name: LANG_NAMES[l] }), icon: 'globe', keys: 'language idioma ' + l, hint: l === getLang() ? t('cmdk.current') : '', min: 1, run: () => { if (l !== getLang()) setLang(l); } });
  // tree: keystones and notables (the current class's ascendancy notables too), listed once the query has 2 letters
  if (tree) {
    for (const n of tree.nodes.values()) {
      if (!n.name || !(n.isKeystone || n.isNotable) || n.isMastery) continue;
      if (n.ascendancyName && n.ascendancyName !== state.ascId) continue;
      out.push({ group: G.node, label: n.name, hint: (n.stats || []).join(' · '), icon: n.isKeystone ? 'crown' : 'tree', keys: (n.stats || []).join(' '), min: 2,
        run: () => { setView('tree'); ui.focus = n.id; ui.matches = new Set([n.id]); flyTo(n.x, n.y, 0.4); requestDraw(); } });
    }
  }
  return out;
}

// a mode change re-renders the open view and the shell; static [data-i18n] text is refilled by setLang itself
function langChanged() {
  if (!tree) return;
  renderVersions();
  renderSide();
  renderCharacter();
  if (engine) renderSidebar($('#pob-side'));
  if (!$('#lang-menu').hidden) renderLangMenu();
  const f = document.activeElement;
  setView(ui.view);
  f?.focus?.({ preventScroll: true }); // setView moves focus to #main; keep it on the language button
}

// Tab groups: "Build" (planner tabs) and "Exilado" (Guia do Exilado tools, data-g="gde"). A view's group comes from
// its tab button; each group remembers its last view, and both survive reloads.
const NAV = STORE + ':nav';
const nav = { build: 'tree', gde: 'regex' };
const tabFor = (v) => $(`.tabs [data-goto="${v}"]`);
const groupOf = (v) => tabFor(v)?.dataset.g || 'build';
// a tab hidden in this mode (engine-only without the engine, web-only with it) is not a valid target
const usable = (v) => { const b = tabFor(v); return !!b && !(b.classList.contains('engine-only') && !engine) && !(b.classList.contains('web-only') && engine); };
function setGroup(g) {
  const v = usable(nav[g]) ? nav[g] : $$('.tabs [data-goto]').map((b) => b.dataset.goto).find((x) => groupOf(x) === g && usable(x));
  if (v) setView(v);
}
const GDE_VIEWS = { campaign: renderCampaign, mybuild: renderMyBuild, regex: renderRegex, maps: renderMaps, economy: renderEconomy, guides: renderGuides, builds: renderBuilds, tools: renderTools };

/** A guide's "go to" button ({ view, cat?, tool? } from guides-core parseRoute): opens that tab, on that tool. */
function gdeGoto(r) {
  if (typeof r === 'string') r = { view: r }; // Campanha passes a view name
  if (!r || !GDE_VIEWS[r.view] || !usable(r.view)) return;
  if (r.view === 'regex' && r.cat) selectRegexCat(r.cat);
  if (r.view === 'tools' && r.tool) selectTool(r.tool);
  setView(r.view);
}

function setView(v) {
  // a torn-off window shows its one tab: a link to another tab opens it in the main window
  if (popView && v !== popView) { gotoMain(v); return; }
  ui.view = v;
  const g = groupOf(v);
  nav[g] = v;
  document.body.dataset.group = g;
  for (const b of $$('[data-tabgroup]')) b.setAttribute('aria-pressed', String(b.dataset.tabgroup === g));
  if (!popView) { try { localStorage.setItem(NAV, JSON.stringify({ group: g, ...nav })); } catch { /* storage unavailable */ } }
  $('#popout').hidden = !engine || !!popView || !TAB_VIEWS.includes(v);
  syncUndoButtons();
  for (const b of $$('[data-goto]').filter((b) => b.closest('.tabs'))) {
    b.setAttribute('aria-current', b.dataset.goto === v ? 'page' : 'false');
    if (b.dataset.goto === v) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // the tab strip scrolls when narrow
  }
  for (const s of $$('.view')) s.hidden = s.id !== 'view-' + v;
  document.body.dataset.view = v;
  if (v === 'build') renderBuild();
  if (v === 'tree') { renderer.resize(); requestDraw(); }
  renderEngineView(v);
  GDE_VIEWS[v]?.($('#view-' + v), { toast, engine, goto: gdeGoto }); // Exilado tabs also work without the engine
  $('#main').focus({ preventScroll: true });
}

function renderEngineView(v) {
  const ev = { skills: renderSkills, items: renderItems, calcs: renderCalcs, config: renderConfig, notes: renderNotes,
    optimize: (r) => renderOptimize(r, { icon, setView, focusNode: (id) => { const n = tree.nodes.get(id); if (n) { ui.focus = n.id; ui.matches = new Set([n.id]); flyTo(n.x, n.y, 0.4); requestDraw(); } }, allocNode: (id) => engineTree('alloc_node', { id }), afterSkills: () => { refreshEngine('skills'); syncUndoButtons(); }, afterItems: () => { refreshEngine('items'); syncUndoButtons(); }, toast }),
    import: (r) => renderSurface(r, 'import'), party: (r) => renderSurface(r, 'party'), compare: (r) => renderSurface(r, 'compare') }[v];
  if (ev && engine) ev($('#view-' + v));
}

// Another window changed the build: pull what changed from the engine and redraw the open tab. A tree change (or a
// whole new build) is pulled into the planner too.
async function remoteEdit(kind) {
  if (['tree', 'load', 'level'].includes(kind)) await pullTree(true);
  else await refreshEngine(kind, true);
  if (ui.view !== 'tree' && ui.view !== 'build' && document.body.dataset.group !== 'gde') renderEngineView(ui.view);
  syncUndoButtons();
}

let palette = null;
function bindShell() {
  document.addEventListener('click', (e) => {
    if (!$('#lang-menu').hidden && !e.target.closest('.lang-wrap')) langMenu(false);
    if (!$('#theme-menu').hidden && !e.target.closest('.lang-wrap')) themeMenu(false);
    const th = e.target.closest('[data-theme-id]');
    if (th) { themeMenu(false); $('#theme-btn').focus(); pickTheme(th.dataset.themeId); return; }
    const lb = e.target.closest('[data-lang]');
    if (lb) { langMenu(false); $('#lang-btn').focus(); if (lb.dataset.lang !== getLang()) setLang(lb.dataset.lang); return; }
    const g = e.target.closest('[data-goto]');
    if (g) { setView(g.dataset.goto); return; }
    const tg = e.target.closest('[data-tabgroup]');
    if (tg) { setGroup(tg.dataset.tabgroup); return; }
    const a = e.target.closest('[data-action]');
    if (a) {
      const act = a.dataset.action;
      ({ lang: () => langMenu(), theme: () => themeMenu(), cmdk: () => palette.open(), settings: () => openSettings({ toast, icon }), help: openHelp, import: () => openImport(a.dataset.build ? importContext(a.dataset.build) : null), export: doExport, share: doShare, undo, redo, 'zoom-in': () => zoomBy(1.4), 'zoom-out': () => zoomBy(1 / 1.4), fit: fitAll, 'go-class': goClass, 'go-asc': goAsc, 'ws-1': () => setAllocMode(1), 'ws-2': () => setAllocMode(2),
        reset: () => { commit(() => { state.alloc = new Set(); state.mastery = new Map(); }); toast(t('toast.treeReset'), true); },
        'search-prev': () => stepSearch(-1), 'search-next': () => stepSearch(1),
        'toggle-side': () => document.body.classList.toggle('side-open'),
        timeless: () => engine && openPobPopup('timeless_open'),
        'tree-import': () => engine && openPobPopup('tree_link_open'), 'tree-export': () => engine && openPobPopup('tree_link_open', { export: true }), 'pob-options': () => engine && openPobPopup('options_open'), popout: () => openTabWindow(ui.view), 'new-build': () => engineAction('new-build'), 'open-build': () => engineAction('open-build'), 'save-build': () => engineAction('save-build') })[act]?.();
      return;
    }
    const c = e.target.closest('[data-class]');
    if (c) {
      const ci = Number(c.dataset.class);
      if (ci === state.classIndex) return;
      const had = state.alloc.size;
      commit(() => { state.classIndex = ci; state.ascIndex = 0; state.ascId = null; state.alloc = new Set(); state.mastery = new Map(); });
      goClass();
      if (had) toast(t('toast.classChanged', { name: className(tree.classes[ci].name) }), true);
      return;
    }
    const as = e.target.closest('[data-asc]');
    if (as) {
      const ai = Number(as.dataset.asc) === state.ascIndex ? 0 : Number(as.dataset.asc);
      commit(() => {
        for (const id of [...state.alloc]) if (tree.nodes.get(id)?.ascendancyName) state.alloc.delete(id);
        state.ascIndex = ai; state.ascId = tree.ascendancyId(state.classIndex, ai);
      });
      return;
    }
    const f = e.target.closest('[data-focus]');
    if (f) { const n = tree.nodes.get(f.dataset.focus); if (n) { setView('tree'); ui.focus = n.id; ui.matches = new Set([n.id]); flyTo(n.x, n.y, 0.4); } }
  });
  $('#level').addEventListener('input', (e) => { state.level = Number(e.target.value); $('#level-out').textContent = state.level; renderSide(); $('#char-sub').textContent = t('side.levelSub', { cls: className(tree.classes[state.classIndex].name), n: state.level }); });
  $('#level').addEventListener('change', () => { save(); if (engine) engine.call('set_level', { level: state.level }).then(() => refreshEngine('level')); });
  $('#stat-filter').addEventListener('input', renderSide);
  const si = $('#search');
  si.addEventListener('input', () => runSearch(si.value));
  si.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); stepSearch(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') { si.value = ''; runSearch(''); si.blur(); } });
  $('#lang-menu').addEventListener('keydown', langMenuKeys);
  $('#theme-menu').addEventListener('keydown', themeMenuKeys);
  palette = initPalette({ t, icon, items: paletteItems });
  onLangChange(langChanged);
  $('#import-form').addEventListener('submit', doImport);
  $('#import-dialog').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) { e.currentTarget.close(); return; }
    const u = e.target.closest('[data-url]')?.dataset.url; // a ready build's guide: system browser (open_url allowlist)
    if (u) { if (native.full()) native.call('open_url', { url: u }).catch(() => toast(t('builds.x.linkFail'), false, true)); else window.open(u, '_blank', 'noopener,noreferrer'); }
  });
  $('#import-cancel').addEventListener('click', () => $('#import-dialog').close());
  document.addEventListener('keydown', (e) => {
    const typing = e.target.matches?.('input, textarea, select');
    if (document.body.dataset.group === 'gde') return; // planner shortcuts must not act from the Exilado tabs
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); }
    else if (e.key === 'Escape') { closeMastery(); hideHover(); document.body.classList.remove('side-open'); }
    else if (typing) return;
    else if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key === 'f')) { e.preventDefault(); setView('tree'); si.focus(); si.select(); }
    else if (ui.view !== 'tree') return;
    else if (e.key === '+' || e.key === '=') zoomBy(1.4);
    else if (e.key === '-') zoomBy(1 / 1.4);
    else if (e.key === '0') fitAll();
    else if (e.key.toLowerCase() === 'c') goClass();
    else if (e.key.toLowerCase() === 'a') goAsc();
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#mastery') && !e.target.closest('#tree')) closeMastery(); });
  new ResizeObserver(() => { renderer.resize(); requestDraw(); }).observe($('#tree'));
  $$('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, Number(el.dataset.size) || 18)));
}

async function boot() {
  applyI18n(); // index.html ships the pt text; 'en' mode swaps it before the tree loads
  if (popView) {
    document.body.classList.add('pop');
    document.title = t('nav.' + popView) + ' — Umbra Forge 2';
  }
  const status = $('#boot');
  try {
    [tree, gamedata] = await Promise.all([loadTree('../assets/tree/tree.json'), fetch('../assets/tree/gamedata.json').then((r) => r.json()).catch(() => gamedata)]);
  } catch (e) {
    status.innerHTML = `<p>${t('boot.fail')}</p><p class="muted">${t('boot.failHint', { err: esc(e.message) })}</p>`;
    return;
  }
  renderer = new Renderer($('#tree'), tree);
  renderer.onNeedsDraw = requestDraw;
  window.__forge = { renderer, tree, state }; // debug handle for devtools
  renderVersions();
  bindShell();
  bindCanvas();
  let restored = false;
  const hash = !popView && location.hash.match(/#b=([\w-]+)/);
  try { if (hash) { restore(unpackShare(hash[1])); restored = true; } } catch { /* bad link, fall back */ }
  if (!restored) { try { const s = localStorage.getItem(STORE); if (s) restore(s); } catch { /* ignore */ } }
  if (!tree.classes[state.classIndex]) { state.classIndex = 0; state.ascIndex = 0; } // saved state from another tree
  state.ascId = tree.ascendancyId(state.classIndex, state.ascIndex);
  renderer.resize();
  const start = tree.classStart.get(state.classIndex);
  Object.assign(renderer.cam, { x: start.x, y: start.y, s: 0.06 });
  if (engine) {
    document.body.classList.add('engine');
    mountPowerPanel($('#power-panel'), {
      setHeat: (h) => { ui.heat = h; requestDraw(); },
      focusNode: (id) => { const n = tree.nodes.get(id); if (n) { ui.focus = n.id; ui.matches = new Set([n.id]); flyTo(n.x, n.y, 0.4); } },
    });
    initEngineViews({ toast, icon, onChanged: refreshEngine, getTree: () => tree,
      // a set switch can change tree, items, skills and config at once: pull the tree, redraw the open view
      onSets: async () => { await pullTree(); if (['skills', 'items', 'calcs', 'optimize', 'config', 'party', 'compare', 'import'].includes(ui.view)) setView(ui.view); } });
    onBroadcast((m) => {
      if (m.type === 'edited') remoteEdit(m.kind).catch(() => {});
      else if (m.type === 'goto' && !popView) setView(m.view);
    });
    // Reopen the last session's full build (items, gems, config) when there is one; a torn-off window takes the
    // engine's build as the main window left it.
    let xml = null;
    try { xml = localStorage.getItem(STORE + ':xml'); } catch { /* ignore */ }
    try {
      if (popView) await pullTree(true);
      else if (xml) { await engine.call('load_xml', { xml, name: localStorage.getItem(STORE + ':name') || 'Build' }); await pullTree(); }
      else changed();
    } catch (e) { toast('PoB: ' + e, false, true); changed(); }
  } else changed();
  status.remove();
  if (popView) {
    // the tab strip and the build's file actions belong to the main window; this one names its tab instead
    $('.tabs').insertAdjacentHTML('beforebegin', `<span class="pop-title">${icon(tabFor(popView)?.dataset.icon || 'panel', 16)}${esc(t('nav.' + popView))}</span>`);
    document.body.classList.add('ready');
    setView(popView);
    return;
  }
  startAlarms(toast); // Ferramentas alarms run app-wide, whichever tab is open
  startCampaign({ toast, goto: setView }); // Campanha follows Client.txt app-wide (guide, timer, HUD)
  startMapTracker(); // Atlas runs from Client.txt (gde/map-tracker.js)
  startObs(); // OBS mirror data (native/obs.rs), when the player turned it on
  startPopups(); // item popup, macro and quick regex menus (native/popups.rs)
  startPrice(); // Ctrl+D / Ctrl+Alt+D price check (window: overlay/price.js)
  // Alt+R (GdE 0.8.0 runeshape): the app comes over the game (native show_over_game) on Ferramentas → Runas
  startTreeOverlay(); // Alt+T: the build's tree over the game (overlay/tree.js)
  startFollow({ engine, toast }); // Minha build: stage by level, Alt+B card and notice (overlay/follow.js)
  startLive({ toast }); // Busca ao vivo: the trade site's live sockets, F8 card (overlay/live.js)
  native.useHotkeys('runes', ['runeshape']);
  native.on('native:hotkey', (h) => { if (h?.action === 'runeshape') { resetRunes(); selectTool('runes'); setView('tools'); } });
  startUpdates({ toast, flush: saveNow }); // daily check of the GitHub releases (native/update.rs), app only
  document.body.classList.add('ready');
  // reopen the last tab, and keep the other group's last tab for the switch
  try {
    const saved = JSON.parse(localStorage.getItem(NAV) || 'null');
    if (saved) {
      for (const k of ['build', 'gde']) if (usable(saved[k]) && groupOf(saved[k]) === k) nav[k] = saved[k];
      if (saved.group === 'gde' || nav.build !== 'tree') setGroup(saved.group === 'gde' ? 'gde' : 'build');
    }
  } catch { /* storage unavailable or bad value */ }
  const home = tree.classStart.get(state.classIndex);
  flyTo(home.x, home.y, 0.2);
}

boot();
