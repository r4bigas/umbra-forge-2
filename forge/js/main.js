import { loadTree, treeMismatch } from './tree.js';
import { Renderer } from './renderer.js';
import { summarize, nodeStats, aggregate, CAT_LABEL, ATTRS, attrStats } from './stats.js';
import { decodeCode, encodeCode, parseBuild, serializeBuild, packShare, unpackShare } from './pob.js';
import { engine } from './engine.js';
import { renderMaps, mapsBuildChanged } from './gde/maps.js';
import { renderRegex } from './gde/regex.js';
import { renderEconomy } from './gde/economy.js';
import { renderGuides } from './gde/guides.js';
import { renderTools, startAlarms } from './gde/tools.js';
import { initEngineViews, renderSidebar, renderSkills, renderItems, renderCalcs, renderConfig, renderNotes, openBuildsDialog , renderSurface, openPobPopup, mountPowerPanel, slotPt } from './views.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 0) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const STORE = 'umbra-forge:v1';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// PoE2 classes (tree.classes names) in pt-BR
const CLASS_PT = { Witch: 'Bruxa', Ranger: 'Patrulheira', Warrior: 'Guerreiro', Sorceress: 'Feiticeira', Huntress: 'Caçadora', Mercenary: 'Mercenário', Monk: 'Monge', Druid: 'Druida' };
// a class's attributes: the ones its base exceeds the lowest base in ('all' when equal)
const classAttr = (c) => { const b = { str: c.base_str, dex: c.base_dex, int: c.base_int }, lo = Math.min(...Object.values(b)); return Object.keys(b).filter((k) => b[k] > lo).join(' ') || 'all'; };
const TYPE_LABEL = { normal: 'Passiva', notable: 'Notável', keystone: 'Keystone', mastery: 'Maestria', socket: 'Encaixe de Joia', ascStart: 'Ascendância', classStart: 'Início de classe' };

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
  const pob = engine && POB_UNDO[ui.view];
  const gde = document.body.dataset.group === 'gde'; // Exilado tabs have no undo history
  $('#undo').disabled = gde || (!pob && !undoStack.past.length);
  $('#redo').disabled = gde || (!pob && !undoStack.future.length);
}
// Undo/redo follow the open tab: the tree keeps the planner's own history; Itens, Skills and Config use PoB's.
const POB_UNDO = { items: 'items', skills: 'skills', config: 'config' };
async function pobUndo(redo) {
  const tab = POB_UNDO[ui.view];
  try {
    const st = await engine.call('undo_state');
    if (!st[tab][redo ? 'redo' : 'undo']) { toast(redo ? 'Nada para refazer' : 'Nada para desfazer', true); return; }
    await engine.call('undo', { tab, redo });
  } catch (e) { toast(String(e), false, true); return; }
  setView(ui.view);
  refreshEngine(tab);
  toast(redo ? 'Refeito' : 'Desfeito', true);
}
function undo() {
  if (engine && POB_UNDO[ui.view]) return pobUndo(false);
  if (!undoStack.past.length) return; undoStack.future.push(snapshot()); restore(undoStack.past.pop()); changed(); toast('Desfeito');
}
function redo() {
  if (engine && POB_UNDO[ui.view]) return pobUndo(true);
  if (!undoStack.future.length) return; undoStack.past.push(snapshot()); restore(undoStack.future.pop()); changed(); toast('Refeito');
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

// Pull PoB's tree after it loaded or changed a build (import, open, new).
async function pullTree() {
  const t = await engine.call('tree_state');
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
  refreshEngine('load');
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
async function refreshEngine(kind) {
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
  if (mm) tm.innerHTML = `<span>A árvore da interface é <b>${esc(mm.ui)}</b>, o PoB2 usa <b>${esc(mm.pob)}</b>. Rode <code>tools/build_tree_data.py --poe2 ${esc(mm.pob.replace('.', '_'))}</code> e recompile.</span>`;
  const tc = $('#tree-convert');
  tc.hidden = !info.treeOld;
  if (info.treeOld) {
    tc.innerHTML = `<span>Esta árvore é da versão <b>${esc(info.treeVersionLabel)}</b>; o desenho usa a ${esc(info.latestTreeLabel)} e nós que mudaram podem não aparecer.</span>
      <button type="button" class="btn sm primary" data-convert="one">Converter para ${esc(info.latestTreeLabel)}…</button>
      <button type="button" class="btn sm" data-convert="all">Converter todas</button>`;
    tc.onclick = (e) => { const b = e.target.closest('[data-convert]'); if (b) openPobPopup('tree_convert_open', { all: b.dataset.convert === 'all' }); };
  }
  if (['skills', 'items', 'config', 'main'].includes(kind) && ui.view === 'calcs') renderCalcs($('#view-calcs'));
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
      if (!confirm('Começar uma build nova? Itens, gemas e árvore atuais serão descartados (salve antes, se quiser).')) return;
      await engine.call('new_build');
      await pullTree();
      goClass();
      toast('Build nova — escolha a classe e comece pela árvore');
    } else if (act === 'open-build') {
      openBuildsDialog(async (name) => { await pullTree(); goClass(); toast(`"${name}" aberto`); });
    } else if (act === 'save-build') {
      const d = $('#save-dialog');
      $('#save-name').value = $('#build-name').textContent && $('#build-name').textContent !== 'Nova build' ? $('#build-name').textContent : '';
      d.showModal();
      $('#save-form').onsubmit = async () => {
        const r = await engine.call('save_build', { name: $('#save-name').value.trim() });
        $('#build-name').textContent = r.name;
        toast(`Salvo como "${r.name}" — abre também no Path of Building`);
      };
    }
  } catch (e) { toast(String(e), false, true); }
}

function save() {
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
function goAsc() { const n = state.ascId && tree.ascStart.get(state.ascId); if (n) flyTo(n.groupRef.x, n.groupRef.y, 0.32); else toast('Escolha uma ascendância primeiro'); }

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
    toast(orphans.length > 1 ? `${orphans.length} passivas removidas` : `${node.name} removida`, true);
    return;
  }
  const path = tree.pathTo(node, state);
  if (!path) {
    if (node.ascendancyName && node.ascendancyName !== state.ascId) toast('Este nó pertence a outra ascendância');
    else if (node.type === 'classStart') toast('Troque de classe no painel lateral');
    else toast('Sem caminho até este nó');
    return;
  }
  if (node.type === 'mastery') { openMastery(node, path); return; }
  if (node.isAttribute) { openAttr(node, path); return; }
  commit(() => allocPath(path));
  const pts = tree.countPoints(state);
  if (pts.main > pts.mainMax || pts.asc > pts.ascMax) toast('Acima do limite de pontos', true);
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
    else if (foot?.querySelector('.tip-cost')) foot.querySelector('.tip-cost').textContent = `${p.remove ? '−' : '+'}${n} ${n === 1 ? 'ponto' : 'pontos'}`;
    requestDraw();
  }).catch(() => {});
}

// PoE2 attribute node: choose Strength, Dexterity or Intelligence (on allocation, or right click to change)
const ATTR_PT = { Str: 'Força', Dex: 'Destreza', Int: 'Inteligência' };
function openAttr(node, path) {
  const pop = $('#mastery');
  $('#tip').hidden = true;
  const cur = state.attr.get(node.id);
  pop.innerHTML = `<header><span class="eyebrow">Atributo</span><h3>${esc(node.name)}</h3></header>
    <ul role="listbox" aria-label="Escolha o atributo">${ATTRS.map((a) => `
      <li><button type="button" role="option" class="attr-opt attr-${a.toLowerCase()}" data-attr="${a}" aria-selected="${a === cur}"><span class="eyebrow">${ATTR_PT[a]}</span><br>${attrStats(node, a).map(statHTML).join('<br>')}</button></li>`).join('')}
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
  toast(ui.allocMode ? `Alocando no conjunto de armas ${ui.allocMode === 1 ? 'I' : 'II'}` : 'Alocação normal');
}

function openMastery(node, path) {
  const pop = $('#mastery');
  $('#tip').hidden = true;
  const taken = new Set([...state.mastery].filter(([id]) => state.alloc.has(id) && tree.nodes.get(id)?.name === node.name && id !== node.id).map(([, e]) => String(e)));
  pop.innerHTML = `<header><span class="eyebrow">Maestria</span><h3>${esc(node.name)}</h3></header>
    <ul role="listbox" aria-label="Efeitos de ${esc(node.name)}">${node.masteryEffects.map((e) => `
      <li><button type="button" role="option" data-effect="${e.effect}" ${taken.has(String(e.effect)) ? 'disabled title="Já escolhido em outra maestria igual"' : ''}>${e.stats.map(statHTML).join('<br>')}</button></li>`).join('')}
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
    if (ws) body += `<p class="tip-ws ws-${ws}">Conjunto de armas ${ws === 1 ? 'I' : 'II'}</p>`;
    if (node.reminderText?.length) body += `<p class="tip-reminder">${node.reminderText.map(esc).join('<br>')}</p>`;
    if (node.flavourText) body += `<p class="tip-flavour">${esc(node.flavourText)}</p>`;
  }
  let foot = '';
  if (alloc) {
    const n = info?.remove?.length || 1;
    foot = `<span class="tip-cost remove">−${n} ${n === 1 ? 'ponto' : 'pontos'}</span><span>${n > 1 ? 'Remove este nó e os desconectados' : 'Clique para remover'}</span>`;
  } else if (info?.path) {
    const n = info.path.length;
    const extra = info.path.length > 1 ? aggregate(info.path.slice(0, -1).flatMap((p) => p.stats || [])) : [];
    if (extra.length) body += `<div class="tip-path"><span class="eyebrow">No caminho (${n - 1})</span><ul>${extra.slice(0, 6).map((e) => `<li>${statHTML(e.text)}</li>`).join('')}${extra.length > 6 ? `<li class="more">+${extra.length - 6} outros</li>` : ''}</ul></div>`;
    foot = `<span class="tip-cost">+${n} ${n === 1 ? 'ponto' : 'pontos'}</span><span>${ui.touchArmed === node ? 'Toque de novo para alocar' : 'Clique para alocar'}</span>`;
  } else if (!tree.usable(node, state)) {
    foot = `<span>${node.ascendancyName ? 'Outra ascendância' : 'Indisponível para esta classe'}</span>`;
  } else foot = '<span>Sem caminho disponível</span>';
  tip.className = 'tip t-' + node.type + (alloc ? ' is-alloc' : '');
  const tattoo = ui.tattoos?.[node.id];
  if (tattoo) body = `<p class="tip-tattoo">Tatuagem em ${esc(node.name)}</p><ul class="tip-stats">${(tattoo.stats || []).map((x) => `<li>${statHTML(x)}</li>`).join('')}</ul>`;
  if (node.isAttribute && alloc) foot += '<span class="tip-hint">Botão direito: trocar atributo</span>';
  tip.innerHTML = `<header><span class="eyebrow">${TYPE_LABEL[node.type]}${asc ? ' · ' + esc(asc) : ''}</span><h3>${esc(tattoo?.name || node.name)}</h3></header>${body}<div class="tip-pob"></div><footer>${foot}</footer>`;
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
        : `<li>${l.runs.map(([t, c]) => `<span style="color:${c}">${esc(t)}</span>`).join('')}</li>`).join('')}</ul>` : '<p class="muted">Sem mudança nos números exibidos.</p>');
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
  out.textContent = q.trim().length < 2 ? '' : list.length ? `${list.length} ${list.length === 1 ? 'nó' : 'nós'}` : 'nenhum';
  $('#search-nav').hidden = !list.length;
  requestDraw();
}
function stepSearch(dir) {
  const L = ui.matchList;
  if (!L.length) return;
  let i = L.findIndex((n) => n.id === ui.focus);
  i = (i + dir + L.length) % L.length;
  ui.focus = L[i].id;
  $('#search-count').textContent = `${i + 1} de ${L.length}`;
  flyTo(L[i].x, L[i].y, Math.max(renderer.cam.s, 0.3));
}

// ---------------------------------------------------------------- side panel
function renderCharacter() {
  const cls = tree.classes[state.classIndex];
  $('#class-grid').innerHTML = tree.classes.map((c, i) => `
    <button type="button" class="class-btn a-${classAttr(c).replace(' ', '-')}" aria-pressed="${i === state.classIndex}" data-class="${i}">
      <span class="attr-dots" aria-hidden="true">${classAttr(c).split(' ').map((a) => `<i class="d-${a}"></i>`).join('')}</span>${esc(CLASS_PT[c.name] || c.name)}
    </button>`).join('');
  const asc = tree.ascendancyList(state.classIndex);
  $('#asc-grid').innerHTML = asc.map((a, i) => `
    <button type="button" class="asc-btn" aria-pressed="${i + 1 === state.ascIndex}" data-asc="${i + 1}">
      <span class="asc-art" style="${ascArtStyle(a.id, 46)}" aria-hidden="true"></span>
      <span class="asc-name">${esc(a.name)}</span>
    </button>`).join('');
  $('#char-title').textContent = state.ascIndex ? asc[state.ascIndex - 1].name : cls.name;
  $('#char-sub').textContent = `${CLASS_PT[cls.name] || cls.name} · nível ${state.level}`;
  $('#level').value = state.level;
  $('#level-out').textContent = state.level;
  $('#go-asc').disabled = !state.ascId;
}

function ascArtStyle(id, size) {
  const { sheet: sh, c } = tree.poe2 ? tree.asset('Classes' + id) || {} : { sheet: tree.sprites.ascendancy, c: tree.sprites.ascendancy.coords['Classes' + id] };
  if (!c) return '';
  const k = size / c[2];
  return `background-image:url(../assets/tree/${sh.file});background-size:${sh.w * k}px ${sh.h * k}px;background-position:${-c[0] * k}px ${-c[1] * k}px`;
}

function renderSide() {
  const sum = summarize(tree, state);
  const pts = tree.countPoints(state);
  const meter = (v, max) => `<div class="meter ${v > max ? 'over' : ''}" role="meter" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${v}"><i style="--p:${Math.min(1, v / max)}"></i></div>`;
  $('#points').innerHTML = `
    <div class="pt"><div class="pt-row"><span>Passivas</span><b class="num">${pts.main}<small>/${pts.mainMax}</small></b></div>${meter(pts.main, pts.mainMax)}</div>
    <div class="pt"><div class="pt-row"><span>Ascendância</span><b class="num">${pts.asc}<small>/${pts.ascMax}</small></b></div>${meter(pts.asc, pts.ascMax)}</div>
    ${pts.ws1 || pts.ws2 ? `<p class="pt-ws">Conjuntos de armas: <b class="ws-1 num">I ${pts.ws1}</b> · <b class="ws-2 num">II ${pts.ws2}</b></p>` : ''}`;
  $('#core').innerHTML = `
    <div class="pool life"><span>Vida</span><b class="num">${sum.ci ? '1 <small>CI</small>' : fmt(sum.life)}</b><small>${sum.incLife ? `+${sum.incLife}% aumentada` : 'sem % da árvore'}</small></div>
    <div class="pool mana"><span>Mana</span><b class="num">${fmt(sum.mana)}</b><small>base + Int</small></div>
    <div class="attrs">
      <div class="attr str"><span>For</span><b class="num">${sum.str}</b></div>
      <div class="attr dex"><span>Des</span><b class="num">${sum.dex}</b></div>
      <div class="attr int"><span>Int</span><b class="num">${sum.int}</b></div>
    </div>
    <div class="res">${['Fire', 'Cold', 'Lightning', 'Chaos'].map((el) => `<div class="r r-${el.toLowerCase()}"><span>${{ Fire: 'Fogo', Cold: 'Gelo', Lightning: 'Raio', Chaos: 'Caos' }[el]}</span><b class="num">+${sum.res[el]}%</b></div>`).join('')}</div>
    <p class="hint">Estimativa só da árvore (sem equipamento). Números completos do PoB aparecem em <button type="button" class="linkish" data-goto="build">Build</button> ao importar.</p>`;
  $('#keystones').innerHTML = sum.keystones.length
    ? sum.keystones.map((k) => `<button type="button" class="chip" data-focus="${k.id}">${esc(k.name)}</button>`).join('')
    : '<span class="muted">Nenhuma keystone alocada</span>';
  const byCat = {};
  for (const e of sum.agg) (byCat[e.cat] ||= []).push(e);
  const order = ['off', 'def', 'life', 'attr', 'misc'];
  const f = ($('#stat-filter').value || '').toLowerCase();
  const body = order.filter((c) => byCat[c]?.length).map((c) => {
    const rows = byCat[c].filter((e) => !f || e.text.toLowerCase().includes(f)).sort((a, b) => a.text.localeCompare(b.text));
    if (!rows.length) return '';
    return `<details open><summary><span>${CAT_LABEL[c]}</span><small class="num">${rows.length}</small></summary><ul>${rows.map((e) => `<li>${statHTML(e.text)}</li>`).join('')}</ul></details>`;
  }).join('');
  $('#stat-list').innerHTML = body || `<div class="empty"><p>${state.alloc.size ? 'Nada corresponde ao filtro.' : 'Clique em qualquer passiva para traçar o caminho a partir da classe.'}</p></div>`;
}

// ---------------------------------------------------------------- import / export
function openImport() {
  const d = $('#import-dialog');
  $('#import-error').hidden = true;
  $('#import-code').value = '';
  d.showModal();
  $('#import-code').focus();
}
async function doImport(ev) {
  ev.preventDefault();
  const btn = $('#import-go');
  const err = $('#import-error');
  const code = $('#import-code').value;
  if (!code.trim()) { err.textContent = 'Cole um código de build do Path of Building.'; err.hidden = false; return; }
  btn.disabled = true; btn.textContent = 'Importando…';
  if (engine) {
    try {
      await engine.call('load_code', { code: code.trim() });
      $('#import-dialog').close();
      await pullTree();
      goClass();
      toast('Build importado — calculado pelo motor do Path of Building');
    } catch (e) { err.textContent = String(e).replace(/^.*?error: /i, ''); err.hidden = false; }
    finally { btn.disabled = false; btn.textContent = 'Importar build'; }
    return;
  }
  try {
    const xml = await decodeCode(code);
    const b = parseBuild(xml);
    b.classIndex = tree.classIndexOf(b.classIndex); // the build stores PoB2's classId
    if (b.classIndex < 0 || b.classIndex >= tree.classes.length) throw new Error('Classe desconhecida no build.');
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
    goClass();
    toast(`Build importado${b.treeVersion && b.treeVersion !== tree.version.replace('.', '_') ? ` (árvore ${b.treeVersion.replace('_', '.')} → ${tree.version})` : ''}${missing ? ` · ${missing} nós de cluster jewel mantidos na exportação` : ''}`);
  } catch (e) {
    err.textContent = e.message; err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = 'Importar build'; }
}
async function doExport() {
  try {
    const code = engine ? (await engine.call('export')).code : await encodeCode(serializeBuild(ui.imported, state, tree));
    await navigator.clipboard.writeText(code);
    toast('Código PoB copiado — cole em Import/Export Build no Path of Building');
  } catch (e) { toast('Não consegui copiar: ' + e.message, false, true); }
}
async function doShare() {
  try { await navigator.clipboard.writeText(location.href); toast('Link da árvore copiado'); }
  catch { toast('Copie o endereço da barra do navegador', false, true); }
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
      <h2>Nenhum build importado</h2>
      <p>Cole um código do Path of Building para ver os números calculados pelo PoB, as gemas e o equipamento, lado a lado com a árvore.</p>
      <button type="button" class="btn primary" data-action="import">${icon('import')}Importar código PoB</button>
    </div>`;
    return;
  }
  const S = b.stats;
  const has = (k) => S[k] !== undefined && !Number.isNaN(S[k]);
  const dpsKey = ['FullDPS', 'CombinedDPS', 'TotalDPS', 'TotalDotDPS'].find((k) => has(k) && S[k] > 0);
  const tiles = [
    dpsKey && ['DPS', S[dpsKey], dpsKey === 'FullDPS' ? 'Full DPS' : dpsKey === 'CombinedDPS' ? 'Combined DPS' : 'Hit DPS', 'dps'],
    has('Life') && ['Vida', S.Life, has('LifeUnreserved') ? `${fmt(S.LifeUnreserved)} livre` : '', 'life'],
    has('EnergyShield') && S.EnergyShield > 0 && ['Escudo de Energia', S.EnergyShield, '', 'es'],
    has('Mana') && ['Mana', S.Mana, has('ManaUnreserved') ? `${fmt(S.ManaUnreserved)} livre` : '', 'mana'],
    has('TotalEHP') && ['EHP', S.TotalEHP, 'Effective Hit Pool', 'ehp'],
    has('PhysicalMaximumHitTaken') && ['Max hit físico', S.PhysicalMaximumHitTaken, '', 'phys'],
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
          <div class="sk-head"><span>${esc(s.label || s.gems.find((g) => !g.support && !/Support$/.test(g.name))?.name || 'Grupo ' + s.index)}</span>${s.index === b.mainGroup ? '<em>principal</em>' : s.enabled ? '' : '<em class="dim">desativado</em>'}</div>
          <ul>${s.gems.map((g) => `<li class="${g.enabled ? '' : 'off'}"><i class="gem g-${gemColor(g)}" aria-hidden="true"></i><span>${esc(g.name)}</span><small class="num">${g.level}${g.quality ? '/' + g.quality : ''}</small></li>`).join('')}</ul>
        </div>`;
  root.innerHTML = `
    <header class="build-head">
      <div class="build-id">
        ${asc ? `<span class="asc-art lg" style="${ascArtStyle(asc.id, 84)}" aria-hidden="true"></span>` : ''}
        <div><span class="eyebrow">Build importado · árvore ${esc((b.treeVersion || tree.version).replace('_', '.'))}</span>
        <h2>${esc(asc ? asc.name : tree.classes[state.classIndex].name)} <small>nível ${b.level}</small></h2>
        <p class="muted">${esc(b.skills[b.mainGroup - 1]?.gems.find((g) => !g.support)?.name || 'Skill principal não definida')}</p></div>
      </div>
      <div class="build-actions"><button type="button" class="btn" data-goto="tree">${icon('tree')}Ver na árvore</button><button type="button" class="btn primary" data-action="export">${icon('copy')}Copiar código</button></div>
    </header>
    <section class="tiles" aria-label="Números do PoB">${tiles.map(([l, v, sub, cls]) => `<div class="tile ${cls}"><span>${l}</span><b class="num">${fmt(v, v < 100 ? 1 : 0)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`).join('')}
      ${res.length ? `<div class="tile res-tile"><span>Resistências</span><div class="res">${res.map((el) => `<div class="r r-${el.toLowerCase()}"><span>${{ Fire: 'Fogo', Cold: 'Gelo', Lightning: 'Raio', Chaos: 'Caos' }[el]}</span><b class="num ${S[el + 'Resist'] < (el === 'Chaos' ? 0 : 75) ? 'low' : ''}">${fmt(S[el + 'Resist'])}%</b></div>`).join('')}</div></div>` : ''}
    </section>
    <div class="build-cols">
      <section class="panel"><h3>Equipamento e gemas</h3><div class="items">${b.slots.map(({ slot, item }) => `
        <article class="item r-${item.rarity.toLowerCase()}"><header><span class="slot">${esc(slotPt(slot))}</span><h4>${esc(item.name)}</h4>${item.base ? `<p>${esc(item.base)}</p>` : ''}${socketPips(item.sockets)}</header>
        ${groupsFor(slot).map(skillGroup).join('')}
        ${item.implicits.length ? `<ul class="impl">${item.implicits.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
        <ul>${item.mods.slice(0, 10).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>${item.flags?.length ? `<p class="flags">${item.flags.map(esc).join(' · ')}</p>` : ''}</article>`).join('') || '<p class="muted">Sem itens equipados.</p>'}
        ${loose.length ? `<article class="item loose"><header><span class="slot">Sem item</span><h4>Gemas fora de slot</h4><p>Concedidas por itens ou sem slot definido</p></header>${loose.map(skillGroup).join('')}</article>` : ''}</div></section>
      <section class="panel"><h3>Todos os números</h3>${rows.length ? `<table class="stat-table"><tbody>${rows.map(([k, label, f]) => `<tr><th scope="row">${esc(label)}</th><td class="num">${fmt(S[k], /\.\d/.test(f) ? 2 : 0)}${f.includes('%%') ? '%' : f.endsWith('s') ? 's' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">O código não trouxe PlayerStats — salve o build no PoB antes de exportar.</p>'}
      ${b.notes ? `<h3>Notas</h3><pre class="notes">${esc(b.notes.replace(/\^x?[0-9A-Fa-f]{1,6}/g, ''))}</pre>` : ''}</section>
    </div>`;
}

// ---------------------------------------------------------------- shell
const ICONS = {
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
};
export function icon(name, size = 18) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

let toastTimer;
function toast(msg, withUndo = false, isError = false) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${withUndo ? '<button type="button" data-action="undo">Desfazer</button>' : ''}`;
  t.classList.toggle('err', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), withUndo ? 5000 : 3200);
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
const GDE_VIEWS = { regex: renderRegex, maps: renderMaps, economy: renderEconomy, guides: renderGuides, tools: renderTools };

function setView(v) {
  ui.view = v;
  const g = groupOf(v);
  nav[g] = v;
  document.body.dataset.group = g;
  for (const b of $$('[data-tabgroup]')) b.setAttribute('aria-pressed', String(b.dataset.tabgroup === g));
  try { localStorage.setItem(NAV, JSON.stringify({ group: g, ...nav })); } catch { /* storage unavailable */ }
  syncUndoButtons();
  for (const b of $$('[data-goto]').filter((b) => b.closest('.tabs'))) {
    b.setAttribute('aria-current', b.dataset.goto === v ? 'page' : 'false');
    if (b.dataset.goto === v) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // the tab strip scrolls when narrow
  }
  for (const s of $$('.view')) s.hidden = s.id !== 'view-' + v;
  document.body.dataset.view = v;
  if (v === 'build') renderBuild();
  if (v === 'tree') { renderer.resize(); requestDraw(); }
  const ev = { skills: renderSkills, items: renderItems, calcs: renderCalcs, config: renderConfig, notes: renderNotes,
    import: (r) => renderSurface(r, 'import'), party: (r) => renderSurface(r, 'party'), compare: (r) => renderSurface(r, 'compare') }[v];
  if (ev && engine) ev($('#view-' + v));
  GDE_VIEWS[v]?.($('#view-' + v), { toast, engine }); // Exilado tabs also work without the engine
  $('#main').focus({ preventScroll: true });
}

function bindShell() {
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) { setView(g.dataset.goto); return; }
    const tg = e.target.closest('[data-tabgroup]');
    if (tg) { setGroup(tg.dataset.tabgroup); return; }
    const a = e.target.closest('[data-action]');
    if (a) {
      const act = a.dataset.action;
      ({ import: openImport, export: doExport, share: doShare, undo, redo, 'zoom-in': () => zoomBy(1.4), 'zoom-out': () => zoomBy(1 / 1.4), fit: fitAll, 'go-class': goClass, 'go-asc': goAsc, 'ws-1': () => setAllocMode(1), 'ws-2': () => setAllocMode(2),
        reset: () => { commit(() => { state.alloc = new Set(); state.mastery = new Map(); }); toast('Árvore limpa', true); },
        'search-prev': () => stepSearch(-1), 'search-next': () => stepSearch(1),
        'toggle-side': () => document.body.classList.toggle('side-open'),
        timeless: () => engine && openPobPopup('timeless_open'),
        'tree-import': () => engine && openPobPopup('tree_link_open'), 'tree-export': () => engine && openPobPopup('tree_link_open', { export: true }), 'pob-options': () => engine && openPobPopup('options_open'), 'new-build': () => engineAction('new-build'), 'open-build': () => engineAction('open-build'), 'save-build': () => engineAction('save-build') })[act]?.();
      return;
    }
    const c = e.target.closest('[data-class]');
    if (c) {
      const ci = Number(c.dataset.class);
      if (ci === state.classIndex) return;
      const had = state.alloc.size;
      commit(() => { state.classIndex = ci; state.ascIndex = 0; state.ascId = null; state.alloc = new Set(); state.mastery = new Map(); });
      goClass();
      if (had) toast(`Classe trocada para ${CLASS_PT[tree.classes[ci].name] || tree.classes[ci].name}`, true);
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
  $('#level').addEventListener('input', (e) => { state.level = Number(e.target.value); $('#level-out').textContent = state.level; renderSide(); $('#char-sub').textContent = `${CLASS_PT[tree.classes[state.classIndex].name] || tree.classes[state.classIndex].name} · nível ${state.level}`; });
  $('#level').addEventListener('change', () => { save(); if (engine) engine.call('set_level', { level: state.level }).then(() => refreshEngine('level')); });
  $('#stat-filter').addEventListener('input', renderSide);
  const si = $('#search');
  si.addEventListener('input', () => runSearch(si.value));
  si.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); stepSearch(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') { si.value = ''; runSearch(''); si.blur(); } });
  $('#import-form').addEventListener('submit', doImport);
  $('#import-dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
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
  const status = $('#boot');
  try {
    [tree, gamedata] = await Promise.all([loadTree('../assets/tree/tree.json'), fetch('../assets/tree/gamedata.json').then((r) => r.json()).catch(() => gamedata)]);
  } catch (e) {
    status.innerHTML = `<p>Não foi possível carregar os dados da árvore.</p><p class="muted">${esc(e.message)} — rode <code>python tools/build_tree_data.py</code> e sirva a pasta por HTTP.</p>`;
    return;
  }
  renderer = new Renderer($('#tree'), tree);
  renderer.onNeedsDraw = requestDraw;
  window.__forge = { renderer, tree, state }; // debug handle for devtools
  $('#tree-version').textContent = 'Árvore ' + tree.version;
  // game version from PoB2's tree data (latest tree), never a hardcoded league
  $('#game-version').textContent = 'PoE2 ' + tree.version;
  bindShell();
  bindCanvas();
  let restored = false;
  const hash = location.hash.match(/#b=([\w-]+)/);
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
      onSets: async () => { await pullTree(); if (['skills', 'items', 'calcs', 'config', 'party', 'compare', 'import'].includes(ui.view)) setView(ui.view); } });
    // Reopen the last session's full build (items, gems, config) when there is one.
    let xml = null;
    try { xml = localStorage.getItem(STORE + ':xml'); } catch { /* ignore */ }
    try {
      if (xml) { await engine.call('load_xml', { xml, name: localStorage.getItem(STORE + ':name') || 'Build' }); await pullTree(); }
      else changed();
    } catch (e) { toast('PoB: ' + e, false, true); changed(); }
  } else changed();
  status.remove();
  startAlarms(toast); // Ferramentas alarms run app-wide, whichever tab is open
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
