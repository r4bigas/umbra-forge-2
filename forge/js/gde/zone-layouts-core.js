// Area layouts (Alt+L and Campanha): the drawings of the current campaign area, picked level by level to match the
// minimap. Ported from Guia do Exilado 0.8.0 (MIT: renderer/src/web/leveling/zone-layouts.ts); the drawings
// (assets/gde/layouts, index assets/gde/zone-layouts.json) are GdE's, drawn from the Exile-UI layouts (MIT).
// Pure, no DOM, so selfcheck can run it. Nothing is read from the screen.

// Box in the 600 px drawing; {..} = highlighted part; [[Name]] = official game name.
const SIZE = 600;
/** Average glyph width in em of the bold label font (to fit a longer translation). */
const GLYPH_EM = 0.56;
const LEGEND_COLUMN = [115, 140];

/** The log's odd ids ("c_g2_9_2_") lose the prefix and the last "_". */
export function normalizeAreaId(id) {
  return String(id || '').trim().toLowerCase().replace(/^c_/, '').replace(/_+$/, '');
}

// Numbers first (1, 2, 10), then letters (x = other layouts, y = generic).
const compareVariants = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const depthOf = (id) => (id ? id.split('_').length : 0);

/** '' = first level ('1', '2', 'x'); '1' → '1_1', '1_2'... */
export function childrenOf(variants, parent) {
  const depth = depthOf(parent);
  return variants.filter((v) => v.split('_').length === depth + 1 && (parent === '' || v.startsWith(parent + '_'))).sort(compareVariants);
}

/** Legend drawings are "x" parts only: they explain a whole level. */
export const isLegend = (id) => !!id && id.split('_').every((p) => p === 'x');
const legendAt = (variants, depth) => variants.find((v) => isLegend(v) && depthOf(v) === depth) ?? null;

/** What to show under `node`; when the choice has nothing under it: the choice itself plus its own level's legend. */
export function viewOf(variants, node) {
  const options = childrenOf(variants, node).filter((v) => !isLegend(v));
  const onlyFinal = options.length === 1 && childrenOf(variants, options[0]).every(isLegend);
  if (onlyFinal) return { options, legend: legendAt(variants, depthOf(options[0])), leaf: true };
  if (options.length || !node) return { options, legend: legendAt(variants, depthOf(node) + 1), leaf: false };
  return { options: [node], legend: legendAt(variants, depthOf(node)), leaf: true };
}

export function variantNumber(id) {
  const parts = id.split('_');
  return parts[parts.length - 1];
}

/** The saved path, kept only while each step still exists (the drawings may change in an update). */
export function validPath(variants, path) {
  const out = [];
  let parent = '';
  for (const step of path ?? []) {
    if (!childrenOf(variants, parent).includes(step)) break;
    out.push(step);
    parent = step;
  }
  return out;
}

/** Same area with the same seed is the same map. */
export const pickKey = (areaId, seed) => `${normalizeAreaId(areaId)}|${seed || ''}`;

/** Insertion order is the age. */
export function trimOldest(map, max) {
  const keys = Object.keys(map);
  if (keys.length <= max) return map;
  return Object.fromEntries(keys.slice(keys.length - max).map((k) => [k, map[k]]));
}

export function splitHighlight(text) {
  const parts = [];
  const re = /\{(.+?)\}/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), hl: false });
    parts.push({ text: m[1], hl: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hl: false });
  return parts;
}

/** Label position in % of the tile and font size in cqw; a longer translation shrinks to fit. */
export function labelView(label, lang, gameName = (en) => en) {
  const raw = lang === 'pt' ? label.pt : label.en;
  const text = String(raw ?? '').replace(/\[\[(.+?)\]\]/g, (_m, name) => gameName(name));
  const [x0, y0, x1, y1] = label.box;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const legendColumn = x0 >= LEGEND_COLUMN[0] && x0 <= LEGEND_COLUMN[1];
  const centred = label.align ? label.align === 'center' : !legendColumn && Math.abs(cx - SIZE / 2) < 40;
  const room = centred ? 2 * Math.min(cx, SIZE - cx) - 16 : SIZE - 8 - x0;
  const len = Math.max(1, text.replace(/[{}]/g, '').length);
  const size = Math.min(h * 0.95, room / (GLYPH_EM * len));
  return {
    left: ((centred ? cx : x0) / SIZE) * 100,
    top: ((y0 + y1) / 2 / SIZE) * 100,
    size: (size / SIZE) * 100,
    centred,
    tone: label.tone || 'white',
    hl: label.hl || 'cyan',
    parts: splitHighlight(text),
  };
}

/** Tiles of the current step: the options (clickable unless final) and the level's legend. */
export function tilesOf(index, areaId, path, lang, gameName) {
  const area = normalizeAreaId(areaId);
  const lay = index?.areas?.[area];
  if (!lay) return null;
  const p = validPath(lay.variants, path);
  const view = viewOf(lay.variants, p[p.length - 1] ?? '');
  const tile = (id, legend) => ({
    id, legend, src: `layouts/${area}/${id}.svg`, n: variantNumber(id), generic: variantNumber(id) === 'y',
    clickable: !legend && !view.leaf, labels: (lay.labels?.[id] ?? []).map((l) => labelView(l, lang, gameName)),
  });
  const tiles = view.options.map((id) => tile(id, false));
  if (view.legend) tiles.push(tile(view.legend, true));
  return { area, path: p, tiles, leaf: view.leaf };
}
