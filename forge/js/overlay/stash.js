// Stash prices over the game (overlay.html#stash, held F7), ported from Guia do Exilado 0.8.0 (MIT:
// renderer/src/web/stash-prices/stash-overlay.component). The app (native/stash.rs) sizes this window to the game
// window's inside area and sends its size; the tags sit at the bottom right of each stash box of the chosen tab, with
// poe.ninja prices of the tab's categories (5-minute cache). Nothing is read from the screen. Only the tab strip takes
// the mouse; a click on one of the game's sub-tab buttons passes through and the strip follows it.
// ?demo=1 in the address (browser): made-up prices on a 1920x1080 frame, with the slot outlines.
import * as S from '../gde/stash-core.js';
import * as E from '../gde/econ-core.js';
import { getJson } from '../gde/economy.js';
import { load, save } from '../gde/store.js';
import { getLang } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DEMO = /[?&]demo=1/.test(location.search);
const DEMO_RATES = { exalted: 400, chaos: 30 };
const demoPrice = (id) => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Math.round(Math.pow((h % 1000) / 1000, 4) * 3000) / 1000 + 0.001;
};

let dataP = null;
export const stashData = () => (dataP ??= fetch('../assets/gde/stash-tabs.json').then((r) => r.json()).then((j) => (j?.tabs ? j : null)).catch(() => null));
export const stashCfg = () => S.cleanCfg(load('stash.v1', {}));
export const setStashCfg = (patch) => save('stash.v1', { ...stashCfg(), ...patch });
export const tabLabel = (id) => { const k = S.TAB_KIND[id]; return k ? E.kindLabel(k[0]) + k[1] : id; };

export function mount(root, { t }) {
  document.body.classList.add('stash-mode');
  let data = null;
  let frame = DEMO ? { w: 1920, h: 1080 } : null;
  let status = 'idle'; // loading | ready | offline
  let prices = new Map();
  let rates = {};
  let token = 0;
  let pricedTab = '';

  const tab = () => S.validTab(data, stashCfg().tab);
  const placed = () => {
    const def = data?.tabs[tab()];
    if (!def || !frame) return null;
    const c = stashCfg();
    return S.layoutTab(def, frame.h, { inFolder: !!c.folders[tab()], offsetX: c.offsetX, offsetY: c.offsetY });
  };

  async function loadPrices() {
    const id = tab();
    const types = data?.tabs[id]?.types ?? [];
    const my = ++token;
    pricedTab = id;
    if (DEMO) {
      prices = new Map(Object.values(data.tabs).flatMap((x) => x.slots).map((s) => [s.ninjaId, demoPrice(s.ninjaId)]));
      rates = DEMO_RATES;
      status = 'ready';
      return paint();
    }
    if (!types.length) { status = 'offline'; return paint(); }
    // prices already shown stay while the new ones arrive
    if (!prices.size) { status = 'loading'; paint(); }
    try {
      const st = await getJson(E.leaguesUrl());
      const { league } = E.pickLeague(st.economyLeagues, load('econ.league', ''));
      const all = await Promise.allSettled(types.map(async (k) => E.parseOverview(k, await getJson(E.overviewUrl(league, k)))));
      if (my !== token) return;
      const ok = all.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      const map = S.priceMap(ok.map((r) => r.rows));
      if (!map.size) { status = 'offline'; return paint(); }
      prices = map;
      rates = ok.find((r) => Object.keys(r.rates).length)?.rates ?? {};
      status = 'ready';
    } catch {
      if (my === token) status = 'offline';
    }
    paint();
  }

  function paint() {
    if (!frame || !data) { root.innerHTML = ''; return; }
    const k = DEMO ? 1 : 1 / (window.devicePixelRatio || 1);
    const p = placed();
    const c = stashCfg();
    const core = load('price.cfg', {}).coreCurrency === 'chaos' ? 'chaos' : 'exalted';
    const loc = getLang() === 'en' ? 'en-US' : 'pt-BR';
    let tags = '';
    let shown = [];
    if (p && status === 'ready') {
      shown = p.slots.filter((s) => S.passesMin(prices.get(s.ninjaId) ?? 0, rates, core, c.min));
      const best = S.bestIds(shown.map((s) => ({ id: s.ninjaId, div: prices.get(s.ninjaId) ?? 0 })));
      tags = shown.map((s) => {
        const x = S.formatPrice(prices.get(s.ninjaId) ?? 0, rates, core, loc);
        // anchored at the box's bottom right: a longer price grows to the left
        return `<div class="sp-tag${best.has(s.ninjaId) ? ' best' : ''}" style="left:${(s.x + s.size) * k}px;top:${(s.y + s.size) * k}px;min-width:${s.size * k}px;--cell:${s.size * k}px">${esc(x.n)}<span class="u">${x.unit}</span></div>`;
      }).join('');
    }
    const outlines = DEMO && p ? p.slots.map((s) => `<div class="sp-outline" style="left:${s.x * k}px;top:${s.y * k}px;width:${s.size * k}px;height:${s.size * k}px"></div>`).join('') : '';
    const msg = status === 'loading' ? t('stashov.loading') : status === 'offline' ? t('stashov.offline')
      : status === 'ready' && p && !shown.length ? t('stashov.empty') : '';
    const cur = tab();
    root.innerHTML = `<div class="sp${DEMO ? ' demo' : ''}" style="width:${frame.w * k}px;height:${frame.h * k}px">${outlines}${tags}
      <div class="sp-top"><div class="sp-strip" data-hit><span class="lbl">${t('stashov.strip')}</span>${S.tabIds(data).map((id) => `<button type="button" class="sp-tab${id === cur ? ' on' : ''}" data-tab="${esc(id)}">${esc(tabLabel(id))}</button>`).join('')}</div>
      ${msg ? `<p class="sp-msg">${esc(msg)}</p>` : ''}${DEMO ? `<p class="sp-msg muted">${esc(t('stashov.demo'))}</p>` : ''}</div></div>`;
  }

  function pick(id) {
    if (!id || id === tab()) return;
    setStashCfg({ tab: id });
    loadPrices();
  }

  root.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) pick(b.dataset.tab); });
  // a setting changed in the main window (same storage)
  addEventListener('storage', (e) => { if (e.key === 'gde.stash.v1' && frame) { if (tab() !== pricedTab) loadPrices(); else paint(); } });

  stashData().then((d) => { data = d; if (frame) loadPrices(); else paint(); });

  return {
    update(m) {
      if (!m || DEMO) return;
      if (m.type === 'hide') { frame = null; root.innerHTML = ''; return; }
      if (!(m.w > 0 && m.h > 0)) return;
      const fresh = !frame;
      frame = { w: m.w, h: m.h };
      if (m.type === 'click') {
        // the game's own sub-tab buttons (runes1/runes2/soul cores/idols): the strip follows the game
        const b = S.buttonAt(placed()?.buttons ?? [], m.x, m.y);
        if (b) return pick(b.tab);
        if (!fresh) return;
      }
      // prices come from the 5-minute cache: asking again on every press is cheap
      if (data) loadPrices(); else paint();
    },
  };
}
