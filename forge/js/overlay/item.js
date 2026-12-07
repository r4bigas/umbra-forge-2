// Item popup over the game (overlay.html#item), ported from Guia do Exilado (MIT: item/item-info.component). Shown by
// native/popups.rs when the player copies an item in the game (Ctrl+Alt+C or the omnikey): four buttons (Wiki,
// PoE2DB, modifiers on PoE2DB, Craft of Exile with the item imported) or, for a waystone, the verdict by the
// player's criteria of the Mapas tab (a click on a modifier changes its rating, as in GdE).
import { gi } from '../gde/icons.js';
import { parseItem, modifiersPage } from '../gde/item-parser.js';
import { toEnglishAsync } from '../gde/client-lang.js';
import * as M from '../gde/map-core.js';
import { load, save } from '../gde/store.js';
import { emotionStack, normalizeStock } from '../gde/anoints-core.js';
import { gameName, term } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const wiki = (page) => 'https://www.poe2wiki.net/index.php?search=' + encodeURIComponent(page);
const db = (page) => 'https://poe2db.tw/us/' + encodeURIComponent(page.replace(/ /g, '_'));

function mapInfo() {
  const def = M.DEFAULT_MAPINFO(), saved = load('mapinfo', {});
  for (const [k, v] of Object.entries(saved)) if (typeof v === typeof def[k] && (v === null) === (def[k] === null)) def[k] = v;
  return def;
}

export function mount(root, { t, native }) {
  let raw = '';
  let defs = null;
  let expanded = false;
  fetch('../assets/gde/map-mods.json').then((r) => r.json()).then((j) => { defs = M.defsFrom(j); M.useDefs(defs); if (raw) draw(); }).catch(() => { defs = []; });

  function tilesHTML(it) {
    const main = it.rarity === 'Unique' || !it.base ? it.name : it.base;
    const page = modifiersPage(it);
    const tile = (id, icon, label, on) => `<button type="button" class="it-tile" data-tile="${id}" ${on ? '' : 'disabled'}>${gi(icon, 34, 1.6)}<span>${esc(label)}</span></button>`;
    return `<div class="ov-card it-card" data-hit><div class="it-name">${esc(gameName(it.name))}${it.base && it.base !== it.name ? `<small>${esc(gameName(it.base, 'bases'))}</small>` : ''}</div>
      <nav class="it-tiles">${tile('wiki', 'book', t('item.tile.wiki'), !!main)}${tile('db', 'database', 'PoE2DB', !!main)}${tile('mods', 'scroll', t('item.tile.mods'), !!page)}${tile('craft', 'hammer', 'Craft of Exile', true)}</nav></div>`;
  }

  function verdictHTML(item) {
    const mi = mapInfo();
    const mp = M.mapInfoOf(mi, defs, item);
    const v = M.verdictOf(mp, mi.hideNeutral);
    const kind = v.kind;
    const status = t('map.st.' + kind + 't');
    const badge = kind === 'good' ? gi('check', 22, 2) : kind === 'high' ? gi('skull', 22, 1.7) : '⚠';
    const mm = (m, stars) => `<button type="button" class="it-mm rank-${m.rank}" data-cycle="${esc(m.id)}" title="${esc(t('map.clickHint'))}"><span class="mdot"></span><span class="lbl">${stars ? `<span class="stars">${'★'.repeat(Math.min(3, m.interest || 0))}</span> ` : ''}${esc(m.label)}</span>${m.value ? `<span class="val">${esc(m.value)}</span>` : ''}</button>`;
    const more = v.rest.length || mp.unknown.length || v.wanted.length;
    return `<div class="ov-card it-card verdict st-${kind}" data-hit>
      <span class="it-badge">${badge} ${esc(status)}</span>
      <div class="it-line"><b>${esc(gameName('Waystone', 'items'))}${mp.tier ? ` Tier ${mp.tier}` : ''}</b>${mp.corrupted ? `<span class="bad">${esc(term('corrupted'))}</span>` : ''}</div>
      ${v.stats.length ? `<div class="it-stats">${v.stats.map((x) => `<div class="${x.ok === false ? 'low' : ''}"><b>${esc(x.value)}</b><span>${esc(x.label)}</span></div>`).join('')}</div>` : ''}
      ${v.key.length || v.farmHits ? `<div class="it-vlines">
        ${kind === 'low' ? `<div class="bad">${gi('skull', 20, 1.6)} ${esc(t('map.st.low', { n: v.key.length }))}</div>`
          : kind === 'high' ? `<div class="bad">${gi('skull', 20, 1.6)} ${esc(t('map.st.high', { n: v.key.length }))}</div><div class="it-names">${esc(v.key.map((m) => m.label).join(' • '))}</div>`
          : v.key.map((m) => `<div class="bad">${gi('skull', 20, 1.6)} ${esc(m.label)}${m.value ? ` <span class="val">${esc(m.value)}</span>` : ''}</div>`).join('')}
        ${v.farmHits ? `<div class="star">★ ${esc(t('map.st.farm', { n: v.farmHits }))}</div>` : ''}</div>` : ''}
      ${more ? `<button type="button" class="it-more" data-more>${esc(t(expanded ? 'map.hideAll' : 'map.showAll'))} ⌄</button>` : ''}
      ${expanded ? `<div class="it-mods">${v.key.map((m) => mm(m)).join('')}${v.wanted.map((m) => mm(m, true)).join('')}${v.rest.map((m) => mm(m)).join('')}${mp.unknown.map((u) => `<div class="it-mm unknown">${esc(u)}</div>`).join('')}<p class="hint">${esc(t('map.clickHint'))}</p></div>` : ''}
    </div>`;
  }

  function draw() {
    const it = parseItem(raw);
    if (!it) { root.innerHTML = ''; return; }
    const way = defs && M.isMap(it) ? M.parseItemText(raw, defs) : null;
    root.innerHTML = way ? verdictHTML(way) : tilesHTML(it);
  }

  root.addEventListener('click', (e) => {
    const tile = e.target.closest('[data-tile]');
    if (tile) {
      const it = parseItem(raw);
      const main = it.rarity === 'Unique' || !it.base ? it.name : it.base;
      const id = tile.dataset.tile;
      if (id === 'craft') native.call('open_craft', { text: raw }).catch(() => {});
      else native.call('open_url', { url: id === 'wiki' ? wiki(main) : id === 'db' ? db(main) : db(modifiersPage(it)) + '#ModifiersCalc' }).catch(() => {});
      native.call('item_hide').catch(() => {});
      return;
    }
    if (e.target.closest('[data-more]')) { expanded = !expanded; return draw(); }
    const c = e.target.closest('[data-cycle]');
    if (c) {
      // GdE MapInfoService.cycleRank, saved where the Mapas tab reads it (it listens for the change)
      const mi = mapInfo();
      const id = c.dataset.cycle;
      save('mapinfo', { ...mi, ranks: { ...mi.ranks, [id]: (M.rankOf(mi, id) + 1) % M.RANK_COUNT } });
      draw();
    }
  });
  let seq = 0;
  return {
    async update(p) {
      if (p?.type !== 'show') return;
      // a Portuguese client's item is read (and sent to Craft of Exile) in English (GdE 0.6.6 item-lang)
      const my = ++seq;
      raw = p.text; expanded = false; draw();
      const r = await toEnglishAsync(p.text, native);
      if (my === seq && r.pt) { raw = r.text; draw(); }
      // an emotion stack under the omnikey sets that emotion's count in Ferramentas → Unções (GdE 0.8.0 takeEmotionStack)
      const st = my === seq && emotionStack(raw);
      if (st) { const a = load('anoints.v1', {}); save('anoints.v1', { ...a, stock: { ...normalizeStock(a.stock), [st.emotion]: st.count } }); }
    },
  };
}
