// Atlas passive tree planner (endgame farming). PoB has no Atlas tree, so this tab runs only in the browser:
// data is GGG's official export (assets/atlas/atlas.json, built by tools/build_tree_data.py --atlas) drawn with
// the same Renderer/PassiveTree as the character tree. Plans are kept in localStorage and exchanged as the
// official tree code (pathofexile.com/fullscreen-atlas-skill-tree/<code>).
import { PassiveTree } from './tree.js';
import { Renderer } from './renderer.js';
import { aggregate } from './stats.js';

const STORE = 'umbra-forge:atlas';
const SITE = 'https://www.pathofexile.com/fullscreen-atlas-skill-tree/';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const statHTML = (s) => esc(s).replace(/(\+?-?\d+(?:\.\d+)?%?)/g, '<b>$1</b>');
const TYPE = { normal: 'Passiva', notable: 'Notável', keystone: 'Keystone', wormhole: 'Portal' };

let A = null; // mounted planner

export async function mountAtlas(root, { toast, icon }) {
  if (A || root.dataset.loading) { A?.resize(); return; }
  root.dataset.loading = '1';
  root.innerHTML = `
    <canvas id="atlas" aria-label="Árvore do Atlas interativa. Clique para alocar o caminho." role="img"></canvas>
    <div class="boot" role="status"><span class="spinner" aria-hidden="true"></span>Carregando o Atlas…</div>
    <aside class="atlas-panel" aria-label="Plano do Atlas">
      <header><span class="eyebrow">Atlas <span class="at-ver"></span></span><h2>Farm de endgame</h2></header>
      <div class="pt"><div class="pt-row"><span>Pontos do Atlas</span><b class="num at-pts"></b></div><div class="meter at-meter"><i></i></div></div>
      <div class="at-actions">
        <button type="button" class="btn ghost sm" data-at="copy">${icon('copy', 14)}Copiar link</button>
        <button type="button" class="btn ghost sm" data-at="paste">${icon('import', 14)}Colar link</button>
        <button type="button" class="btn ghost sm" data-at="site">${icon('link', 14)}Abrir no site</button>
        <button type="button" class="btn danger-ghost sm" data-at="reset">${icon('reset', 14)}Limpar</button>
      </div>
      <input class="at-filter" type="search" placeholder="Filtrar bônus" aria-label="Filtrar bônus do Atlas" autocomplete="off">
      <div class="stat-list at-stats"></div>
    </aside>
    <div class="search" role="search">
      <span aria-hidden="true">${icon('search', 16)}</span>
      <input class="at-search" type="search" placeholder="Buscar no Atlas (Ritual, Expedition, Delirium…)" aria-label="Buscar nós do Atlas" autocomplete="off" spellcheck="false">
      <output class="num at-count" aria-live="polite"></output>
    </div>
    <div class="dock" role="toolbar" aria-label="Navegação do Atlas">
      <button type="button" class="icon-btn" data-at="zin" aria-label="Aproximar" title="Aproximar (+)">${icon('plus')}</button>
      <button type="button" class="icon-btn" data-at="zout" aria-label="Afastar" title="Afastar (−)">${icon('minus')}</button>
      <button type="button" class="icon-btn" data-at="fit" aria-label="Ver Atlas inteiro" title="Ver Atlas inteiro (0)">${icon('fit')}</button>
      <button type="button" class="icon-btn" data-at="home" aria-label="Ir para o início" title="Ir para o início">${icon('home')}</button>
    </div>
    <canvas class="minimap at-mini" aria-label="Minimapa do Atlas"></canvas>
    <div class="tip at-tip" role="tooltip" hidden></div>
    <div class="mastery-pop at-variant" hidden></div>`;
  let tree;
  try {
    const res = await fetch('../assets/atlas/atlas.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    tree = new PassiveTree(await res.json());
  } catch (e) {
    $('.boot', root).innerHTML = `<p>Não foi possível carregar o Atlas (${esc(e.message)}).</p><p class="muted">Rode <code>python tools/build_tree_data.py 3_30 --atlas data.json</code>.</p>`;
    delete root.dataset.loading;
    return;
  }
  $('.boot', root).remove();
  A = new AtlasPlanner(root, tree, toast);
}

export function atlasUndo(redo) { A?.undo(redo); }
export function atlasCanUndo(redo) { return !!A && (redo ? A.future : A.past).length > 0; }

class AtlasPlanner {
  constructor(root, tree, toast) {
    this.root = root; this.tree = tree; this.toast = toast;
    this.cv = $('#atlas', root);
    this.r = new Renderer(this.cv, tree, '../assets/atlas/');
    this.r.onNeedsDraw = () => this.draw();
    this.state = { alloc: new Set(), variant: new Map(), classIndex: 0, ascId: null };
    this.past = []; this.future = [];
    this.hover = null; this.preview = { add: new Set(), remove: new Set() };
    this.matches = new Set(); this.focus = null;
    try { this.restore(JSON.parse(localStorage.getItem(STORE) || 'null')); } catch { /* fresh plan */ }
    $('.at-ver', root).textContent = tree.version;
    this.bind();
    this.resize();
    const s = tree.classStart.get(0);
    Object.assign(this.r.cam, { x: s.x, y: s.y, s: this.minScale() });
    this.renderPanel();
    this.draw();
  }

  // ------------------------------------------------------------ state
  snapshot() { return { alloc: [...this.state.alloc], variant: [...this.state.variant] }; }
  restore(s) {
    if (!s) return;
    this.state.alloc = new Set((s.alloc || []).filter((id) => this.tree.nodes.get(id)?.type && this.tree.nodes.get(id).type !== 'classStart'));
    this.state.variant = new Map(s.variant || []);
  }
  commit(fn) {
    this.past.push(this.snapshot()); this.future = [];
    if (this.past.length > 200) this.past.shift();
    fn();
    this.changed();
  }
  undo(redo) {
    const from = redo ? this.future : this.past, to = redo ? this.past : this.future;
    if (!from.length) return;
    to.push(this.snapshot());
    this.restore(from.pop());
    this.changed();
    this.toast(redo ? 'Refeito' : 'Desfeito');
  }
  changed() {
    this.preview = { add: new Set(), remove: new Set() };
    try { localStorage.setItem(STORE, JSON.stringify(this.snapshot())); } catch { /* storage off */ }
    this.renderPanel();
    this.draw();
    document.dispatchEvent(new CustomEvent('atlas-changed'));
  }

  // ------------------------------------------------------------ code (official tree URL format, version 6)
  encode() {
    const ids = [...this.state.alloc].map(Number).slice(0, 255);
    const vars = [...this.state.variant].filter(([id]) => this.state.alloc.has(id));
    const b = [0, 0, 0, 6, 0, 0, ids.length];
    for (const id of ids) b.push(id >> 8, id & 255);
    b.push(0, vars.length); // no cluster nodes; variant choices go in the mastery pairs (effect, node)
    for (const [id, e] of vars) b.push(Number(e) >> 8, Number(e) & 255, Number(id) >> 8, Number(id) & 255);
    return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_');
  }
  decode(text) {
    const code = String(text).trim().replace(/[?#].*$/, '').replace(/^.*\//, '').replace(/-/g, '+').replace(/_/g, '/');
    const u8 = Uint8Array.from(atob(code), (c) => c.charCodeAt(0));
    if (u8.length < 7 || u8[3] < 4) throw new Error('formato desconhecido');
    const n = u8[6], alloc = [], variant = [];
    let o = 7;
    for (let i = 0; i < n && o + 1 < u8.length; i++, o += 2) alloc.push(String((u8[o] << 8) | u8[o + 1]));
    if (u8[3] >= 5 && o < u8.length) {
      o += 1 + u8[o] * 2; // cluster nodes (never on the Atlas)
      const m = u8[o++] || 0;
      for (let i = 0; i < m && o + 3 < u8.length; i++, o += 4) variant.push([String((u8[o + 2] << 8) | u8[o + 3]), String((u8[o] << 8) | u8[o + 1])]);
    }
    return { alloc, variant };
  }

  // ------------------------------------------------------------ camera
  resize() { this.r.resize(); this.draw(); }
  minScale() { const b = this.tree.bounds; return Math.min(this.r.w / (b.x1 - b.x0), this.r.h / (b.y1 - b.y0)) * 0.9; }
  clamp() {
    const c = this.r.cam, b = this.tree.bounds;
    c.s = Math.min(Math.max(c.s, this.minScale() * 0.8), 1.6);
    c.x = Math.min(Math.max(c.x, b.x0), b.x1); c.y = Math.min(Math.max(c.y, b.y0), b.y1);
  }
  zoom(f, ax = this.r.w / 2, ay = this.r.h / 2) {
    const [wx, wy] = this.r.toWorld(ax, ay);
    this.r.cam.s *= f; this.clamp();
    const [wx2, wy2] = this.r.toWorld(ax, ay);
    this.r.cam.x += wx - wx2; this.r.cam.y += wy - wy2;
    // wheel ticks scale the renderer's cached layer; the full redraw happens once the zoom stops
    this.r.moving = true;
    clearTimeout(this.settle);
    this.settle = setTimeout(() => { this.r.moving = false; this.draw(); }, 140);
    this.draw();
  }
  goTo(x, y, s) { Object.assign(this.r.cam, { x, y }); if (s) this.r.cam.s = s; this.clamp(); this.draw(); }
  fit() { const b = this.tree.bounds; this.goTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, this.minScale()); }

  draw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      if (this.root.hidden || !this.r.w) return;
      this.r.time = t;
      const v = { alloc: this.state.alloc, mastery: this.state.variant, classIndex: 0, ascId: null, hover: this.hover, preview: this.preview, matches: this.matches, focus: this.focus };
      this.r.draw(v);
      this.r.drawMinimap($('.at-mini', this.root), v);
      if (this.preview.add.size || this.matches.size) this.draw(); // dashed path / search pulse animate
    });
  }

  // ------------------------------------------------------------ allocation
  activate(node) {
    if (!node) return;
    if (this.state.alloc.has(node.id)) {
      const gone = this.tree.orphansOf(node, this.state);
      this.commit(() => gone.forEach((n) => { this.state.alloc.delete(n.id); this.state.variant.delete(n.id); }));
      this.toast(gone.length > 1 ? `${gone.length} passivas do Atlas removidas` : `${node.name} removida`);
      return;
    }
    const path = this.tree.pathTo(node, this.state);
    if (!path) { this.toast('Sem caminho até este nó'); return; }
    if (node.isMultipleChoiceVariant) { this.openVariant(node, path); return; }
    this.commit(() => path.forEach((n) => this.state.alloc.add(n.id)));
    if (this.state.alloc.size > this.tree.totalPoints) this.toast(`Acima dos ${this.tree.totalPoints} pontos do Atlas`);
  }
  openVariant(node, path) {
    const pop = $('.at-variant', this.root);
    $('.at-tip', this.root).hidden = true;
    const cur = this.state.variant.get(node.id);
    pop.innerHTML = `<header><span class="eyebrow">Escolha uma variante</span><h3>${esc(node.name)}</h3></header>
      <ul role="listbox" aria-label="Variantes de ${esc(node.name)}">${node.variantEffects.map((e) => `
        <li><button type="button" role="option" data-effect="${e.effect}" aria-selected="${String(e.effect) === String(cur)}">${e.stats.map(statHTML).join('<br>')}</button></li>`).join('')}</ul>`;
    const [sx, sy] = this.r.toScreen(node.x, node.y);
    this.place(pop, sx, sy);
    pop.querySelector('button')?.focus();
    pop.onclick = (ev) => {
      const b = ev.target.closest('button[data-effect]');
      if (!b) return;
      this.commit(() => { path.forEach((n) => this.state.alloc.add(n.id)); this.state.variant.set(node.id, b.dataset.effect); });
      pop.hidden = true;
    };
  }

  // ------------------------------------------------------------ hover / tooltip
  place(el, sx, sy) {
    el.style.visibility = 'hidden'; el.hidden = false;
    const host = this.root.getBoundingClientRect(), r = el.getBoundingClientRect();
    let x = sx + 22, y = sy + 18;
    if (x + r.width > host.width - 12) x = sx - r.width - 22;
    if (y + r.height > host.height - 12) y = Math.max(12, host.height - r.height - 12);
    el.style.transform = `translate(${Math.max(12, x)}px, ${Math.max(12, y)}px)`;
    el.style.visibility = '';
  }
  hoverAt(x, y) {
    const n = this.r.hit(x, y);
    if (n === this.hover) { if (n) this.place($('.at-tip', this.root), x, y); return; }
    this.hover = n;
    this.cv.style.cursor = n ? 'pointer' : '';
    let info = null;
    this.preview = { add: new Set(), remove: new Set() };
    if (n && this.state.alloc.has(n.id)) { info = { remove: this.tree.orphansOf(n, this.state) }; this.preview.remove = new Set(info.remove.map((o) => o.id)); }
    else if (n) { info = { path: this.tree.pathTo(n, this.state) }; if (info.path) this.preview.add = new Set(info.path.map((o) => o.id)); }
    this.tip(n, x, y, info);
    this.draw();
  }
  tip(node, sx, sy, info) {
    const tip = $('.at-tip', this.root);
    if (!node || node.type === 'classStart') { tip.hidden = true; return; }
    const alloc = this.state.alloc.has(node.id);
    let body = `<ul class="tip-stats">${(node.stats || []).map((s) => `<li>${statHTML(s)}</li>`).join('')}</ul>`;
    if (node.variantEffects) {
      const cur = this.state.variant.get(node.id);
      body += `<ul class="tip-effects">${node.variantEffects.map((e) => `<li class="${String(e.effect) === String(cur) ? 'on' : ''}">${e.stats.map(statHTML).join('<br>')}</li>`).join('')}</ul>`;
    }
    if (node.reminderText?.length) body += `<p class="tip-reminder">${node.reminderText.map(esc).join('<br>')}</p>`;
    if (node.flavourText?.length) body += `<p class="tip-flavour">${[].concat(node.flavourText).map(esc).join('<br>')}</p>`;
    let foot;
    if (alloc) {
      const k = info?.remove?.length || 1;
      foot = `<span class="tip-cost remove">−${k} ${k === 1 ? 'ponto' : 'pontos'}</span><span>${k > 1 ? 'Remove este nó e os desconectados' : 'Clique para remover'}</span>`;
      if (node.isMultipleChoiceVariant) foot += '<span class="tip-hint">Botão direito: trocar variante</span>';
    } else if (info?.path) {
      const k = info.path.length;
      const extra = k > 1 ? aggregate(info.path.slice(0, -1).flatMap((p) => p.stats || [])) : [];
      if (extra.length) body += `<div class="tip-path"><span class="eyebrow">No caminho (${k - 1})</span><ul>${extra.slice(0, 6).map((e) => `<li>${statHTML(e.text)}</li>`).join('')}${extra.length > 6 ? `<li class="more">+${extra.length - 6} outros</li>` : ''}</ul></div>`;
      foot = `<span class="tip-cost">+${k} ${k === 1 ? 'ponto' : 'pontos'}</span><span>Clique para alocar</span>`;
    } else foot = '<span>Sem caminho disponível</span>';
    const cluster = this.clusterOf(node);
    tip.className = 'tip at-tip t-' + (node.type === 'wormhole' ? 'keystone' : node.type) + (alloc ? ' is-alloc' : '');
    tip.innerHTML = `<header><span class="eyebrow">${TYPE[node.type] || ''}${cluster ? ' · ' + esc(cluster) : ''}</span><h3>${esc(node.name)}</h3></header>${body}<footer>${foot}</footer>`;
    this.place(tip, sx, sy);
  }

  // Each Atlas cluster carries an emblem (decorative mastery) named after its mechanic: label stats by the nearest one.
  clusterOf(node) {
    this.emblems ??= [...this.tree.nodes.values()].filter((n) => n.deco && n.x !== undefined);
    let best = null, d = 2600 ** 2;
    for (const m of this.emblems) { const k = (m.x - node.x) ** 2 + (m.y - node.y) ** 2; if (k < d) { d = k; best = m; } }
    return best?.name || '';
  }

  // ------------------------------------------------------------ panel
  renderPanel() {
    const used = this.state.alloc.size, max = this.tree.totalPoints;
    $('.at-pts', this.root).innerHTML = `${used}<small>/${max}</small>`;
    const m = $('.at-meter', this.root);
    m.classList.toggle('over', used > max);
    m.firstElementChild.style.setProperty('--p', Math.min(1, used / max));
    const q = $('.at-filter', this.root).value.trim().toLowerCase();
    const by = new Map();
    for (const id of this.state.alloc) {
      const n = this.tree.nodes.get(id);
      if (!n) continue;
      const v = n.variantEffects?.find((e) => String(e.effect) === String(this.state.variant.get(id)));
      const lines = n.type === 'wormhole' ? [] : v ? v.stats : n.isMultipleChoiceVariant ? [] : n.stats || [];
      const c = this.clusterOf(n) || 'Outros';
      if (!by.has(c)) by.set(c, { lines: [], keys: [] });
      by.get(c).lines.push(...lines);
      if (n.type === 'keystone') by.get(c).keys.push(n.name);
    }
    const html = [...by].sort((a, b) => b[1].lines.length - a[1].lines.length).map(([c, g]) => {
      const rows = aggregate(g.lines).filter((e) => !q || e.text.toLowerCase().includes(q) || c.toLowerCase().includes(q));
      if (!rows.length && !g.keys.length) return '';
      return `<details open><summary><span>${esc(c)}</span><small class="num">${rows.length}</small></summary><ul>${g.keys.map((k) => `<li class="at-key">${esc(k)}</li>`).join('')}${rows.map((e) => `<li>${statHTML(e.text)}</li>`).join('')}</ul></details>`;
    }).join('');
    $('.at-stats', this.root).innerHTML = html || `<div class="empty"><p>${this.state.alloc.size ? 'Nada corresponde ao filtro.' : 'Clique em qualquer passiva do Atlas para traçar o caminho a partir do centro.'}</p></div>`;
  }

  search(text) {
    this.hits = this.tree.search(text);
    this.hitIdx = -1;
    this.matches = new Set(this.hits.map((n) => n.id));
    $('.at-count', this.root).textContent = text.trim().length >= 2 ? `${this.hits.length}` : '';
    this.draw();
  }
  step(dir) {
    if (!this.hits?.length) return;
    this.hitIdx = (this.hitIdx + dir + this.hits.length) % this.hits.length;
    const n = this.hits[this.hitIdx];
    this.focus = n.id;
    this.goTo(n.x, n.y, Math.max(this.r.cam.s, 0.35));
  }

  // ------------------------------------------------------------ events
  bind() {
    const cv = this.cv, root = this.root;
    let press = null;
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); press = { x: e.offsetX, y: e.offsetY, lx: e.offsetX, ly: e.offsetY, moved: false }; $('.at-variant', root).hidden = true; });
    cv.addEventListener('pointermove', (e) => {
      if (press) {
        if (!press.moved && Math.hypot(e.offsetX - press.x, e.offsetY - press.y) > 4) { press.moved = true; cv.classList.add('grabbing'); $('.at-tip', root).hidden = true; this.hover = null; }
        if (press.moved) {
          this.r.cam.x -= (e.offsetX - press.lx) / this.r.cam.s; this.r.cam.y -= (e.offsetY - press.ly) / this.r.cam.s;
          press.lx = e.offsetX; press.ly = e.offsetY;
          this.clamp(); this.draw();
        }
        return;
      }
      if (e.pointerType === 'mouse') this.hoverAt(e.offsetX, e.offsetY);
    });
    cv.addEventListener('pointerup', (e) => {
      cv.classList.remove('grabbing');
      if (press && !press.moved) {
        this.activate(this.r.hit(e.offsetX, e.offsetY));
        this.hover = null;
        if ($('.at-variant', root).hidden) this.hoverAt(e.offsetX, e.offsetY); // keep the variant picker unobstructed
      }
      press = null;
    });
    cv.addEventListener('pointerleave', () => { if (!press) { this.hover = null; this.preview = { add: new Set(), remove: new Set() }; $('.at-tip', root).hidden = true; this.draw(); } });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-(e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY) * 0.0016), e.offsetX, e.offsetY); }, { passive: false });
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const n = this.r.hit(e.offsetX, e.offsetY);
      if (n?.isMultipleChoiceVariant && this.state.alloc.has(n.id)) this.openVariant(n, []);
    });
    const mini = $('.at-mini', root);
    const miniMove = (e) => { const [x, y] = this.r.miniToWorld(e.offsetX, e.offsetY); this.goTo(x, y); };
    mini.addEventListener('pointerdown', (e) => { mini.setPointerCapture(e.pointerId); miniMove(e); mini.onpointermove = miniMove; });
    mini.addEventListener('pointerup', () => (mini.onpointermove = null));
    $('.at-filter', root).addEventListener('input', () => this.renderPanel());
    const si = $('.at-search', root);
    si.addEventListener('input', () => this.search(si.value));
    si.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') { si.value = ''; this.search(''); si.blur(); } });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-at]');
      if (!b) return;
      const s = this.tree.classStart.get(0);
      ({
        zin: () => this.zoom(1.4), zout: () => this.zoom(1 / 1.4), fit: () => this.fit(), home: () => this.goTo(s.x, s.y, 0.3),
        reset: () => { this.commit(() => { this.state.alloc = new Set(); this.state.variant = new Map(); }); this.toast('Atlas limpo'); },
        copy: async () => { try { await navigator.clipboard.writeText(SITE + this.encode()); this.toast('Link do Atlas copiado'); } catch { prompt('Link do Atlas', SITE + this.encode()); } },
        site: () => window.open(SITE + this.encode(), '_blank', 'noopener'),
        paste: async () => {
          let text = '';
          try { text = await navigator.clipboard.readText(); } catch { /* clipboard blocked: ask */ }
          if (!/atlas-skill-tree\/|^[A-Za-z0-9_-]{8,}={0,2}$/.test(text.trim())) text = prompt('Cole o link ou código do Atlas (pathofexile.com/fullscreen-atlas-skill-tree/…)') || '';
          if (!text.trim()) return;
          try { const d = this.decode(text); this.commit(() => this.restore(d)); this.toast(`Atlas importado: ${this.state.alloc.size} pontos`); }
          catch (err) { this.toast('Código do Atlas inválido: ' + err.message); }
        },
      })[b.dataset.at]?.();
    });
    document.addEventListener('keydown', (e) => {
      if (document.body.dataset.view !== 'atlas' || e.target.matches?.('input, textarea, select')) return;
      if (e.key === '+' || e.key === '=') this.zoom(1.4);
      else if (e.key === '-') this.zoom(1 / 1.4);
      else if (e.key === '0') this.fit();
      else if (e.key === '/') { e.preventDefault(); si.focus(); }
      else if (e.key === 'Escape') { $('.at-variant', root).hidden = true; $('.at-tip', root).hidden = true; }
    });
    new ResizeObserver(() => this.resize()).observe(cv);
  }
}
