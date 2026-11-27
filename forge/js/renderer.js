// Canvas renderer for the passive tree. Uses PoB's real sprite sheets for icons, frames and
// group art; connections are drawn as vector strokes so states (allocated / preview / removal) read clearly.
import { SPRITE_ZOOM } from './tree.js';

const ASSET_ROOT = '../assets/tree/';
const START_ART = ['centerscion', 'centermarauder', 'centerranger', 'centerwitch', 'centerduelist', 'centertemplar', 'centershadow'];
const HIT_R = { normal: 52, notable: 72, keystone: 100, mastery: 70, socket: 70, wormhole: 80, ascStart: 0, classStart: 0 };
const OVERLAY_TYPE = { normal: 'Normal', notable: 'Notable', keystone: 'Keystone', socket: 'Socket' };
const hitR = (n) => n.frameR || HIT_R[n.type] || 0; // PoE2: PoB2's frame half-extent (its hit circle)

const C = {
  edge: 'rgba(150,132,98,0.30)',
  edgeAlloc: '#e7c47a',
  edgeAllocGlow: 'rgba(231,190,105,0.22)',
  add: '#f39352',
  addGlow: 'rgba(243,147,82,0.28)',
  remove: '#e5534b',
  removeGlow: 'rgba(229,83,75,0.25)',
  match: '#8fd4ff',
  // PoB2 weapon set colours: set I uses colorCodes.NEGATIVE, set II colorCodes.POSITIVE
  ws1: '#dd0022',
  ws1Glow: 'rgba(221,0,34,0.26)',
  ws2: '#33ff77',
  ws2Glow: 'rgba(51,255,119,0.22)',
};

export class Renderer {
  constructor(canvas, tree, root = ASSET_ROOT) {
    this.root = root;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tree = tree;
    this.cam = { x: 0, y: 0, s: 0.1 };
    this.view = null;
    this.images = {};
    this.onNeedsDraw = () => {};
    this.dpr = 1;
    this.time = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.loadImages();
    this.buildGrid();
  }

  // PoE2: every sheet the static layer draws is loaded and decoded at boot (a first drawImage of an undecoded
  // sheet decoded synchronously: a 273 ms pan frame); only the 35 ascendancy art layers, one per file and one
  // drawn at a time, stay lazy. `ready` resolves once the eager sheets are decoded.
  loadImages() {
    const files = new Set(Object.values(this.tree.sprites).map((s) => s.file));
    const eager = [];
    for (const f of files) {
      if (this.tree.poe2 ? /^ascendancy-background_1500/.test(f) : /mastery-active-effect|tattoo|jewel-radius|line-3/.test(f)) continue;
      eager.push(this.image(f).loaded.then(() => this.images[f]));
    }
    // a decoded sheet still uploads to the GPU on its first draw (~250 ms for the first zoomed-in frame):
    // draw each one once, 1 px, into the visible canvas at boot; the next frame clears it
    this.ready = Promise.all(eager).then((imgs) => { for (const img of imgs) if (img.naturalWidth) this.ctx.drawImage(img, 0, 0, 1, 1); });
  }

  image(f) {
    let img = this.images[f];
    if (!img) {
      img = this.images[f] = new Image();
      img.decoding = 'async';
      img.src = this.root + f;
      // usable only once decoded, so drawing never waits on a decode; one static re-render per sheet
      img.loaded = img.decode().catch(() => {}).then(() => { img.ready = true; this.imgVer = (this.imgVer || 0) + 1; this.onNeedsDraw(); });
    }
    return img;
  }

  buildGrid() {
    this.gridVer = (this.gridVer || 0) + 1; // the node set changed (cluster jewels): static layer is stale
    this.ascGroups = null;
    this.cell = 500;
    this.grid = new Map();
    for (const n of this.tree.nodes.values()) {
      if (n.hidden || n.x === undefined) continue;
      const k = Math.floor(n.x / this.cell) + ',' + Math.floor(n.y / this.cell);
      if (!this.grid.has(k)) this.grid.set(k, []);
      this.grid.get(k).push(n);
    }
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.layer = null; // the cached static layer is sized to the view
  }

  toScreen(x, y) { return [(x - this.cam.x) * this.cam.s + this.w / 2, (y - this.cam.y) * this.cam.s + this.h / 2]; }
  toWorld(sx, sy) { return [(sx - this.w / 2) / this.cam.s + this.cam.x, (sy - this.h / 2) / this.cam.s + this.cam.y]; }

  visible(n, v) {
    if (n.hidden || n.isBloodline || n.x === undefined) return false;
    if (n.unlock && !this.tree.unlocked(n, v.alloc)) return false;
    if (n.ascendancyName) return n.ascendancyName === v.ascId;
    return true;
  }

  isAlloc(n, v) {
    return v.alloc.has(n.id) || (n.type === 'classStart' && n.classStarts.includes(v.classIndex)) || (n.type === 'ascStart' && n.ascendancyName === v.ascId);
  }

  hit(sx, sy) {
    const v = this.view;
    const [wx, wy] = this.toWorld(sx, sy);
    const cx = Math.floor(wx / this.cell), cy = Math.floor(wy / this.cell);
    let best = null, bestD = Infinity;
    const minR = 14 / this.cam.s; // keep a usable target when zoomed far out
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const n of this.grid.get(cx + i + ',' + (cy + j)) || []) {
        if (!this.visible(n, v) || n.deco) continue;
        let r = hitR(n);
        if (!r) continue;
        if (n.ascendancyName && !n.frameR) r *= 1.15;
        r = Math.max(r, minR);
        const d = (n.x - wx) ** 2 + (n.y - wy) ** 2;
        if (d < r * r && d < bestD) { best = n; bestD = d; }
      }
    }
    return best;
  }

  // PoE1 sheets are looked up by kind; PoE2 assets by PoB2's asset name (kind 'dim' = unallocated icon art)
  sprite(kind, key) {
    let sheet, c;
    if (this.tree.poe2) ({ sheet, c } = this.tree.asset(key, kind === 'dim') || {});
    else { sheet = this.tree.sprites[kind]; c = sheet?.coords[key]; }
    if (!c) return null;
    const img = this.tree.poe2 ? this.image(sheet.file) : this.images[sheet.file];
    if (!img?.ready || !img.naturalWidth) return null;
    return { img, c, zoom: sheet.zoom || SPRITE_ZOOM };
  }

  // Red-shifted copy of a sprite sheet for the removal preview. ctx.filter per draw costs ~15 ms per node
  // (a 120-node preview took 2 s a frame), so the filter runs once per sheet and the result is cached.
  tinted(img) {
    this.tintCache ??= new Map();
    let c = this.tintCache.get(img);
    if (!c) {
      c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d');
      x.filter = 'hue-rotate(-40deg) saturate(1.6)';
      x.drawImage(img, 0, 0);
      this.tintCache.set(img, c);
      // drawing from a canvas (or ImageBitmap) source stays ~3x slower than from a decoded <img>: swap one in once ready
      c.toBlob((blob) => {
        if (!blob) return;
        const im = new Image();
        im.onload = () => { this.tintCache.set(img, im); this.onNeedsDraw(); };
        im.src = URL.createObjectURL(blob);
      });
    }
    return c;
  }

  drawSprite(kind, key, x, y, scale = 1, flipY = false, anchor = 'center') {
    let s = this.sprite(kind, key);
    if (!s) return false;
    const [sx, sy, sw, sh] = s.c;
    if (this.tint) s = { ...s, img: this.tinted(s.img) };
    const w = (sw / s.zoom) * scale * this.cam.s, h = (sh / s.zoom) * scale * this.cam.s;
    const [px, py] = this.toScreen(x, y);
    const ctx = this.ctx;
    if (flipY) {
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(1, -1);
      ctx.drawImage(s.img, sx, sy, sw, sh, -w / 2, anchor === 'bottom' ? -h : -h / 2, w, h);
      ctx.restore();
    } else ctx.drawImage(s.img, sx, sy, sw, sh, px - w / 2, anchor === 'bottom' ? py - h : py - h / 2, w, h);
    return true;
  }

  // PoE2 asset drawn with PoB2's half-extent in tree units (null = its natural size), optionally rotated
  drawAsset(name, x, y, half, dim = false, angle = 0) {
    const s = this.sprite(dim ? 'dim' : '', name);
    if (!s) return false;
    const scale = half ? (half * 2 * s.zoom) / s.c[2] : 1;
    if (!angle) return this.drawSprite(dim ? 'dim' : '', name, x, y, scale);
    const w = (s.c[2] / s.zoom) * scale * this.cam.s, h = (s.c[3] / s.zoom) * scale * this.cam.s;
    const [px, py] = this.toScreen(x, y), ctx = this.ctx;
    ctx.save(); ctx.translate(px, py); ctx.rotate(angle);
    ctx.drawImage(s.img, s.c[0], s.c[1], s.c[2], s.c[3], -w / 2, -h / 2, w, h);
    ctx.restore();
    return true;
  }

  // Two layers. The static one (backdrop, group art, base connections, unallocated nodes) is rendered into an
  // offscreen canvas a margin larger than the view and only re-rendered when the build state, the zoom level or the
  // covered area changes; panning just moves it, and during a zoom animation it is scaled until the zoom settles.
  // The dynamic layer (allocated and previewed paths, jewel rings, hover, search) is drawn every frame on top.
  // At 1920x1080 @1.5x a full redraw cost 45-76 ms; a frame is now one blit plus the dynamic layer.
  draw(view) {
    this.view = view;
    const ctx = this.ctx;
    const { w, h } = this;
    if (!w || !h) return; // not laid out yet: a 0-size layer canvas can't be blitted
    const s = this.cam.s;
    const lod = s < 0.055 ? 0 : s < 0.11 ? 1 : 2;
    const key = this.staticKey(view, lod);
    const L = this.layer;
    const inside = L && this.layerCovers(L);
    if (!L || L.key !== key || (!this.moving && (L.s !== s || !inside)) || (this.moving && L.s === s && !inside)) this.renderLayer(view, lod, key);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.cssBackdrop(); // the backdrop is the canvas element's CSS background (a full-size pattern fill cost ~30-100 ms)
    this.blitLayer();
    this.drawDynamic(view, lod);
  }

  // The static layer ignores the allocation (it draws every node unallocated; the dynamic layer paints allocated ones
  // on top), so allocating or removing nodes never re-renders it.
  staticKey(view, lod) {
    if (view.heat !== this.heatRef) { this.heatRef = view.heat; this.heatVer = (this.heatVer || 0) + 1; }
    return [view.classIndex, view.ascId, lod, this.imgVer || 0, this.gridVer || 0, this.heatVer || 0, Object.keys(view.tattoos || {}).join(), view.heat ? [...view.alloc].join() : ''].join('|'); // the heat map skips allocated nodes
  }

  layerCovers(L) {
    const s = this.cam.s;
    return Math.abs(this.cam.x - L.cx) + this.w / 2 / s <= L.W / 2 / L.s + 1 && Math.abs(this.cam.y - L.cy) + this.h / 2 / s <= L.H / 2 / L.s + 1;
  }

  renderLayer(view, lod, key) {
    // 15% margin each side; resolution capped at 1.25x (cost scales with pixels; allocated nodes stay full-res above)
    const m = 0.15, W = Math.round(this.w * (1 + 2 * m)), H = Math.round(this.h * (1 + 2 * m)), d = Math.min(this.dpr, 1.25);
    const c = this.layerCanvas ??= document.createElement('canvas');
    if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
    const saved = [this.ctx, this.w, this.h];
    this.ctx = c.getContext('2d');
    this.w = W; this.h = H; // the camera stays centred, so toScreen() now maps into the layer
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
    this.ctx.clearRect(0, 0, W, H);
    this.drawStatic({ ...view, alloc: new Set(), mastery: new Map(), preview: { add: new Set(), remove: new Set() }, matches: new Set(), hover: null, heatAlloc: view.alloc }, lod);
    [this.ctx, this.w, this.h] = saved;
    this.layer = { canvas: c, key, s: this.cam.s, cx: this.cam.x, cy: this.cam.y, W, H };
  }

  blitLayer() {
    const L = this.layer, k = this.cam.s / L.s;
    const [x, y] = this.toScreen(L.cx, L.cy);
    this.ctx.drawImage(L.canvas, x - (L.W * k) / 2, y - (L.H * k) / 2, L.W * k, L.H * k);
  }

  viewBox(pad) {
    const [wx0, wy0] = this.toWorld(-pad * this.cam.s, -pad * this.cam.s);
    const [wx1, wy1] = this.toWorld(this.w + pad * this.cam.s, this.h + pad * this.cam.s);
    return (x, y, r = 0) => x + r > wx0 && x - r < wx1 && y + r > wy0 && y - r < wy1;
  }

  decoOf(group) {
    this.decos ??= new Map([...this.tree.nodes.values()].filter((n) => n.deco && n.groupRef).map((n) => [n.groupRef, n]));
    return this.decos.get(group);
  }

  // ascendancy groups get no regular group art (computed once: it was a per-frame scan of every group)
  ascGroup(g) {
    this.ascGroups ??= new Set([...this.tree.groups.values()].filter((gr) => gr.nodes.some((id) => this.tree.nodes.get(String(id))?.ascendancyName)));
    return this.ascGroups.has(g);
  }

  edgeStroke(list, color, wBase, glow, glowW, lod) {
    if (!list.length) return;
    const ctx = this.ctx, s = this.cam.s, width = (b) => Math.max(b * s, 0.8);
    const path = new Path2D();
    for (const e of list) this.edgePath(path, e);
    ctx.lineCap = 'round';
    if (glow && lod > 0) { ctx.strokeStyle = glow; ctx.lineWidth = width(glowW); ctx.stroke(path); }
    ctx.strokeStyle = color; ctx.lineWidth = width(wBase); ctx.stroke(path);
  }

  drawStatic(view, lod) {
    const ctx = this.ctx, s = this.cam.s;
    const inView = this.viewBox(1200);
    // Group art
    if (this.tree.poe2) this.drawClassArt(view);
    if (lod > 0) {
      ctx.globalAlpha = this.tree.poe2 ? 1 : 0.55; // PoB2 draws group art at full strength
      for (const g of this.tree.groups.values()) {
        if (!g.bg || g.proxy || !inView(g.x, g.y, 800) || this.ascGroup(g)) continue;
        const gx = g.x + (g.bg.offsetX || 0), gy = g.y + (g.bg.offsetY || 0); // PoB2 offsets, in tree units
        if (g.bg.isHalfImage) {
          this.drawSprite('groupBackground', g.bg.image, gx, gy, 1, false, 'bottom');
          this.drawSprite('groupBackground', g.bg.image, gx, gy, 1, true, 'bottom');
        } else this.drawSprite('groupBackground', g.bg.image, gx, gy);
      }
      // cluster-jewel subgraphs (PoB's "Alt" backgrounds; the large one is a half image mirrored)
      for (const g of this.tree.extraGroups || []) {
        if (!inView(g.x, g.y, 800)) continue;
        if (g.size === 3) {
          this.drawSprite('groupBackground', 'GroupBackgroundLargeHalfAlt', g.x, g.y, 1, false, 'bottom');
          this.drawSprite('groupBackground', 'GroupBackgroundLargeHalfAlt', g.x, g.y, 1, true, 'bottom');
        } else if (g.size) this.drawSprite('groupBackground', g.size === 2 ? 'GroupBackgroundMediumAlt' : 'GroupBackgroundSmallAlt', g.x, g.y);
      }
      ctx.globalAlpha = 1;
    }

    // Ascendancy backdrop
    const ascStart = !this.tree.poe2 && view.ascId && this.tree.ascStart.get(view.ascId);
    if (ascStart) {
      const g = ascStart.groupRef;
      ctx.globalAlpha = 0.9;
      this.drawSprite('ascendancy', 'Classes' + view.ascId, g.x, g.y, 1.02);
      ctx.globalAlpha = 1;
    }

    // Class start art (PoE2: drawClassArt)
    for (const n of this.tree.poe2 ? [] : this.tree.classStart.values()) {
      if (!inView(n.x, n.y, 700)) continue;
      const active = n.classStartIndex === view.classIndex;
      ctx.globalAlpha = active ? 1 : 0.65;
      if (this.tree.atlas) this.drawSprite('startNode', 'AtlasPassiveSkillScreenStart', n.x, n.y, 1.0);
      else if (active) this.drawSprite('startNode', START_ART[n.classStartIndex], n.x, n.y, 1.0);
      else this.drawSprite('startNode', 'PSStartNodeBackgroundInactive', n.x, n.y, 1.0);
      ctx.globalAlpha = 1;
    }

    // Base connections (any edge not fully allocated; allocated ones are drawn on the dynamic layer)
    const base = [];
    for (const e of this.tree.edges) {
      const { a, b } = e;
      if (!this.visible(a, view) || !this.visible(b, view)) continue;
      if (!inView(a.x, a.y) && !inView(b.x, b.y)) continue;
      if (this.isAlloc(a, view) && this.isAlloc(b, view)) continue;
      base.push(e);
    }
    this.edgeStroke(base, C.edge, 7, null, 0, lod);

    // PoE2 notable/keystone effect art and group emblems: PoB2 draws them at 15% until allocated
    if (this.tree.poe2 && lod > 0) {
      ctx.globalAlpha = 0.15;
      for (const n of this.tree.nodes.values()) {
        if (!n.effect || !(n.effectR || n.deco) || !this.visible(n, view) || !inView(n.x, n.y, 400)) continue;
        this.drawAsset(n.effect, n.x, n.y, n.effectR || n.iconR);
      }
      ctx.globalAlpha = 1;
    }

    // Node power heat map (PoB's colours: red = offence, blue = defence, sqrt(power / max * 1.5))
    if (view.heat) {
      const H = view.heat;
      const col = (v, m) => Math.min(1, Math.sqrt(Math.max(v, 0) / (m || 1) * 1.5));
      for (const n of this.tree.nodes.values()) {
        const p = H.nodes[n.id];
        if (!p || view.heatAlloc?.has(n.id) || !this.visible(n, view) || !inView(n.x, n.y, 200)) continue; // PoB shows power on unallocated nodes only
        let r, g, b;
        // PoB's node power themes (Options): RED/BLUE, RED/GREEN, GREEN/BLUE = offence/defence colours
        if (H.combined) {
          const dps = col(p.o, H.max.o), def = col(p.d, H.max.d);
          const mix = (Math.max(dps - 0.5, 0) + Math.max(def - 0.5, 0)) / 2;
          [r, g, b] = H.theme === 'RED/GREEN' ? [dps, def, mix] : H.theme === 'GREEN/BLUE' ? [mix, dps, def] : [dps, mix, def];
        } else {
          const v = col(p.s, H.max.s);
          [r, g, b] = H.theme === 'RED/GREEN' ? [0, v, 0] : H.theme === 'GREEN/BLUE' ? [0, 0, v] : [v, 0, 0];
        }
        if (r + g + b < 0.04) continue;
        const [x, y] = this.toScreen(n.x, n.y);
        const rad = (n.type === 'keystone' ? 78 : n.type === 'notable' ? 62 : 44) * s * 1.4 + 2.5; // halo larger than the icon so it shows when zoomed in
        ctx.fillStyle = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},0.9)`;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Unallocated nodes
    for (const n of this.tree.nodes.values()) {
      if (!this.visible(n, view) || !inView(n.x, n.y, 200) || this.isAlloc(n, view)) continue;
      if (n.type === 'classStart' || (n.type === 'ascStart' && lod === 0)) continue;
      if (lod === 0) this.drawDot(n, 'none');
      else this.drawNode(n, 'none', view, lod);
      if (view.tattoos?.[n.id] && lod > 0) this.drawTattooMark(n);
    }
  }

  drawDynamic(view, lod) {
    const ctx = this.ctx, s = this.cam.s;
    const inView = this.viewBox(300);
    const rem = view.preview.remove, add = view.preview.add;
    if (this.tree.poe2 && lod > 0) {
      // allocated nodes light their effect art at full strength, beneath the static layer like PoB2's draw order
      ctx.globalCompositeOperation = 'destination-over';
      for (const id of view.alloc) {
        const n = this.tree.nodes.get(id);
        if (n?.effect && n.effectR && this.visible(n, view) && inView(n.x, n.y, 400)) this.drawAsset(n.effect, n.x, n.y, n.effectR);
      }
      ctx.globalCompositeOperation = 'source-over';
      // nodes behind an unlock constraint are not in the static layer: draw the unlocked ones and their links here
      const base = [];
      for (const n of this.tree.locked) {
        if (!this.visible(n, view) || !inView(n.x, n.y, 400)) continue;
        if (n.deco) { ctx.globalAlpha = 0.15; this.drawAsset(n.effect, n.x, n.y, n.iconR); ctx.globalAlpha = 1; continue; }
        if (!this.isAlloc(n, view) && !add.has(n.id)) this.drawNode(n, 'none', view, lod);
      }
      for (const e of this.tree.lockedEdges) {
        if (this.visible(e.a, view) && this.visible(e.b, view) && (inView(e.a.x, e.a.y) || inView(e.b.x, e.b.y)) && !(this.isAlloc(e.a, view) && this.isAlloc(e.b, view))) base.push(e);
      }
      this.edgeStroke(base, C.edge, 7, null, 0, lod);
    }
    const groups = { alloc: [], add: [], remove: [], ws1: [], ws2: [] };
    const ws = view.ws || new Map();
    for (const e of this.tree.edges) {
      const { a, b } = e;
      const aA = this.isAlloc(a, view), bA = this.isAlloc(b, view);
      if (!aA && !bA && !add.has(a.id) && !add.has(b.id)) continue;
      if (!this.visible(a, view) || !this.visible(b, view)) continue;
      if (!inView(a.x, a.y) && !inView(b.x, b.y)) continue;
      // PoB2 colours an allocated connector by the weapon set of either end
      const w = ws.get(a.id) || ws.get(b.id);
      if (aA && bA) groups[rem.has(a.id) || rem.has(b.id) ? 'remove' : w ? 'ws' + w : 'alloc'].push(e);
      else if ((add.has(a.id) || aA) && (add.has(b.id) || bA)) groups.add.push(e);
    }
    this.edgeStroke(groups.alloc, C.edgeAlloc, 9, C.edgeAllocGlow, 28, lod);
    this.edgeStroke(groups.ws1, C.ws1, 9, C.ws1Glow, 28, lod);
    this.edgeStroke(groups.ws2, C.ws2, 9, C.ws2Glow, 28, lod);
    this.edgeStroke(groups.remove, C.remove, 9, C.removeGlow, 28, lod);
    if (groups.add.length) {
      ctx.save();
      ctx.setLineDash([Math.max(26 * s, 3), Math.max(18 * s, 2)]);
      ctx.lineDashOffset = this.reducedMotion ? 0 : -this.time * 0.06;
      this.edgeStroke(groups.add, C.add, 9, C.addGlow, 28, lod);
      ctx.restore();
    }

    // Jewel radius rings (PoB's ring art) for allocated sockets with a radius jewel, and the radii of a hovered socket
    if (view.jewels) this.drawJewelRadii(view, inView);

    // Allocated and previewed nodes only: the rest is in the static layer
    const seen = new Set();
    const nodeAt = (n) => {
      if (!n || seen.has(n) || !this.visible(n, view) || !inView(n.x, n.y, 200)) return;
      seen.add(n);
      if (n.type === 'classStart' || (n.type === 'ascStart' && lod === 0)) return;
      const alloc = this.isAlloc(n, view);
      const state = rem.has(n.id) ? 'remove' : alloc ? 'alloc' : add.has(n.id) ? 'path' : null;
      if (!state) return;
      if (lod === 0) this.drawDot(n, state);
      else this.drawNode(n, state, view, lod);
      if (alloc && view.tattoos?.[n.id] && lod > 0) this.drawTattooMark(n);
      if (alloc && ws.get(n.id) && state !== 'remove') this.drawWeaponSetRing(n, ws.get(n.id), lod);
    };
    for (const id of view.alloc) nodeAt(this.tree.nodes.get(id));
    for (const id of add) nodeAt(this.tree.nodes.get(id));
    // states the static layer can't know: masteries next to the allocation, Atlas emblems of allocated clusters
    if (lod === 2) {
      for (const id of view.alloc) {
        const n = this.tree.nodes.get(id);
        if (!n) continue;
        for (const o of n.adj) if (o.type === 'mastery' && !o.deco && !seen.has(o) && !this.isAlloc(o, view) && inView(o.x, o.y, 200)) { seen.add(o); this.drawNode(o, 'none', view, lod); }
        const deco = this.tree.atlas && n.groupRef && this.decoOf(n.groupRef);
        if (deco && !seen.has(deco) && inView(deco.x, deco.y, 200)) { seen.add(deco); this.drawNode(deco, 'none', view, lod); }
      }
    }
    const asc = view.ascId && this.tree.ascStart.get(view.ascId);
    if (asc) nodeAt(asc);
    for (const id of view.matches) { const n = this.tree.nodes.get(id); if (n && this.visible(n, view) && inView(n.x, n.y, 200)) this.drawMatchRing(n, n.id === view.focus); }
    const hover = view.hover;
    if (hover && this.visible(hover, view) && lod > 0) this.drawHoverRing(hover);
  }

  edgePath(path, e) {
    const [ax, ay] = this.toScreen(e.a.x, e.a.y);
    const [bx, by] = this.toScreen(e.b.x, e.b.y);
    if (e.arc) {
      const [cx, cy] = this.toScreen(e.arc.cx, e.arc.cy);
      const r = e.arc.r * this.cam.s;
      let a0 = Math.atan2(ay - cy, ax - cx), a1 = Math.atan2(by - cy, bx - cx);
      let d = a1 - a0;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      path.moveTo(ax, ay);
      path.arc(cx, cy, r, a0, a0 + d, d < 0);
    } else { path.moveTo(ax, ay); path.lineTo(bx, by); }
  }

  drawDot(n, state) {
    const ctx = this.ctx;
    const [x, y] = this.toScreen(n.x, n.y);
    const big = n.type === 'keystone' ? 3.4 : n.type === 'notable' ? 2.4 : n.type === 'mastery' ? 1.6 : 1.3;
    ctx.fillStyle = state === 'alloc' ? C.edgeAlloc : state === 'path' ? C.add : state === 'remove' ? C.remove : n.type === 'mastery' ? 'rgba(170,150,110,0.25)' : 'rgba(190,175,145,0.55)';
    ctx.beginPath(); ctx.arc(x, y, big, 0, Math.PI * 2); ctx.fill();
  }

  // PoB2 class art at the tree centre: the class (or chosen ascendancy) picture, the active ring turned towards the
  // class start, the frame on top; then the chosen ascendancy's own backdrop where its nodes sit.
  drawClassArt(view) {
    const cls = this.tree.classes[view.classIndex], bg = cls?.background;
    if (!bg) return;
    const asc = view.ascId && cls.ascendancies.find((a) => a.id === view.ascId);
    this.drawAsset(asc?.background?.image || bg.image, bg.x, bg.y, bg.width);
    const start = this.tree.classStart.get(view.classIndex);
    if (start) this.drawAsset('BGTreeActive', bg.x, bg.y, bg.active.width, false, Math.PI / 2 + Math.atan2(start.y - bg.y, start.x - bg.x));
    this.drawAsset('BGTree', bg.x, bg.y, bg.bg.width);
    const ab = asc?.background;
    if (ab) this.drawAsset(ab.image, ab.x, ab.y, ab.width);
  }

  // PoE2 node: icon (dimmed unless allocated, PoB2's LessLuminance) and the frame for its type and state
  drawNode2(n, state, lod) {
    const t = n.type;
    if (n.deco || t === 'classStart') return; // emblems: static effect pass; class starts: the class art
    if (t === 'ascStart') { this.drawAsset('AscendancyMiddle', n.x, n.y, n.frameR); return; }
    const ostate = state === 'alloc' || state === 'remove' ? 'alloc' : state === 'path' ? 'path' : 'unalloc';
    const overlay = (n.overlay || this.tree.raw.nodeOverlay[OVERLAY_TYPE[t]])?.[ostate];
    this.tint = state === 'remove';
    if (t === 'socket' || n.containJewelSocket) {
      // the socket frame is the node's base art; a socketed jewel is drawn over it, as PoB2 does
      this.drawAsset(overlay, n.x, n.y, n.iconR);
      const sock = this.tree.sockets?.[n.id];
      if (sock?.overlay && state === 'alloc') this.drawAsset(sock.overlay, n.x, n.y, n.frameR);
    } else {
      if (lod === 2) this.drawAsset(n.icon, n.x, n.y, n.iconR, state === 'none' || state === 'path');
      else this.drawDot(n, state);
      if (lod === 2 || t !== 'normal') this.drawAsset(overlay, n.x, n.y, n.frameR);
    }
    this.tint = false;
  }

  drawNode(n, state, view, lod) {
    if (this.tree.poe2) return this.drawNode2(n, state, lod);
    const t = n.type;
    const asc = !!n.ascendancyName;
    const lit = state !== 'none';
    if (n.deco) { // Atlas cluster emblem: lit once anything in its cluster is allocated
      this.drawSprite('mastery', n.icon, n.x, n.y);
      if (lod === 2 && n.groupRef.nodes.some((id) => view.alloc.has(String(id)))) this.drawSprite('masteryOverlay', n.icon, n.x, n.y);
      return;
    }
    if (t === 'wormhole') {
      this.drawSprite(lit ? 'wormholeActive' : 'wormholeInactive', 'Wormhole', n.x, n.y);
      this.drawSprite('frame', ['WormholeFrameUnallocated', 'WormholeFrameCanAllocate', 'WormholeFrameAllocated'][state === 'alloc' || state === 'remove' ? 2 : state === 'path' ? 1 : 0], n.x, n.y);
      return;
    }
    if (t === 'mastery') {
      if (lod < 2) return;
      const connected = [...n.adj].some((o) => this.isAlloc(o, view));
      if (state === 'alloc') this.drawSprite('masteryActiveSelected', n.activeIcon, n.x, n.y) || this.drawSprite('mastery', n.icon, n.x, n.y);
      else if (connected) this.drawSprite('masteryConnected', n.inactiveIcon, n.x, n.y) || this.drawSprite('mastery', n.icon, n.x, n.y);
      else { this.ctx.globalAlpha = 0.7; this.drawSprite('masteryInactive', n.inactiveIcon, n.x, n.y) || this.drawSprite('mastery', n.icon, n.x, n.y); this.ctx.globalAlpha = 1; }
      return;
    }
    if (t === 'ascStart') { this.drawSprite('ascendancy', 'AscendancyMiddle', n.x, n.y); return; }
    const frameState = state === 'alloc' || state === 'remove' ? 2 : state === 'path' ? 1 : 0;
    let iconKind = null, frameKind = 'frame', frame = null, overlay = null;
    if (t === 'keystone') { iconKind = 'keystone'; frame = ['KeystoneFrameUnallocated', 'KeystoneFrameCanAllocate', 'KeystoneFrameAllocated'][frameState]; }
    else if (t === 'notable') {
      iconKind = 'notable';
      if (asc) { frameKind = 'ascendancy'; frame = ['AscendancyFrameLargeNormal', 'AscendancyFrameLargeCanAllocate', 'AscendancyFrameLargeAllocated'][frameState]; }
      else frame = ['NotableFrameUnallocated', 'NotableFrameCanAllocate', 'NotableFrameAllocated'][frameState];
    } else if (t === 'socket') {
      const sock = this.tree.sockets?.[n.id];
      frame = sock?.alt ? ['JewelSocketAltNormal', 'JewelSocketAltCanAllocate', 'JewelSocketAltActive'][frameState]
        : ['JewelFrameUnallocated', 'JewelFrameCanAllocate', 'JewelFrameAllocated'][frameState];
      if (sock?.overlay && state === 'alloc') overlay = sock.overlay; // the socketed jewel, as PoB draws it
    }
    else {
      iconKind = 'normal';
      if (asc) { frameKind = 'ascendancy'; frame = ['AscendancyFrameSmallNormal', 'AscendancyFrameSmallCanAllocate', 'AscendancyFrameSmallAllocated'][frameState]; }
      else frame = ['PSSkillFrame', 'PSSkillFrameHighlighted', 'PSSkillFrameActive'][frameState];
    }
    if (iconKind && lod === 2) {
      const sheet = iconKind + (lit ? 'Active' : 'Inactive');
      if (!this.drawSprite(sheet, n.icon, n.x, n.y)) this.drawSprite(iconKind + 'Active', n.icon, n.x, n.y);
    } else if (iconKind) {
      this.drawDot(n, state);
    }
    this.tint = state === 'remove';
    if (lod === 2 || t !== 'normal') this.drawSprite(frameKind, frame, n.x, n.y);
    if (overlay) this.drawSprite('jewel', overlay, n.x, n.y);
    this.tint = false;
  }

  ring(name) {
    this.rings ??= {};
    if (!this.rings[name]) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => this.onNeedsDraw();
      img.src = this.root + 'rings/' + (this.tree.poe2 ? name.toLowerCase() + '.webp' : name + '.png');
      this.rings[name] = img;
    }
    const img = this.rings[name];
    return img.complete && img.naturalWidth ? img : null;
  }

  drawRingImage(name, x, y, size, angle) {
    const img = this.ring(name);
    if (!img || size <= 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle); // PoB slowly spins these; a fixed tilt keeps the two layers distinct without a redraw loop
    ctx.drawImage(img, -size, -size, size * 2, size * 2);
    ctx.restore();
  }

  drawJewelRadii(view, inView) {
    const J = view.jewels, s = this.cam.s, ctx = this.ctx;
    const pairs = { Maraketh: 'Maraketh', EternalEmpire: 'EternalEmpire', Vaal: 'Vaal', Karui: 'Karui', Templar: 'Templar', Kalguuran: 'Kalguuran' };
    for (const j of J.jewels) {
      const r = J.radii[j.radius - 1];
      const at = (j.keystones?.length ? j.keystones : [j.node]).map((id) => this.tree.nodes.get(id)).filter((n) => n && n.x !== undefined);
      if (!r) continue;
      for (const n of at) {
        if (!inView(n.x, n.y, r.outer)) continue;
        const [x, y] = this.toScreen(n.x, n.y);
        const outer = r.outer * s, inner = (j.keystones ? 150 : r.inner * 1.06) * s;
        ctx.globalAlpha = 0.95;
        if (pairs[j.kind]) {
          this.drawRingImage(`PassiveSkillScreen${j.kind}JewelCircle1`, x, y, outer, -0.35);
          this.drawRingImage(`PassiveSkillScreen${j.kind}JewelCircle2`, x, y, outer, 0.35);
        } else {
          this.drawRingImage('ShadedOuterRing', x, y, outer, -0.35);
          this.drawRingImage('ShadedOuterRingFlipped', x, y, outer, 0.35);
          if (inner > 0) {
            this.drawRingImage('ShadedInnerRing', x, y, inner, -0.6);
            this.drawRingImage('ShadedInnerRingFlipped', x, y, inner, 0.5);
          }
        }
        ctx.globalAlpha = 1;
      }
    }
    // Hovered socket: PoB draws every radius size in its colour (Thread of Hope-like jewels: the annuli)
    const h = view.hover;
    if (h && h.type === 'socket' && h.x !== undefined) {
      const placed = J.jewels.find((j) => j.node === h.id);
      const thread = placed && J.radii[placed.radius - 1]?.label === 'Variable';
      const [x, y] = this.toScreen(h.x, h.y);
      ctx.lineWidth = Math.max(1.5, 14 * s);
      for (const r of J.radii) {
        if (thread ? r.inner === 0 : r.inner !== 0) continue;
        ctx.strokeStyle = r.col;
        ctx.beginPath(); ctx.arc(x, y, r.outer * s, 0, Math.PI * 2); ctx.stroke();
        if (thread) { ctx.beginPath(); ctx.arc(x, y, r.inner * s, 0, Math.PI * 2); ctx.stroke(); }
      }
    }
  }

  drawTattooMark(n) {
    // tattooed node: an ink ring (PoB swaps the node art; the planner marks it and shows the tattoo in the tooltip)
    const ctx = this.ctx;
    const [x, y] = this.toScreen(n.x, n.y);
    const r = (n.type === 'keystone' ? 66 : n.type === 'notable' ? 50 : 36) * this.cam.s + 3;
    ctx.save();
    ctx.strokeStyle = 'rgba(92, 196, 176, 0.95)';
    ctx.lineWidth = Math.max(2, 9 * this.cam.s);
    ctx.setLineDash([Math.max(4, 16 * this.cam.s), Math.max(3, 10 * this.cam.s)]);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  // PoB2 tints the frame of a weapon set node with the set's colour; the planner rings it in that colour
  drawWeaponSetRing(n, w, lod) {
    const ctx = this.ctx;
    const [x, y] = this.toScreen(n.x, n.y);
    const r = lod === 0 ? 3.5 : (hitR(n) || 36) * this.cam.s + 1.5;
    ctx.save();
    ctx.strokeStyle = w === 1 ? C.ws1 : C.ws2;
    ctx.lineWidth = Math.max(1.5, 7 * this.cam.s);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  drawHoverRing(n) {
    const ctx = this.ctx;
    const [x, y] = this.toScreen(n.x, n.y);
    const r = (hitR(n) || 52) * this.cam.s * 1.15;
    const g = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 1.8);
    g.addColorStop(0, 'rgba(255,226,160,0.32)');
    g.addColorStop(1, 'rgba(255,226,160,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 1.8, 0, Math.PI * 2); ctx.fill();
  }

  drawMatchRing(n, focused) {
    const ctx = this.ctx;
    const [x, y] = this.toScreen(n.x, n.y);
    const base = Math.max((hitR(n) || 52) * this.cam.s * 1.2, 7);
    const pulse = this.reducedMotion ? 0 : (Math.sin(this.time / 380) + 1) / 2;
    ctx.strokeStyle = focused ? '#ffffff' : C.match;
    ctx.globalAlpha = focused ? 1 : 0.55 + 0.45 * pulse;
    ctx.lineWidth = focused ? 2.5 : 1.75;
    ctx.beginPath(); ctx.arc(x, y, base + pulse * 3, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Backdrop as the canvas element's CSS background: the browser composites it for free, while a full-size canvas
  // pattern fill cost 30-100 ms a frame. The tile is pre-dimmed once (it was drawn at 50% over #0a0908).
  cssBackdrop() {
    const st = this.canvas.style;
    const art = this.sprite('atlasBackground', 'AtlasPassiveBackground');
    const start = this.tree.atlas && this.tree.classStart.get(0);
    let img = null, size, pos, repeat;
    if (art && start) { // the Atlas's own concentric art, centred on its start and covering the tree
      const b = this.tree.bounds, d = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 1.05 * this.cam.s;
      const [x, y] = this.toScreen(start.x, start.y);
      img = this.bgUrl(art, false); size = `${d}px ${d}px`; pos = `${x - d / 2}px ${y - d / 2}px`; repeat = 'no-repeat';
    } else {
      const bg = this.sprite('background', 'Background2');
      if (bg && this.tree.poe2) { // PoB2 tiles it every 100 screen pixels, independent of zoom and pan
        img = this.bgUrl(bg, false); size = '100px 100px'; pos = '0px 0px'; repeat = 'repeat';
      } else if (bg) {
        const k = this.cam.s / SPRITE_ZOOM, [ox, oy] = this.toScreen(0, 0);
        img = this.bgUrl(bg, true); size = `${bg.c[2] * k}px ${bg.c[3] * k}px`; pos = `${ox}px ${oy}px`; repeat = 'repeat';
      }
    }
    st.backgroundColor = '#0a0908';
    if (!img) return;
    const next = `${img}|${size}|${pos}`;
    if (next === this.bgCss) return;
    this.bgCss = next;
    st.backgroundImage = `url("${img}")`; st.backgroundSize = size; st.backgroundPosition = pos; st.backgroundRepeat = repeat;
  }

  // sprite cut out of its sheet as an object URL (dimmed to 50% on the backdrop colour for the passive tile)
  bgUrl(spr, dim) {
    const key = spr.img.src + (dim ? '#dim' : '');
    this.bgUrls ??= {};
    if (key in this.bgUrls) return this.bgUrls[key];
    this.bgUrls[key] = null;
    const [sx, sy, sw, sh] = spr.c;
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    const x = c.getContext('2d');
    if (dim) { x.fillStyle = '#0a0908'; x.fillRect(0, 0, sw, sh); x.globalAlpha = 0.5; }
    x.drawImage(spr.img, sx, sy, sw, sh, 0, 0, sw, sh);
    c.toBlob((b) => { if (b) { this.bgUrls[key] = URL.createObjectURL(b); this.onNeedsDraw(); } });
    return null;
  }

  // --- Minimap -----------------------------------------------------------
  drawMinimap(canvas, view) {
    const ctx = canvas.getContext('2d');
    const dpr = this.dpr;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return; // hidden (other tab): nothing to draw, and a 0-size cache can't be drawn
    if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const b = this.tree.bounds;
    const k = Math.min(W / (b.x1 - b.x0), H / (b.y1 - b.y0)) * 0.92;
    const ox = W / 2 - ((b.x0 + b.x1) / 2) * k, oy = H / 2 - ((b.y0 + b.y1) / 2) * k;
    this.mini = { k, ox, oy };
    ctx.clearRect(0, 0, W, H);
    // the ~3400 dots only change with the allocation or search, not with the camera: cache them
    const key = [W, H, dpr, view.classIndex, view.ascId, [...view.alloc].join(), [...view.matches].join()].join('|');
    if (this.miniKey !== key) {
      this.miniKey = key;
      const c = this.miniDots ??= document.createElement('canvas');
      c.width = canvas.width; c.height = canvas.height;
      const dc = c.getContext('2d');
      dc.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const n of this.tree.nodes.values()) {
        if (!this.visible(n, view) || n.type === 'mastery') continue;
        const alloc = this.isAlloc(n, view);
        dc.fillStyle = alloc ? '#e7c47a' : view.matches.has(n.id) ? '#8fd4ff' : 'rgba(200,185,150,0.22)';
        const r = alloc || view.matches.has(n.id) ? 1.4 : 0.7;
        dc.fillRect(n.x * k + ox - r, n.y * k + oy - r, r * 2, r * 2);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.miniDots, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [x0, y0] = this.toWorld(0, 0), [x1, y1] = this.toWorld(this.w, this.h);
    ctx.strokeStyle = 'rgba(255,236,190,0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 * k + ox, y0 * k + oy, (x1 - x0) * k, (y1 - y0) * k);
  }

  miniToWorld(mx, my) {
    const { k, ox, oy } = this.mini;
    return [(mx - ox) / k, (my - oy) / k];
  }
}
