// Passive tree over the game (overlay.html#tree, Alt+T), ported from Guia do Exilado 0.8.0 (MIT:
// renderer/src/web/passive-tree/tree-overlay.component and tree-paint.ts). The main window (gde/tree-overlay-main.js)
// sends the build's tree specs; this window draws one of them over the game's own tree: green = new in this spec,
// white = kept, red = taken in the spec before and not now. The player lines it up by hand (zoom, move, size).
// Nothing is read from the screen and no key is taken from the game: only the toolbar takes the mouse, the drawing lets
// every click through.
import { loadTree } from '../tree.js';
import * as D from '../gde/tree-diff-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STORE = 'gde.treeov.v1';
const COLORS = { added: '#45d86f', kept: '#f3ede4', removed: '#ff4d4d' };
const START_COLOR = '#e8b04a';
const OUTLINE = 'rgba(0, 0, 0, 0.7)';
const BASE = 0.08; // page px per tree unit at 100 %
const RADIUS = { normal: 30, notable: 45, keystone: 60, socket: 45, start: 70 };
const SCALE = [0.3, 4];
const SIZE = [300, 2400];
const PAN = 4; // page px per tick (held: repeats)

function readView() {
  try { return { scale: 0.4, ox: 0, oy: 0, opacity: 0.85, w: 900, h: 700, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { return { scale: 0.4, ox: 0, oy: 0, opacity: 0.85, w: 900, h: 700 }; }
}
const clamp = (v, [a, b]) => Math.max(a, Math.min(b, v));

export function mount(root, { t, send }) {
  let tree = null;
  let specs = [];
  let index = 0;
  let view = readView();
  let msg = '';
  let hold = null;
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(view)); } catch { /* full */ } };

  loadTree('../assets/tree/tree.json').then((x) => { tree = x; paint(); }).catch(() => { msg = t('treeov.noTree'); draw(); });

  function scene() {
    const spec = specs[index];
    if (!tree || !spec) return null;
    const states = D.stateMap(D.diffSpecs(spec.nodes, index > 0 ? specs[index - 1].nodes : null));
    const nodes = [];
    for (const [id, state] of states) {
      const n = tree.nodes.get(String(id));
      // the ascendancy lives on its own screen in the game: only the main tree is drawn
      if (!n || n.hidden || n.ascendancyName || n.x === undefined || n.type === 'mastery') continue;
      nodes.push({ n, state });
    }
    const drawn = new Map(nodes.map((x) => [x.n, x.state]));
    const edges = tree.edges.filter((e) => drawn.has(e.a) && drawn.has(e.b)).map((e) => ({ e, state: D.edgeState(drawn.get(e.a), drawn.get(e.b)) }));
    const order = { removed: 0, kept: 1, added: 2 };
    edges.sort((a, b) => order[a.state] - order[b.state]);
    nodes.sort((a, b) => order[a.state] - order[b.state]);
    const start = spec.start != null ? tree.nodes.get(String(spec.start)) : null;
    const origin = start?.x !== undefined ? { x: start.x, y: start.y }
      : nodes.length ? { x: nodes.reduce((s, x) => s + x.n.x, 0) / nodes.length, y: nodes.reduce((s, x) => s + x.n.y, 0) / nodes.length } : { x: 0, y: 0 };
    return { nodes, edges, start, origin };
  }

  function paint() {
    const cv = root.querySelector('canvas');
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(view.w * dpr), h = Math.round(view.h * dpr);
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const sc = scene();
    if (!sc) return;
    const k = BASE * view.scale;
    ctx.setTransform(k * dpr, 0, 0, k * dpr, (view.w / 2 + view.ox - sc.origin.x * k) * dpr, (view.h / 2 + view.oy - sc.origin.y * k) * dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const lineW = Math.max(2 / k, 14);
    for (const state of ['removed', 'kept', 'added']) {
      const list = sc.edges.filter((x) => x.state === state);
      if (!list.length) continue;
      ctx.beginPath();
      for (const { e } of list) {
        if (e.arc) {
          const a = D.arcAngles(e.a, e.b, e.arc);
          ctx.moveTo(e.arc.cx + e.arc.r * Math.cos(a.start), e.arc.cy + e.arc.r * Math.sin(a.start));
          ctx.arc(e.arc.cx, e.arc.cy, e.arc.r, a.start, a.end, a.ccw);
        } else { ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); }
      }
      ctx.strokeStyle = OUTLINE; ctx.lineWidth = lineW + 3 / k; ctx.stroke();
      ctx.strokeStyle = COLORS[state]; ctx.lineWidth = lineW; ctx.stroke();
    }
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.5 / k;
    const dot = (x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, Math.max(3 / k, r), 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.stroke(); };
    for (const { n, state } of sc.nodes) dot(n.x, n.y, RADIUS[n.type] ?? RADIUS.normal, COLORS[state]);
    if (sc.start?.x !== undefined) dot(sc.start.x, sc.start.y, RADIUS.start, START_COLOR);
  }

  function draw() {
    const spec = specs[index];
    const btn = (act, label, title, dis) => `<button type="button" class="tv-b" data-tv="${act}" title="${esc(title)}" aria-label="${esc(title)}" ${dis ? 'disabled' : ''}>${label}</button>`;
    root.innerHTML = `<div class="tv" style="width:${view.w}px">
      <div class="ov-card tv-bar" data-hit>
        <span class="tv-grip" data-drag title="${esc(t('widget.drag'))}">⠿</span>
        ${btn('prev', '‹', t('treeov.prev'), index <= 0)}<span class="tv-title">${esc(spec?.title || t('treeov.title'))}${specs.length > 1 ? ` <small>${index + 1}/${specs.length}</small>` : ''}</span>${btn('next', '›', t('treeov.next'), index >= specs.length - 1)}
        <span class="tv-sep"></span>
        ${btn('zoom-', '−', t('treeov.zoomOut'))}<span class="tv-val">${Math.round(view.scale * 100)}%</span>${btn('zoom+', '+', t('treeov.zoomIn'))}
        ${btn('left', '←', t('treeov.move'))}${btn('up', '↑', t('treeov.move'))}${btn('down', '↓', t('treeov.move'))}${btn('right', '→', t('treeov.move'))}
        ${btn('size-', '▭−', t('treeov.smaller'))}${btn('size+', '▭+', t('treeov.bigger'))}
        <input type="range" class="tv-op" min="0.3" max="1" step="0.05" value="${view.opacity}" title="${esc(t('treeov.opacity'))}" aria-label="${esc(t('treeov.opacity'))}">
        ${btn('close', '×', t('zl.close'))}
      </div>
      <div class="tv-legend ov-card" data-hit><span class="k added">${t('treeov.new')}</span><span class="k kept">${t('treeov.kept')}</span><span class="k removed">${t('treeov.removed')}</span>
        ${msg ? `<span class="tv-msg">${esc(msg)}</span>` : !specs.length ? `<span class="tv-msg">${t('treeov.noBuild')}</span>` : ''}</div>
      <canvas style="width:${view.w}px;height:${view.h}px;opacity:${view.opacity}"></canvas></div>`;
    paint();
  }

  function act(a) {
    switch (a) {
      case 'prev': case 'next': index = D.stepIndex(index, a === 'next' ? 1 : -1, specs.length); return draw();
      case 'zoom-': case 'zoom+': view.scale = clamp(+(view.scale * (a === 'zoom+' ? 1.08 : 1 / 1.08)).toFixed(3), SCALE); break;
      case 'left': case 'right': view.ox += a === 'left' ? -PAN : PAN; break;
      case 'up': case 'down': view.oy += a === 'up' ? -PAN : PAN; break;
      case 'size-': case 'size+': { const f = a === 'size+' ? 1.1 : 1 / 1.1; view.w = clamp(Math.round(view.w * f), SIZE); view.h = clamp(Math.round(view.h * f), SIZE); save(); return draw(); }
      case 'close': return send({ type: 'close' });
      default: return;
    }
    save();
    const v = root.querySelector('.tv-val');
    if (v) v.textContent = `${Math.round(view.scale * 100)}%`;
    paint();
  }
  // a held move or zoom button repeats (the mouse is ours over the toolbar only)
  root.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-tv]');
    if (!b || b.disabled || e.button !== 0) return;
    act(b.dataset.tv);
    if (/^(left|right|up|down|zoom[+-])$/.test(b.dataset.tv)) {
      clearInterval(hold);
      let n = 0;
      hold = setInterval(() => { n++; if (n > 6) act(b.dataset.tv); }, 40);
    }
  });
  const stop = () => { clearInterval(hold); hold = null; };
  root.addEventListener('pointerup', stop);
  root.addEventListener('pointerleave', stop);
  root.addEventListener('input', (e) => {
    if (!e.target.classList.contains('tv-op')) return;
    view.opacity = clamp(Number(e.target.value), [0.3, 1]);
    const cv = root.querySelector('canvas');
    if (cv) cv.style.opacity = view.opacity;
    save();
  });
  draw();
  return {
    update(p) {
      if (!p || !Array.isArray(p.specs)) return;
      const same = p.specs.length === specs.length;
      specs = p.specs;
      msg = p.error || '';
      if (!same || index >= specs.length) index = D.startIndex(specs);
      draw();
    },
  };
}
