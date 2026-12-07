// Stash prices (F7) without DOM, ported from Guia do Exilado 0.8.0 (MIT: renderer/src/web/stash-prices/stash-layout.ts),
// which ports Exile-UI's stash-ninja tables (MIT). Slots are in a 1440p reference scaled by the game window's inside
// height (rounding down); a slot with no x/y continues the row; a tab in a stash folder sits 47 reference px lower.
// Nothing is read from the screen: positions come only from assets/gde/stash-tabs.json and the game window's size.
// Tested by tools/gde_stash_check.mjs.

const REF = 1440;
const FOLDER = 47;
/** Fine adjustment limit in game pixels (Settings); more than a few means the wrong tab or resolution. */
export const OFFSET_MAX = 40;
export const MIN_MAX = 100000;

// AHK `h // n`
const boxSize = (h, tab) => Math.floor(h / tab.box);
// AHK `Round(h * a / b)`
const gapSize = (h, tab) => Math.round((h * tab.gap[0]) / tab.gap[1]);
// the ratio is formatted to 10 decimals before multiplying, matching the reference rounding
const scaleX = (x, h) => Math.floor(Number((x / REF).toFixed(10)) * h);
// the caller already added the folder offset
const scaleY = (y, h) => Math.floor((y / REF) * h);

function step(def, prev, h, advance, folder) {
  return { x: def.x ? scaleX(def.x, h) : prev.x + advance, y: def.y ? scaleY(def.y + folder, h) : prev.y };
}

/**
 * Slots and sub-tab buttons of one tab in physical pixels from the game window's inside top left corner.
 * When the same name shows up twice, the last one wins. opts: { inFolder, offsetX, offsetY } (physical px).
 */
export function layoutTab(tab, clientH, opts = {}) {
  const h = Math.max(1, Math.round(clientH));
  const box = boxSize(h, tab);
  const gap = gapSize(h, tab);
  const folder = opts.inFolder ? FOLDER : 0;
  const ox = Math.round(opts.offsetX ?? 0);
  const oy = Math.round(opts.offsetY ?? 0);
  const buttonSize = Math.round(h / 20);
  // buttons and items are walked in one list: the cursor is shared
  let cur = { x: 0, y: 0 };
  const buttons = [];
  for (const b of tab.buttons ?? []) {
    cur = step(b, cur, h, box + gap, folder);
    buttons.push({ tab: b.tab, x: cur.x + ox, y: cur.y + oy, size: buttonSize });
  }
  const byName = new Map();
  for (const s of tab.slots ?? []) {
    cur = step(s, cur, h, box + gap, folder);
    byName.delete(s.name);
    byName.set(s.name, { name: s.name, ninjaId: s.ninjaId, x: cur.x + ox, y: cur.y + oy, size: box });
  }
  return { slots: [...byName.values()], buttons };
}

const inCore = (div, rates, core) => {
  const per = rates?.[core];
  return per && Number.isFinite(per) ? div * per : null;
};
// same rule as the price check: Divine from 0.8 up, the core currency below
const DIVINE_FROM = 0.8;
const SMALL_PRICE = 0.01;
// whole from 100, one decimal from 10, two below
const roundPrice = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100);

/** Tag text: { n, unit: 'div' | 'ex' | 'c' }. core: 'exalted' | 'chaos'. */
export function formatPrice(div, rates, core, loc) {
  const c = inCore(div, rates, core);
  const useDiv = div >= DIVINE_FROM || c === null;
  const v = useDiv ? div : c;
  // large numbers short (the tag is one stash box wide); tiny prices use significant digits so they never read "0"
  const n = v >= 10000 ? `${roundPrice(v / 1000).toLocaleString(loc)}k`
    : v > 0 && v < SMALL_PRICE ? v.toLocaleString(loc, { maximumSignificantDigits: 2 })
      : roundPrice(v).toLocaleString(loc);
  return { n, unit: useDiv ? 'div' : core === 'chaos' ? 'c' : 'ex' };
}

/** Worth at least `min` (in the core currency); no known rate compares in Divine. */
export function passesMin(div, rates, core, min) {
  if (!(min > 0)) return div > 0;
  return (inCore(div, rates, core) ?? div) >= min;
}

/** The `count` most valuable ids; ties keep the stash order. */
export function bestIds(values, count = 3) {
  return new Set(values.map((v, i) => ({ ...v, i })).filter((v) => v.div > 0)
    .sort((a, b) => b.div - a.div || a.i - b.i).slice(0, count).map((v) => v.id));
}

export const tabIds = (data) => (data?.tabs ? Object.keys(data.tabs) : []);

/** A saved tab that no longer exists (patch) falls back to the first one. */
export function validTab(data, tab) {
  const ids = tabIds(data);
  return ids.includes(tab) ? tab : (ids[0] ?? '');
}

/** Settings with safe values (gde.stash.v1): { enabled, tab, folders: {tab: bool}, min, offsetX, offsetY }. */
export function cleanCfg(c) {
  const n = (v, lo, hi) => { const x = Number(String(v ?? 0).replace(',', '.')); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : 0; };
  const folders = {};
  for (const [k, v] of Object.entries(c?.folders && typeof c.folders === 'object' ? c.folders : {})) if (v === true) folders[k] = true;
  return {
    enabled: c?.enabled !== false, tab: typeof c?.tab === 'string' ? c.tab : '', folders, min: n(c?.min, 0, MIN_MAX),
    offsetX: Math.round(n(c?.offsetX, -OFFSET_MAX, OFFSET_MAX)), offsetY: Math.round(n(c?.offsetY, -OFFSET_MAX, OFFSET_MAX)),
  };
}

/** The sub-tab button under a click (x, y in physical px from the game window's corner), or null. */
export function buttonAt(buttons, x, y) {
  return buttons.find((b) => x >= b.x && x <= b.x + b.size && y >= b.y && y <= b.y + b.size) ?? null;
}

/** poe.ninja rows (parseOverview) of the tab's categories -> Map ninjaId -> Divine; the first category wins a tie. */
export function priceMap(rowLists) {
  const map = new Map();
  for (const rows of rowLists) for (const r of rows || []) if (!map.has(r.id) && r.div > 0) map.set(r.id, r.div);
  return map;
}

/** poe.ninja category and name suffix of each tab, for its label (kindLabel(kind) + suffix). */
export const TAB_KIND = {
  currency1: ['Currency', ''], fragments: ['Fragments', ''], essences: ['Essences', ''], runes1: ['Runes', ' 1'], runes2: ['Runes', ' 2'],
  soulcores: ['SoulCores', ''], idols: ['Idols', ''], delirium: ['Delirium', ''], ritual: ['Ritual', ''], breach: ['Breach', ''],
  expedition: ['Expedition', ''], abyss: ['Abyss', ''],
};
