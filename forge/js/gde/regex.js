// Regex tab, ported from Guia do Exilado (src/app/pages/regex, MIT): builds vendor/stash searches and only copies them
// to the clipboard; the player pastes in the game (Ctrl+F, Ctrl+V). Nothing is sent to the game.
// Three views: Criar (builder in 3 columns), Biblioteca (ready-made searches + details, Personalizar) and Meus RegEx
// (saved searches; favourites form the quick-access order that the in-game F6 menu will use in phase 2).
// Dropped from GdE: the F6 quick menu and its Ajustes tab (needs the overlay and global hotkeys), the game-language
// switch (game names stay English) and the gem-list tab GdE no longer shows.
import { SEARCH_LIMIT, VENDOR_CLASSES, VENDOR_GROUPS, buildVendorRegex } from './vendor-regex.js';
import { REGEX_LIBRARY } from './regex-library.js';
import { load, save } from './store.js';
import { gi } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => crypto.randomUUID();

/** GdE ConfigService SEED_STRINGS: added once, on first use. */
const SEED_STRINGS = [
  { id: 'seed-ms', name: 'Botas com velocidade de movimento', category: 'Vendedor', variants: ['"movement speed"'] },
  { id: 'seed-res', name: 'Resistências elementais', category: 'Vendedor', variants: ['"to (fire|cold|lightning) res"', '"all elemental res"'] },
  { id: 'seed-life', name: 'Vida máxima', category: 'Vendedor', variants: ['"to maximum life"'] },
  { id: 'seed-lvl', name: '+ nível de gemas', category: 'Vendedor', variants: ['"level of all"'] },
];

const GROUP_ICON = { armour: 'shirt', offhand: 'shield', weapon1h: 'sword', weapon2h: 'swords', jewellery: 'gem' };
const MOVE_OPTIONS = [0, 10, 15, 20, 25, 30];
const PROPS = ['rarity', 'defence', 'props'];
const MOD_ORDER = ['damage', 'defmods', 'res', 'speed', 'skills', 'attr', 'other', 'rarity', 'defence', 'props'];
const LIB_SECTIONS = [['favs', 'Favoritos'], ['all', 'Todos'], ['essentials', 'Essenciais'], ['class', 'Armas']];

// Module state survives tab switches (renderRegex runs on every visit).
const S = {
  tab: 'vendor',
  classes: new Set(), options: new Set(), modMode: 'any', moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0,
  saveName: '', done: '', modQuery: '',
  libFilter: '', libSection: null, libSel: null,
  savedFilter: '', catFilter: '', filtersOpen: false, importing: null, editing: null, editVariants: '',
  savedOpen: new Set(), dragId: null,
};
let root = null;
let ctx = null;

// ---------------------------------------------------------------- saved searches (localStorage gde.regex.saved)
let savedList = null;
function getSaved() {
  if (savedList) return savedList;
  const raw = load('regex.saved', []);
  savedList = Array.isArray(raw) ? raw.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && Array.isArray(s.variants)) : [];
  if (!load('regex.seeded', false)) {
    savedList = [...SEED_STRINGS.map((s) => ({ ...s })), ...savedList];
    save('regex.saved', savedList);
    save('regex.seeded', true);
  }
  return savedList;
}
function setSaved(list) {
  savedList = list;
  if (!save('regex.saved', list)) ctx?.toast('Não foi possível salvar (armazenamento do navegador indisponível).', false, true);
  paint();
}
const isQuick = (s) => s.fav && s.variants.length;

// ---------------------------------------------------------------- builder (Criar)
const result = () => buildVendorRegex(S);
const isOn = (g, id) => S.options.has(g + ':' + id);
const toggle = (set, key) => (set.has(key) ? set.delete(key) : set.add(key));
const num = (v, max = 99) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

function selectedIn(kind, g) {
  return g.options.filter((o) => (kind === 'c' ? S.classes.has(o.id) : isOn(g.id, o.id))).length;
}
const allOn = (kind, g) => g.options.length > 0 && selectedIn(kind, g) === g.options.length;
function toggleAll(kind, g) {
  const on = !allOn(kind, g);
  for (const o of g.options) {
    const set = kind === 'c' ? S.classes : S.options;
    const k = kind === 'c' ? o.id : g.id + ':' + o.id;
    on ? set.add(k) : set.delete(k);
  }
}

/** With some gear picked, the most useful modifiers are highlighted. Nothing is hidden or reordered. */
function hotSet() {
  const cls = S.classes;
  const spell = ['wands', 'sceptres', 'staves', 'foci'].some((c) => cls.has(c));
  const attack = ['bows', 'crossbows', 'spears', 'claws', 'daggers', 'flails', 'maces1', 'maces2', 'qstaves', 'talismans', 'swords1', 'swords2', 'axes1', 'axes2'].some((c) => cls.has(c));
  const armour = ['helmets', 'body', 'gloves', 'boots', 'shields', 'bucklers'].some((c) => cls.has(c));
  const jewel = ['amulets', 'rings', 'belts'].some((c) => cls.has(c));
  const hot = new Set();
  if (spell) ['damage:spelldmg', 'speed:cspd', 'skills:spell', 'skills:anyskill', 'defmods:mana', 'defmods:spirit'].forEach((k) => hot.add(k));
  if (attack) ['damage:flatphys', 'damage:flatele', 'damage:incphys', 'speed:aspd', 'speed:crit', 'skills:anyskill'].forEach((k) => hot.add(k));
  if (armour) ['defence:ar', 'defence:ev', 'defence:es', 'defmods:life', 'defmods:esmod'].forEach((k) => hot.add(k));
  if (jewel) ['defmods:life', 'defmods:spirit', 'attr:str', 'attr:dex', 'attr:int'].forEach((k) => hot.add(k));
  if (armour || jewel) ['res:fire', 'res:cold', 'res:light', 'res:chaos', 'res:allres'].forEach((k) => hot.add(k));
  if (cls.has('boots')) hot.add('move');
  return hot;
}

function modsFiltered() {
  const q = S.modQuery.trim().toLowerCase();
  const groups = MOD_ORDER.map((id) => VENDOR_GROUPS.find((g) => g.id === id)).filter(Boolean);
  if (!q) return groups;
  return groups
    .map((g) => ({ ...g, options: g.options.filter((o) => o.en.toLowerCase().includes(q) || o.pt.toLowerCase().includes(q)) }))
    .filter((g) => g.options.length);
}

function picked() {
  const pick = (groups, has, kind) => groups.flatMap((g) => g.options.filter((o) => has(g.id, o.id)).map((o) => ({ kind, group: g.id, id: o.id, name: o.en })));
  const all = pick(VENDOR_GROUPS, isOn, 'm');
  return {
    classes: pick(VENDOR_CLASSES, (_g, id) => S.classes.has(id), 'c'),
    mods: all.filter((m) => !PROPS.includes(m.group)),
    props: all.filter((m) => PROPS.includes(m.group)),
  };
}

const moveText = (n) => `Velocidade de movimento ≥ ${n}%`;
/** Suggested name: gear and the first picked modifiers. */
function suggestedName() {
  const pk = picked();
  const eq = pk.classes.map((c) => c.name);
  const mods = [...pk.props, ...pk.mods].map((m) => m.name);
  if (S.moveSpeed) mods.unshift(moveText(S.moveSpeed));
  const head = eq.length > 2 ? `${eq.slice(0, 2).join(', ')} +${eq.length - 2}` : eq.join(', ');
  const tail = mods.length > 2 ? `${mods.slice(0, 2).join(' + ')} +${mods.length - 2}` : mods.join(' + ');
  return [head, tail].filter(Boolean).join(' — ').slice(0, 80);
}

function resetVendor() {
  S.classes = new Set(); S.options = new Set();
  S.moveSpeed = 0; S.minItemLevel = 0; S.maxReqLevel = 0;
}

/** Shows the confirmation on the button for a moment (no dialog). */
function confirmBtn(which) {
  S.done = which;
  setTimeout(() => { if (S.done === which) { S.done = ''; paint(); } }, 1800);
}

async function writeClip(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // clipboard permission denied (some webviews): fall back to the legacy copy command, still inside the click
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.append(t);
    t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* not supported */ }
    t.remove();
    if (!ok) ctx?.toast('Não foi possível copiar para a área de transferência.', false, true);
    return ok;
  }
}

async function copyNow() {
  const { text } = result();
  if (text && (await writeClip(text))) { confirmBtn('copy'); paint(); }
}

/** Saves the current search in Meus RegEx (typed or suggested name). Keeps the selection. */
function saveVendor(fav) {
  const { text } = result();
  const name = (S.saveName.trim() || suggestedName()).trim();
  if (!text || !name) return;
  confirmBtn(fav ? 'star' : 'save');
  setSaved([{ id: uid(), name, category: 'Vendedor', variants: [text], fav }, ...getSaved()]);
}

// ---------------------------------------------------------------- library (Biblioteca)
function libAll() {
  const favs = getSaved().filter(isQuick);
  const order = (text) => favs.findIndex((s) => s.variants.includes(text));
  return REGEX_LIBRARY.map((e) => ({ ...e, fav: order(e.text) >= 0, favOrder: order(e.text) }));
}
function libItems() {
  const q = S.libFilter.trim().toLowerCase();
  const sec = S.libSection;
  let list = libAll().filter((e) => sec === 'all' || (sec === 'favs' ? e.fav : e.section === sec));
  if (sec === 'favs') list = [...list].sort((a, b) => a.favOrder - b.favOrder);
  return list.filter((e) => !q || e.name.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q) || e.text.toLowerCase().includes(q));
}
function libDetail(e) {
  const classes = VENDOR_CLASSES.flatMap((g) => g.options).filter((o) => e.sel.classes?.includes(o.id)).map((o) => o.en);
  const mods = VENDOR_GROUPS.flatMap((g) => g.options.filter((o) => e.sel.mods?.includes(g.id + ':' + o.id)).map((o) => o.en));
  if (e.sel.moveSpeed) mods.unshift('Velocidade de movimento');
  return { classes, mods };
}
/** "Personalizar": opens the builder filled with the search's criteria. */
function customize(e) {
  S.classes = new Set(e.sel.classes ?? []);
  S.options = new Set(e.sel.mods ?? []);
  S.moveSpeed = e.sel.moveSpeed ? 10 : 0;
  S.minItemLevel = 0; S.maxReqLevel = 0; S.saveName = '';
  S.tab = 'vendor';
}
/** Library star: saves as a favourite in Meus RegEx, or removes the favourite. */
function libStar(e) {
  if (!e.fav) {
    setSaved([{ id: uid(), name: e.name, category: 'Biblioteca', variants: [e.text], fav: true }, ...getSaved()]);
    ctx?.toast('Salva em Meus RegEx (favorita).');
    return;
  }
  setSaved(getSaved().map((s) => (s.variants.includes(e.text) ? { ...s, fav: false } : s)));
}

// ---------------------------------------------------------------- Meus RegEx
const categories = () => [...new Set(getSaved().map((s) => s.category.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const matchQ = (s, q) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.variants.some((v) => v.toLowerCase().includes(q));
/** Quick access: favourites in menu order (the first 9 get a number). */
function quickList() {
  const q = S.savedFilter.trim().toLowerCase();
  const all = getSaved().filter(isQuick);
  return all.filter((s) => (!q || s.name.toLowerCase().includes(q)) && (!S.catFilter || s.category === S.catFilter)).map((s) => ({ ...s, no: all.indexOf(s) + 1 }));
}
function otherList() {
  const q = S.savedFilter.trim().toLowerCase();
  return getSaved().filter((s) => !isQuick(s)).filter((s) => !S.catFilter || s.category === S.catFilter).filter((s) => matchQ(s, q));
}
/** Moves a favourite up or down in the quick-menu order. */
function moveFav(id, dir) {
  const list = [...getSaved()];
  const favIdx = list.map((s, i) => (isQuick(s) ? i : -1)).filter((i) => i >= 0);
  const pos = favIdx.findIndex((i) => list[i].id === id);
  const swap = pos + dir;
  if (pos < 0 || swap < 0 || swap >= favIdx.length) return;
  [list[favIdx[pos]], list[favIdx[swap]]] = [list[favIdx[swap]], list[favIdx[pos]]];
  setSaved(list);
}
/** Drops a card before another: the order sets the quick-menu numbers. */
function dropOn(targetId) {
  const from = S.dragId;
  S.dragId = null;
  if (!from || from === targetId) return paint();
  const list = [...getSaved()];
  const i = list.findIndex((s) => s.id === from);
  if (i < 0) return paint();
  const [moved] = list.splice(i, 1);
  const j = list.findIndex((s) => s.id === targetId);
  list.splice(j < 0 ? list.length : j, 0, moved);
  setSaved(list);
}
/** Whole collection as text (to share alongside build guides). Same format as GdE, so collections move between apps. */
async function exportCollection() {
  const items = getSaved().map(({ name, category, variants, fav }) => ({ name, category, variants, fav: !!fav }));
  if (await writeClip(JSON.stringify({ app: 'guia-do-exilado', kind: 'regex-collection', items }))) ctx?.toast('Coleção copiada. Cole onde quiser compartilhar.');
}
function importCollection() {
  try {
    const o = JSON.parse((S.importing ?? '').trim());
    if (o?.kind !== 'regex-collection' || !Array.isArray(o.items)) throw new Error();
    const items = o.items
      .filter((i) => i && typeof i.name === 'string' && Array.isArray(i.variants))
      .slice(0, 300)
      .map((i) => ({
        id: uid(),
        name: String(i.name).slice(0, 80),
        category: String(i.category ?? '').slice(0, 40),
        variants: i.variants.filter((v) => typeof v === 'string').map((v) => v.slice(0, 500)).slice(0, 10),
        fav: !!i.fav,
      }));
    if (!items.length) throw new Error();
    S.importing = null;
    setSaved([...items, ...getSaved()]);
    ctx?.toast(`${items.length} buscas importadas.`);
  } catch {
    ctx?.toast('Texto inválido: cole uma coleção exportada pelo Guia ou pelo Umbra.', false, true);
  }
}
function saveEditing() {
  const e = S.editing;
  if (!e || !e.name.trim()) return;
  const variants = S.editVariants.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
  const item = { ...e, id: e.id || uid(), name: e.name.trim(), category: e.category.trim(), variants };
  const list = getSaved();
  S.editing = null;
  setSaved(list.some((s) => s.id === item.id) ? list.map((s) => (s.id === item.id ? item : s)) : [item, ...list]);
}
/** Icon from the search name (same as GdE's quick menu). */
function iconFor(name) {
  const n = name.toLowerCase();
  if (/bota|boot|moviment|movement|speed/.test(n)) return 'route';
  if (/resist|armou?r|armadura|escudo|shield|defes/.test(n)) return 'shield';
  if (/vida|life|heart/.test(n)) return 'heart';
  if (/mana|spirit|esp[ií]rito/.test(n)) return 'drop';
  if (/gema|gem|n[ií]vel|level|skill|habilidade/.test(n)) return 'gem';
  if (/arma|weapon|bow|arco|sword|espada|dano|damage/.test(n)) return 'sword';
  return 'bookmark';
}

async function copy(text) {
  if (text && (await writeClip(text))) ctx?.toast('Copiado! No jogo: Ctrl+F e Ctrl+V.');
}

// ---------------------------------------------------------------- views
const count = (n, over) => `<span class="rx-count num${over ? ' over' : ''}">${n}/${SEARCH_LIMIT}</span>`;
const rmBtn = (act, extra = '') => `<button type="button" class="rx-x" data-act="${act}" ${extra} aria-label="Remover">×</button>`;

function vendorView() {
  const r = result();
  const pk = picked();
  const hot = hotSet();
  const q = S.modQuery.trim();
  const groups = modsFiltered();
  const sug = suggestedName();
  const equip = VENDOR_CLASSES.map((g) => `
    <div class="rx-grp"><h4>${gi(GROUP_ICON[g.id], 15)} ${esc(g.en)}</h4><div class="rx-grid3">
      ${g.options.map((c) => `<button type="button" class="rx-eq" aria-pressed="${S.classes.has(c.id)}" data-act="class" data-id="${c.id}" title="${esc(c.pattern)}">${esc(c.en)}</button>`).join('')}
    </div></div>`).join('');
  const mods = groups.map((g) => `
    <div class="rx-grp"><h4>${esc(g.en)} <button type="button" class="rx-all" data-act="all" data-g="${g.id}">${allOn('m', g) ? 'Limpar' : 'Marcar todas'}</button></h4><div class="rx-grid2">
      ${g.options.map((op) => `<button type="button" class="rx-ck${hot.has(g.id + ':' + op.id) ? ' hot' : ''}${op.id === 'magic' && g.id === 'rarity' ? ' r-magic' : ''}${op.id === 'rare' && g.id === 'rarity' ? ' r-rare' : ''}" role="checkbox" aria-checked="${isOn(g.id, op.id)}" data-act="opt" data-g="${g.id}" data-id="${op.id}" title="${esc(op.pattern)}"><span class="rx-box">${isOn(g.id, op.id) ? gi('check', 12, 3) : ''}</span>${esc(op.en)}</button>`).join('')}
    </div></div>`).join('');
  const extras = !q ? `
    <div class="rx-grp"><h4>Velocidade de movimento ${hot.has('move') ? '<span class="rx-hot">sugerido</span>' : ''}</h4><div class="chips">
      ${MOVE_OPTIONS.map((m) => `<button type="button" class="rx-eq sm" aria-pressed="${S.moveSpeed === m}" data-act="move" data-n="${m}">${m ? m + '%+' : 'Qualquer'}</button>`).join('')}
    </div></div>
    <div class="rx-levels">
      <label>Nível do item mínimo <input type="number" min="0" max="99" data-in="minItemLevel" value="${S.minItemLevel || ''}" placeholder="—"></label>
      <label>Nível exigido máximo <input type="number" min="0" max="99" data-in="maxReqLevel" value="${S.maxReqLevel || ''}" placeholder="—"></label>
    </div>` : !groups.length ? '<p class="muted">Nenhum modificador com esse filtro.</p>' : '';
  const anyMod = pk.props.length || pk.mods.length || S.moveSpeed || S.minItemLevel || S.maxReqLevel;
  const li = (text, act, extra = '') => `<li><span>✓ ${esc(text)}</span>${rmBtn(act, extra)}</li>`;
  return `<div class="rx-vendor">
    <section class="rx-col" data-scroll="equip"><h3>Equipamentos</h3>${equip}</section>
    <section class="rx-col" data-scroll="mods">
      <div class="rx-col-head"><h3>Modificadores</h3>
        <div class="seg" role="radiogroup" aria-label="Combinar modificadores">
          <button type="button" role="radio" aria-checked="${S.modMode === 'any'}" data-act="mode" data-v="any">Qualquer um</button>
          <button type="button" role="radio" aria-checked="${S.modMode === 'all'}" data-act="mode" data-v="all">Todos</button>
        </div></div>
      <input class="rx-search" type="search" data-in="modQuery" placeholder="Pesquisar modificador…" value="${esc(S.modQuery)}" aria-label="Pesquisar modificador">
      ${mods}${extras}
    </section>
    <section class="rx-col rx-summary" data-scroll="sum">
      <div class="rx-col-head"><h3>Resumo da busca</h3>${r.text ? '<button type="button" class="linkish" data-act="reset">Limpar</button>' : ''}</div>
      <p class="label">Equipamentos</p>
      ${pk.classes.length ? `<div class="rx-tags">${pk.classes.map((c) => `<span class="rx-tag">${esc(c.name)} ${rmBtn('class', `data-id="${c.id}"`)}</span>`).join('')}</div>` : '<p class="muted">Qualquer equipamento</p>'}
      <p class="label">${S.modMode === 'all' ? 'Todos os modificadores' : 'Pelo menos um dos modificadores'}</p>
      ${anyMod ? `<ul class="rx-list">
        ${S.moveSpeed ? li(moveText(S.moveSpeed), 'move', 'data-n="0"') : ''}
        ${[...pk.props, ...pk.mods].map((m) => li(m.name, 'opt', `data-g="${m.group}" data-id="${m.id}"`)).join('')}
        ${S.minItemLevel ? li(`Nível do item ≥ ${S.minItemLevel}.`, 'clear-ilvl') : ''}
        ${S.maxReqLevel ? li(`Exige nível ≤ ${S.maxReqLevel}.`, 'clear-req') : ''}
      </ul>` : '<p class="muted">Nenhum modificador escolhido.</p>'}
      <div class="rx-block">
        <div class="rx-top"><p class="label">Regex gerada</p>${count(r.text.length, r.over)}</div>
        <div class="rx-out${r.text ? '' : ' empty'}">${esc(r.text || 'A busca aparece aqui')}</div>
        ${r.over ? '<p class="rx-warn">Passa de 250 caracteres</p>' : ''}
      </div>
      <button type="button" class="btn primary rx-wide${S.done === 'copy' ? ' ok' : ''}" data-act="copy-now" ${r.text ? '' : 'disabled'}>${gi(S.done === 'copy' ? 'check' : 'copy', 17)} ${S.done === 'copy' ? 'Copiado' : 'Copiar Regex'}</button>
      <p class="label">Nome da busca</p>
      <input class="rx-name" data-in="saveName" maxlength="80" placeholder="${esc(sug || 'Nome')}" value="${esc(S.saveName)}" aria-label="Nome da busca">
      <div class="rx-save">
        <button type="button" class="btn${S.done === 'save' ? ' ok' : ''}" data-act="save" ${r.text ? '' : 'disabled'}>${gi(S.done === 'save' ? 'check' : 'bookmark', 17)} ${S.done === 'save' ? 'Salvo' : 'Salvar Regex'}</button>
        <button type="button" class="btn rx-star${S.done === 'star' ? ' ok' : ''}" data-act="save-fav" ${r.text ? '' : 'disabled'} title="Salvar também como favorito (acesso rápido)" aria-label="Salvar como favorito">${gi(S.done === 'star' ? 'check' : 'star', 18)}</button>
      </div>
    </section>
  </div>`;
}

function libraryView() {
  const items = libItems();
  const e = items.find((x) => x.id === S.libSel) ?? items[0] ?? null;
  const star = (x, size) => `<button type="button" class="icon-btn sm rx-fav" aria-pressed="${x.fav}" data-act="lib-star" data-id="${x.id}" title="Salvar em Meus RegEx" aria-label="Favorito">${gi('star', size)}</button>`;
  let detail = '';
  if (e) {
    const d = libDetail(e);
    detail = `<div class="rx-d-head"><span class="rx-ic big">${gi(e.icon, 26, 1.5)}</span><div><h3>${esc(e.name)}</h3><small>${e.section === 'class' ? 'Armas' : 'Essenciais'}</small></div>${star(e, 22)}</div>
      <p class="muted">${esc(e.desc)}</p>
      <p class="label">Equipamento</p><p class="rx-d-eq">${esc(d.classes.length ? d.classes.join(', ') : 'Qualquer equipamento')}</p>
      ${d.mods.length ? `<p class="label">Modificadores</p><ul class="rx-list">${d.mods.map((m) => `<li><span>✓ ${esc(m)}</span></li>`).join('')}</ul>` : ''}
      <div class="rx-block"><div class="rx-top"><p class="label">Regex</p>${count(e.text.length, e.text.length > SEARCH_LIMIT)}</div><div class="rx-out">${esc(e.text)}</div></div>
      <div class="rx-d-btns">
        <button type="button" class="btn primary" data-act="copy-lib" data-id="${e.id}">${gi('copy', 17)} Copiar</button>
        <button type="button" class="btn" data-act="customize" data-id="${e.id}">${gi('edit', 16)} Personalizar</button>
      </div>
      <p class="rx-d-fav${e.fav ? ' on' : ''}">${gi('star', 15)} ${e.fav ? 'Favorita: aparece no Acesso rápido de Meus RegEx' : 'Favorite para pôr no Acesso rápido'}</p>`;
  }
  return `<div class="rx-lib">
    <div class="rx-lib-top">
      <div class="seg" role="radiogroup" aria-label="Seção">${LIB_SECTIONS.map(([k, label]) => `<button type="button" role="radio" aria-checked="${S.libSection === k}" data-act="lib-sec" data-v="${k}">${k === 'favs' ? gi('star', 14) + ' ' : ''}${label}</button>`).join('')}</div>
      <input class="rx-search" type="search" data-in="libFilter" placeholder="Pesquisar na biblioteca…" value="${esc(S.libFilter)}" aria-label="Pesquisar na biblioteca">
    </div>
    <div class="rx-lib-body">
      <div class="panel rx-lib-list">
        <div class="rx-lib-cols label"><span>Nome da busca</span><span>Ações</span></div>
        <div class="rx-lib-scroll" data-scroll="lib">
          ${items.map((x) => `<div class="rx-lib-row${e?.id === x.id ? ' sel' : ''}" data-act="lib-sel" data-id="${x.id}">
            <span class="rx-ic">${gi(x.icon, 20)}</span><b>${esc(x.name)}</b>${star(x, 18)}
            <button type="button" class="icon-btn sm" data-act="copy-lib" data-id="${x.id}" title="Copiar" aria-label="Copiar">${gi('copy', 18)}</button>
          </div>`).join('') || '<p class="muted">Nenhuma busca com esse filtro.</p>'}
        </div>
        <p class="rx-lib-count muted">${items.length} buscas disponíveis</p>
      </div>
      <aside class="panel rx-lib-detail">${detail || '<p class="muted">Nada para mostrar.</p>'}</aside>
    </div>
  </div>`;
}

function savedView() {
  const quick = quickList();
  const others = otherList();
  const cats = categories();
  const ed = S.editing;
  const codes = (s) => (S.savedOpen.has(s.id) ? s.variants.map((v) => `<code>${esc(v)}</code>`).join('') : '');
  const rxBtn = (s) => `<button type="button" class="icon-btn sm rx-code" aria-pressed="${S.savedOpen.has(s.id)}" data-act="show-rx" data-id="${s.id}" title="Mostrar/ocultar a regex" aria-label="Mostrar a regex">&lt;/&gt;</button>`;
  const actions = (s, del) => `${rxBtn(s)}
    <button type="button" class="icon-btn sm rx-fav" aria-pressed="${!!s.fav}" data-act="fav" data-id="${s.id}" title="Favorita (acesso rápido)" aria-label="Favorita">${gi('star', 19)}</button>
    <button type="button" class="icon-btn sm" data-act="copy-saved" data-id="${s.id}" title="Copiar" aria-label="Copiar">${gi('copy', 18)}</button>
    <button type="button" class="icon-btn sm" data-act="edit" data-id="${s.id}" title="Editar" aria-label="Editar">${gi('edit', 17)}</button>
    ${del ? `<button type="button" class="icon-btn sm rx-del" data-act="del" data-id="${s.id}" title="Excluir" aria-label="Excluir">${gi('trash', 17)}</button>` : ''}`;
  const lines = S.editVariants.split(/\r?\n/);
  return `<div class="rx-saved">
    <div class="rx-toolbar">
      <div class="rx-s-search">${gi('search', 18)}
        <input type="search" data-in="savedFilter" placeholder="Buscar ou filtrar por nome, conteúdo, tipo…" value="${esc(S.savedFilter)}" aria-label="Filtrar buscas salvas">
        <span class="sep"></span>
        <div class="rx-filt">
          <button type="button" class="btn ghost sm${S.catFilter ? ' on' : ''}" data-act="filters" aria-expanded="${S.filtersOpen}">${gi('sliders', 16)} ${esc(S.catFilter || 'Filtros')} ${gi('chevronDown', 14)}</button>
          ${S.filtersOpen ? `<div class="rx-filt-menu" role="menu">
            <button type="button" role="menuitemradio" aria-checked="${!S.catFilter}" data-act="cat" data-v="">Todas as categorias</button>
            ${cats.map((c) => `<button type="button" role="menuitemradio" aria-checked="${S.catFilter === c}" data-act="cat" data-v="${esc(c)}">${esc(c)}</button>`).join('')}
          </div>` : ''}
        </div>
      </div>
      <button type="button" class="btn" data-act="export">${gi('download', 17).replace('class="ico"', 'class="ico rx-up"')} Exportar</button>
      <button type="button" class="btn" data-act="import-open">${gi('download', 17)} Importar</button>
      <button type="button" class="btn primary" data-act="new">${gi('plus', 17)} Nova string</button>
    </div>
    ${S.importing !== null ? `<div class="panel rx-editor">
      <label>Cole aqui a coleção exportada<textarea rows="3" data-in="importing">${esc(S.importing)}</textarea></label>
      <div class="rx-ed-actions"><button type="button" class="btn sm" data-act="import-cancel">Cancelar</button><button type="button" class="btn sm primary" data-act="import">Importar</button></div>
    </div>` : ''}
    ${ed ? `<div class="panel rx-editor">
      <div class="rx-row2"><label>Nome<input data-in="edit.name" value="${esc(ed.name)}"></label><label>Categoria<input data-in="edit.category" value="${esc(ed.category)}"></label></div>
      <label>Variações (uma por linha)<textarea rows="4" data-in="editVariants">${esc(S.editVariants)}</textarea></label>
      <div class="rx-var-counts">${lines.map((v, i) => (v.trim() ? `<span class="rx-count num${v.trim().length > SEARCH_LIMIT ? ' over' : ''}">${i + 1}: ${v.trim().length}/${SEARCH_LIMIT}</span>` : '')).join('')}</div>
      <div class="rx-ed-actions"><button type="button" class="btn sm" data-act="edit-cancel">Cancelar</button><button type="button" class="btn sm primary" data-act="edit-save" ${ed.name.trim() ? '' : 'disabled'}>Salvar</button></div>
    </div>` : ''}
    <div class="rx-sec">${gi('star', 22)}<h3>Acesso rápido</h3><span class="muted">${quick.length} itens</span><i></i></div>
    <p class="rx-sec-sub muted">Suas favoritas, na ordem do menu rápido do jogo (que chega numa próxima versão) · arraste para reordenar</p>
    <div class="rx-rows">
      ${quick.map((s, i) => `<div class="rx-row${S.dragId === s.id ? ' drag' : ''}" draggable="true" data-drag="${s.id}">
        <span class="rx-grab" title="Arraste para reordenar"><svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg></span>
        <span class="rx-no num${s.no > 9 ? ' off' : ''}">${s.no <= 9 ? s.no : '·'}</span>
        <span class="rx-ic">${gi(iconFor(s.name), 20)}</span>
        <div class="rx-txt"><b>${esc(s.name)}</b>${s.variants.length > 1 ? `<small>${s.variants.length} buscas (submenu)</small>` : ''}${codes(s)}</div>
        <span class="rx-mv">
          <button type="button" data-act="up" data-id="${s.id}" ${i === 0 ? 'disabled' : ''} title="Subir" aria-label="Subir">▲</button>
          <button type="button" data-act="down" data-id="${s.id}" ${i === quick.length - 1 ? 'disabled' : ''} title="Descer" aria-label="Descer">▼</button>
        </span>
        ${actions(s, false)}
      </div>`).join('') || '<p class="muted">Marque a estrela de uma busca para ela aparecer no acesso rápido.</p>'}
    </div>
    <div class="rx-sec">${gi('layers', 22)}<h3>Demais buscas</h3><span class="muted">${others.length} itens</span><i></i></div>
    <div class="rx-rows">
      ${others.map((s) => `<div class="rx-row">
        <span class="rx-ic">${gi('bookmark', 20)}</span>
        <div class="rx-txt"><b>${esc(s.name)}</b>${s.category ? `<span class="rx-cat">${esc(s.category)}</span>` : ''}${codes(s)}</div>
        ${actions(s, true)}
      </div>`).join('') || '<p class="muted">Nenhuma string salva ainda.</p>'}
    </div>
  </div>`;
}

function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const focus = root.contains(a) && a.dataset.in ? { k: a.dataset.in, s: a.selectionStart, e: a.selectionEnd } : null;
  const scroll = Object.fromEntries([...root.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollTop]));
  const top = root.scrollTop;
  const tab = (k, ic, label) => `<button type="button" role="tab" aria-selected="${S.tab === k}" data-act="tab" data-v="${k}">${gi(ic, 17)} ${label}</button>`;
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">Buscas para o vendedor e o baú · Ctrl+F e Ctrl+V no jogo</span><h2>Regex</h2></div>
      <nav class="rx-tabs" role="tablist" aria-label="Regex">${tab('vendor', 'sliders', 'Criar Regex')}${tab('library', 'library', 'Biblioteca')}${tab('saved', 'bookmark', 'Meus RegEx')}</nav></div>
    ${S.tab === 'vendor' ? vendorView() : S.tab === 'library' ? libraryView() : savedView()}`;
  root.scrollTop = top;
  for (const x of root.querySelectorAll('[data-scroll]')) x.scrollTop = scroll[x.dataset.scroll] ?? 0;
  if (focus) {
    const f = root.querySelector(`[data-in="${focus.k}"]`);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(focus.s, focus.e); } catch { /* number inputs have no caret */ } }
  }
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || !root.contains(b)) return;
  const { act, id, g, v, n } = b.dataset;
  const libE = () => REGEX_LIBRARY.find((x) => x.id === id);
  const libFav = () => libAll().find((x) => x.id === id);
  const one = () => getSaved().find((s) => s.id === id);
  switch (act) {
    case 'tab': S.tab = v; break;
    case 'class': toggle(S.classes, id); break;
    case 'opt': toggle(S.options, g + ':' + id); break;
    case 'all': toggleAll('m', VENDOR_GROUPS.find((x) => x.id === g)); break;
    case 'mode': S.modMode = v; break;
    case 'move': S.moveSpeed = Number(n); break;
    case 'clear-ilvl': S.minItemLevel = 0; break;
    case 'clear-req': S.maxReqLevel = 0; break;
    case 'reset': resetVendor(); break;
    case 'copy-now': return void copyNow();
    case 'save': return saveVendor(false);
    case 'save-fav': return saveVendor(true);
    case 'lib-sec': S.libSection = v; S.libSel = null; break;
    case 'lib-sel': S.libSel = id; break;
    case 'lib-star': return libStar(libFav());
    case 'copy-lib': return void copy(libE()?.text);
    case 'customize': customize(libE()); break;
    case 'filters': S.filtersOpen = !S.filtersOpen; break;
    case 'cat': S.catFilter = v; S.filtersOpen = false; break;
    case 'export': return void exportCollection();
    case 'import-open': S.importing = ''; break;
    case 'import-cancel': S.importing = null; break;
    case 'import': return importCollection();
    case 'new': S.editing = { id: '', name: '', category: '', variants: [] }; S.editVariants = ''; break;
    case 'edit': { const s = one(); if (s) { S.editing = { ...s }; S.editVariants = s.variants.join('\n'); } break; }
    case 'edit-cancel': S.editing = null; break;
    case 'edit-save': return saveEditing();
    case 'del': return setSaved(getSaved().filter((s) => s.id !== id));
    case 'fav': return setSaved(getSaved().map((s) => (s.id === id ? { ...s, fav: !s.fav } : s)));
    case 'copy-saved': return void copy(one()?.variants[0] ?? '');
    case 'show-rx': toggle(S.savedOpen, id); break;
    case 'up': return moveFav(id, -1);
    case 'down': return moveFav(id, 1);
    default: return;
  }
  paint();
}

function onInput(e) {
  const k = e.target.dataset?.in;
  if (!k) return;
  const val = e.target.value;
  if (k === 'minItemLevel' || k === 'maxReqLevel') S[k] = num(val);
  else if (k.startsWith('edit.')) { if (S.editing) S.editing = { ...S.editing, [k.slice(5)]: val }; }
  else S[k] = val;
  paint();
}

export function renderRegex(el, c) {
  root = el;
  ctx = c;
  // first visit: open the library on Favoritos when the library already has favourites (GdE constructor)
  if (S.libSection === null) S.libSection = libAll().some((x) => x.fav) ? 'favs' : 'all';
  el.onclick = onClick;
  el.oninput = onInput;
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.dataset?.in === 'saveName') saveVendor(false); };
  el.ondragstart = (e) => { const r = e.target.closest?.('[data-drag]'); if (r) { S.dragId = r.dataset.drag; r.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.dataset.drag); } };
  el.ondragover = (e) => { if (S.dragId && e.target.closest?.('[data-drag]')) e.preventDefault(); };
  el.ondrop = (e) => { const r = e.target.closest?.('[data-drag]'); if (r && S.dragId) { e.preventDefault(); dropOn(r.dataset.drag); } };
  el.ondragend = () => { if (S.dragId) { S.dragId = null; paint(); } };
  paint();
}
