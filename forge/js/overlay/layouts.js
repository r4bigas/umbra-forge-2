// Area layouts over the game (overlay.html#layouts, Alt+L), ported from Guia do Exilado 0.8.0 (MIT:
// renderer/src/web/leveling/zone-layouts*.component). The main window (gde/campaign.js) sends the current area from
// Client.txt; the player clicks the drawing that matches the minimap, level by level. Nothing is read from the screen.
// The choice is kept per map (area + seed) in gde.zoneLayouts.v1, shared with the Campanha tab.
import { gi } from '../gde/icons.js';
import * as Z from '../gde/zone-layouts-core.js';
import { gameName, getLang } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STORE_KEY = 'gde.zoneLayouts.v1';
const MAX_PICKS = 300;

let indexP = null;
export const layoutIndex = () => (indexP ??= fetch('../assets/gde/zone-layouts.json').then((r) => r.json()).catch(() => ({ areas: {} })));

function readPicks() {
  try { const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); return raw.picks && typeof raw.picks === 'object' ? raw.picks : {}; } catch { return {}; }
}
export function savePath(key, path) {
  const picks = { ...readPicks() };
  delete picks[key];
  if (path.length) picks[key] = path;
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ picks: Z.trimOldest(picks, MAX_PICKS) })); } catch { /* storage full: the choice holds until reload */ }
}

/** Tiles HTML for an area (also used by the Campanha tab). `big`: larger drawings. */
export function layoutsHTML(index, areaId, seed, t, big) {
  if (!index) return `<p class="zl-msg">…</p>`;
  if (!areaId) return `<p class="zl-msg">${t('zl.noArea')}</p>`;
  const key = Z.pickKey(areaId, seed);
  const lang = getLang() === 'en' ? 'en' : 'pt';
  const v = Z.tilesOf(index, areaId, readPicks()[key] ?? [], lang, (en) => gameName(en));
  if (!v) return `<p class="zl-msg">${t('zl.none')}</p>`;
  const single = v.tiles.filter((x) => !x.legend).length <= 1;
  const cols = big ? '' : `style="grid-template-columns:repeat(${Math.min(3, Math.max(1, v.tiles.length))}, auto)"`;
  const lbl = (l) => `<span class="zl-lbl t-${l.tone}${l.centred ? ' c' : ''}" style="left:${l.left}%;top:${l.top}%;font-size:${l.size}cqw">${l.parts.map((p) => `<span class="${p.hl ? 't-' + l.hl : ''}">${esc(p.text)}</span>`).join('')}</span>`;
  const cap = (x) => (x.legend ? t('zl.legend') : x.generic ? t('zl.generic') : t('zl.option', { n: x.n }));
  return `${v.tiles.some((x) => x.clickable) ? `<p class="zl-hint">${t('zl.pick')}</p>` : ''}
    <div class="zl-tiles${single ? ' single' : ''}${big ? ' big' : ''}" ${cols}>${v.tiles.map((x) => `<figure class="zl-tile">
      <button type="button" class="zl-draw${x.clickable ? '' : ' static'}" ${x.clickable ? `data-zl-pick="${esc(x.id)}"` : ''} data-zl-key="${esc(key)}" data-zl-area="${esc(v.area)}" aria-label="${esc(cap(x))}">
        <span class="zl-img"><img src="../assets/gde/${esc(x.src)}" alt="" draggable="false"></span>${x.labels.map(lbl).join('')}</button>
      <figcaption>${esc(cap(x))}</figcaption></figure>`).join('')}</div>
    ${v.path.length ? `<button type="button" class="zl-back" data-zl-back="${esc(key)}" data-zl-area="${esc(v.area)}">${gi('chevronLeft', 14)} ${t('zl.back')}</button>` : ''}`;
}

/** Click on a tile or "Voltar": updates the saved path. Returns true when it handled the click. */
export async function layoutsClick(e) {
  const pick = e.target.closest('[data-zl-pick]');
  const back = e.target.closest('[data-zl-back]');
  if (!pick && !back) return false;
  const el = pick || back;
  const key = pick ? pick.dataset.zlKey : back.dataset.zlBack;
  const index = await layoutIndex();
  const lay = index.areas?.[el.dataset.zlArea];
  if (!lay) return true;
  const path = Z.validPath(lay.variants, readPicks()[key] ?? []);
  savePath(key, pick ? [...path, pick.dataset.zlPick] : path.slice(0, -1));
  return true;
}

export function mount(root, { t, send }) {
  let cur = { areaId: '', seed: '' };
  let index = null;
  const draw = () => {
    root.innerHTML = cur.show === false ? '' : `<div class="ov-card zl-card" data-hit>
      <div class="ow-head" data-drag title="${esc(t('widget.drag'))}">${gi('map', 16, 1.8)}<span>${t('zl.title')}${cur.name ? ` · ${esc(cur.name)}` : ''}</span>
        <button type="button" class="ow-ic" data-act="close" title="${esc(t('zl.close'))}" aria-label="${esc(t('zl.close'))}">×</button></div>
      ${layoutsHTML(index, cur.areaId, cur.seed, t, false)}</div>`;
  };
  layoutIndex().then((j) => { index = j; draw(); });
  root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-act="close"]')) return send({ type: 'close' });
    if (await layoutsClick(e)) draw();
  });
  // the Campanha tab may change the pick of the same map
  window.addEventListener('storage', (e) => { if (e.key === STORE_KEY) draw(); });
  draw();
  return { update(p) { if (p && typeof p === 'object') { cur = { areaId: p.areaId || '', seed: p.seed || '', name: p.name || '' }; draw(); } } };
}
