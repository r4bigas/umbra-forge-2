// Engine-backed views (desktop app): Skills, Items, Calcs, Config, Notes and PoB's sidebar.
// Every number shown here comes from Path of Building's own calculation engine.
import { engine } from './engine.js';
import { Renderer } from './renderer.js';
import { iconsReady, gemIcon, itemIcon, iconImg } from './icons.js';
import { chartsHTML, bindChartTips } from './charts.js';
import { t, term, uiLang, getLang, locale } from './i18n.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const GEM_COLOR = { 1: 'r', 2: 'g', 3: 'b' };
// gem art from GGG's CDN when known, the coloured socket dot otherwise
const gemArt = (x, extra = '') => iconImg(gemIcon(x.name), `gem-art ${extra}`, x.name) || `<i class="gem g-${GEM_COLOR[x.color] || 'w'} ${extra}"></i>`;
const itemArt = (it, cls = 'item-art') => (it && iconImg(itemIcon(it), cls, it.name?.split(',')[0] || '')) || `<span class="${cls} none" aria-hidden="true"></span>`;
// PoB2 0.23.1 ItemsTab slot names (baseSlots + weapon set II swaps; Arm/Leg are the Incursion limb slots)
const SLOT_PT = { 'Weapon 1': 'Arma 1', 'Weapon 2': 'Arma 2', 'Weapon 1 Swap': 'Arma 1 (conjunto II)', 'Weapon 2 Swap': 'Arma 2 (conjunto II)', 'Weapon 1 Set 3': 'Arma 1 (conjunto III)', 'Weapon 2 Set 3': 'Arma 2 (conjunto III)', Helmet: 'Elmo', 'Body Armour': 'Armadura', Gloves: 'Luvas', Boots: 'Botas', Amulet: 'Amuleto', 'Ring 1': 'Anel 1', 'Ring 2': 'Anel 2', 'Ring 3': 'Anel 3', Belt: 'Cinto',
  'Charm 1': 'Talismã 1', 'Charm 2': 'Talismã 2', 'Charm 3': 'Talismã 3', 'Flask 1': 'Frasco 1', 'Flask 2': 'Frasco 2', 'Arm 1': 'Braço 1', 'Arm 2': 'Braço 2', 'Leg 1': 'Perna 1', 'Leg 2': 'Perna 2' };
// slot names are game terms: Portuguese only in mode 'pt'
export const slotPt = (s) => (getLang() !== 'pt' ? s || '' : SLOT_PT[s] || s?.replace(/^Jewel/, 'Joia').replace(/^Socket/, 'Encaixe') || '');
// PoB control labels Umbra translates (item editor, skill selectors, Party/Compare): only with a Portuguese UI
const ptLabel = (map, s) => (uiLang() === 'pt' ? map[s] : undefined);
const className = (n) => term('class.' + n, n);

let ctx; // { toast, onChanged, icon }
const st = { skills: null, gems: null, items: null, selGroup: 1, selItem: null, dbQuery: '', dbType: '' };

export function initEngineViews(c) { ctx = c; }

// engine errors arrive as "runtime error: api.lua:123: message + stack traceback": show only the message
function fail(e) { ctx.toast(String(e?.message || e).split(/\n\s*stack traceback/)[0].replace(/^(runtime error: )?([\w./-]+\.lua:\d+: )*/, ''), false, true); }

// colored text runs from PoB ([[text, color], ...])
const runsHTML = (runs) => (runs || []).map(([t, c]) => `<span style="color:${c || 'inherit'}">${esc(t)}</span>`).join('');
function tooltipHTML(lines) {
  if (!lines) return `<p class="muted">${t('v.noData')}</p>`;
  return `<div class="poe-tip">${lines.map((l) => l.sep ? '<hr>' : `<p class="s${l.size >= 20 ? 'h' : ''}">${runsHTML(l.runs)}</p>`).join('')}</div>`;
}

// ---------------------------------------------------------------- sidebar (PoB statBox)
export async function renderSidebar(root) {
  try {
    const [s, sets] = await Promise.all([engine.call('sidebar'), engine.call('sets')]);
    root.innerHTML = `${setsHTML(sets)}
      <section class="main-skill"><span class="label">${t('v.mainSkill')}</span><div id="side-skill"></div></section>
      <dl class="pob-stats">${s.rows.map((r) => r.gap ? '<div class="gap"></div>'
        : r.value ? `<div><dt style="color:${r.label.color || ''}">${esc(r.label.text.replace(/:$/, ''))}</dt><dd style="color:${r.value.color || ''}">${esc(r.value.text)}</dd></div>`
        : `<div class="info" style="color:${r.label.color || ''}">${esc(r.label.text)}</div>`).join('')}</dl>
      ${s.warnings.length ? `<ul class="pob-warn">${s.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
    renderSkillSelect($('#side-skill', root), 'build', () => ctx.onChanged('main'));
    bindSets(root, sets);
    renderTreeLoadouts(sets);
  } catch (e) { root.innerHTML = `<p class="muted">${t('v.engineDown', { err: esc(e) })}</p>`; }
}

// ---------------------------------------------------------------- sets (tree specs, item/skill/config sets) and loadouts
const SET_KINDS = [['tree', 'v.sets.tree'], ['items', 'v.sets.items'], ['skills', 'v.sets.skills'], ['config', 'v.sets.config']];
const SET_OPEN = 'umbra-forge:v1:sets-open';

/** The build's loadouts (PoB's dropdown without its own menu entries), each with its dropdown index i. */
const loadoutList = (sets) => sets.loadouts.list.map((l, i) => ({ ...l, i: i + 1 })).filter((l) => !l.special && l.text !== 'No Loadouts');

// Loadout switcher on the tree (#tree-loadouts): shown when the build has two or more, so a build made with loadouts
// (levelling, endgame...) shows them where the player looks first.
function renderTreeLoadouts(sets) {
  const bar = $('#tree-loadouts');
  if (!bar) return;
  const list = loadoutList(sets);
  bar.hidden = list.length < 2;
  if (bar.hidden) { bar.innerHTML = ''; return; }
  const chips = list.length <= 6;
  bar.innerHTML = `<span class="label">${t('v.sets.loadouts')}</span>${chips
    ? list.map((l) => `<button type="button" class="tl-chip" data-tl="${l.i}" aria-pressed="${l.i === sets.loadouts.sel}">${esc(l.text)}</button>`).join('')
    : `<select data-tl-sel aria-label="Loadout"><option value="0">—</option>${list.map((l) => `<option value="${l.i}" ${l.i === sets.loadouts.sel ? 'selected' : ''}>${esc(l.text)}</option>`).join('')}</select>`}`;
  const pick = async (index) => {
    if (!index || index === sets.loadouts.sel) return;
    try { await engine.call('loadout_select', { index }); } catch (e) { fail(e); return; }
    ctx.onSets();
  };
  bar.onclick = (e) => { const b = e.target.closest('[data-tl]'); if (b) pick(Number(b.dataset.tl)); };
  bar.onchange = (e) => { if (e.target.matches('[data-tl-sel]')) pick(Number(e.target.value)); };
}

function setsHTML(sets) {
  const loadouts = loadoutList(sets);
  const curLoadout = loadouts.find((l) => l.i === sets.loadouts.sel);
  const open = (() => { try { return localStorage.getItem(SET_OPEN) === '1'; } catch { return false; } })();
  const many = SET_KINDS.some(([k]) => sets[k].list.length > 1);
  return `<details class="sets" ${open ? 'open' : ''}>
    <summary><span class="label">${t('v.sets.title')}</span><small>${many ? esc(SET_KINDS.map(([k]) => sets[k].list.find((x) => x.id === sets[k].active)?.title).join(' · ')) : t('v.sets.oneEach')}</small></summary>
    <div class="set-row"><span>Loadout</span>
      <select data-loadout aria-label="Loadout"><option value="0">${loadouts.length ? '—' : t('v.none')}</option>${loadouts.map((l) => `<option value="${l.i}" ${l.i === sets.loadouts.sel ? 'selected' : ''}>${esc(l.text)}</option>`).join('')}</select>
      <span class="set-acts"><button type="button" class="icon-btn sm" data-set-act="new" data-kind="loadout" title="${t('v.sets.newLoadoutTitle')}" aria-label="${t('v.sets.newLoadout')}">${ctx.icon('plus', 14)}</button>
        <button type="button" class="icon-btn sm" data-set-act="rename" data-kind="loadout" title="${t('v.sets.renameLoadoutTitle')}" aria-label="${t('v.sets.renameLoadout')}" ${curLoadout ? '' : 'disabled'}>${ctx.icon('edit', 14)}</button>
        <button type="button" class="icon-btn sm" data-set-act="delete" data-kind="loadout" title="${t('v.sets.deleteLoadoutTitle')}" aria-label="${t('v.sets.deleteLoadout')}" ${curLoadout && sets.tree.list.length > 1 ? '' : 'disabled'}>${ctx.icon('x', 14)}</button></span></div>
    ${SET_KINDS.map(([k, key]) => { const label = t(key); return `<div class="set-row"><span>${label}</span>
      <select data-set="${k}" aria-label="${t('v.sets.active', { kind: label })}">${sets[k].list.map((x) => `<option value="${x.id}" ${x.id === sets[k].active ? 'selected' : ''}>${esc(x.title)}${x.points != null ? ` (${esc(x.class)}, ${x.points})` : ''}${x.version ? ` [${esc(x.version)}]` : ''}</option>`).join('')}</select>
      <span class="set-acts">
        <button type="button" class="icon-btn sm" data-set-act="new" data-kind="${k}" title="${t('v.sets.new')}" aria-label="${t('v.sets.newOf', { kind: label })}">${ctx.icon('plus', 14)}</button>
        <button type="button" class="icon-btn sm" data-set-act="copy" data-kind="${k}" title="${t('v.sets.copyTitle')}" aria-label="${t('v.sets.copyOf', { kind: label })}">${ctx.icon('copy', 14)}</button>
        <button type="button" class="icon-btn sm" data-set-act="rename" data-kind="${k}" title="${t('v.rename')}" aria-label="${t('v.sets.renameOf', { kind: label })}">${ctx.icon('edit', 14)}</button>
        <button type="button" class="icon-btn sm" data-set-act="delete" data-kind="${k}" title="${t('v.delete')}" aria-label="${t('v.sets.deleteOf', { kind: label })}" ${sets[k].list.length > 1 ? '' : 'disabled'}>${ctx.icon('x', 14)}</button>
      </span></div>`; }).join('')}
  </details>`;
}

function askName(title, value = '') {
  const d = $('#name-dialog');
  $('#name-title').textContent = title;
  const input = $('#name-input');
  input.value = value;
  d.showModal();
  input.select();
  return new Promise((resolve) => {
    $('#name-form').onsubmit = () => resolve(input.value.trim() || null);
    d.onclose = () => resolve(null); // no-op after submit: a promise resolves once
  });
}

function bindSets(root, sets) {
  const det = $('.sets', root);
  det.ontoggle = () => { try { localStorage.setItem(SET_OPEN, det.open ? '1' : '0'); } catch { /* storage unavailable */ } };
  const run = async (method, args) => {
    try { await engine.call(method, args); } catch (e) { fail(e); return; }
    ctx.onSets();
  };
  det.onchange = (e) => {
    if (e.target.dataset.loadout != null) { if (Number(e.target.value)) run('loadout_select', { index: Number(e.target.value) }); return; }
    const kind = e.target.dataset.set;
    if (kind) run('set_activate', { kind, id: Number(e.target.value) });
  };
  det.onclick = async (e) => {
    const b = e.target.closest('[data-set-act]');
    if (!b) return;
    const { setAct: act, kind } = b.dataset;
    if (kind === 'loadout') {
      const cur = loadoutList(sets).find((l) => l.i === sets.loadouts.sel);
      if (act === 'new') {
        const name = await askName(t('v.sets.newLoadout'));
        if (name) run('loadout_new', { title: name });
      } else if (act === 'rename' && cur) {
        // a linked loadout ("Name {1}") is renamed without its link; the engine keeps it
        const name = await askName(t('v.sets.renameLoadout'), cur.text.replace(/\s*\{[\w,]+\}\s*$/, ''));
        if (name) run('loadout_rename', { index: cur.i, title: name });
      } else if (act === 'delete' && cur && confirm(t('v.sets.deleteLoadoutConfirm', { name: cur.text }))) {
        run('loadout_delete', { index: cur.i });
      }
      return;
    }
    const label = t(SET_KINDS.find(([k]) => k === kind)[1]).toLowerCase();
    const cur = sets[kind].list.find((x) => x.id === sets[kind].active);
    if (act === 'new' || act === 'copy') {
      const name = await askName(act === 'new' ? t('v.sets.newOf', { kind: label }) : t('v.copyNamed', { name: cur.title }), act === 'copy' ? t('v.copyName', { name: cur.title }) : '');
      if (name) run('set_new', { kind, title: name, copy: act === 'copy', id: cur.id });
    } else if (act === 'rename') {
      const name = await askName(t('v.sets.renameOf', { kind: label }), cur.title);
      if (name) run('set_rename', { kind, id: cur.id, title: name });
    } else if (act === 'delete' && confirm(t('v.sets.deleteConfirm', { name: cur.title, kind: label }) + (kind === 'items' ? ' ' + t('v.sets.deleteItemsNote') : ''))) {
      run('set_delete', { kind, id: cur.id });
    }
  };
}

// ---------------------------------------------------------------- skills
export async function renderSkills(root) {
  try {
    [st.skills, st.gems] = await Promise.all([engine.call('skills'), st.gems || engine.call('gems'), iconsReady]);
  } catch (e) { fail(e); return; }
  const { groups, slots } = st.skills;
  // PoB2 data repeats some names (Unleash skill + support, Spear Stab main/off hand): the picker label must map to one gem id
  if (!st.gemByLabel) {
    const seen = new Map();
    for (const g of st.gems) seen.set(g.name, (seen.get(g.name) || 0) + 1);
    st.gemByLabel = new Map(st.gems.map((g) => [seen.get(g.name) > 1 ? `${g.name} (${g.support ? t('v.sk.support') : g.variantId})` : g.name, g]));
  }
  if (!groups.find((g) => g.index === st.selGroup)) st.selGroup = groups[0]?.index || 0;
  // group list sectioned by the item slot that holds the gems
  const order = [...slots, ''];
  const bySlot = new Map(order.map((s) => [s, []]));
  for (const g of groups) (bySlot.get(g.slot && bySlot.has(g.slot) ? g.slot : '') || bySlot.get('')).push(g);
  const sel = groups.find((g) => g.index === st.selGroup);
  root.innerHTML = `
    <div class="ev-head"><div><span class="eyebrow">${t('v.sk.eyebrow')}</span><h2>${t('nav.skills')}</h2></div>
      <button type="button" class="btn primary" data-sk="add">${ctx.icon('plus')}${t('v.sk.newGroup')}</button></div>
    <div class="sk-layout">
      <nav class="sk-list" aria-label="${t('v.sk.groups')}">${[...bySlot].filter(([, gs]) => gs.length).map(([slot, gs]) => `
        <section>${slots.length ? `<h3 class="label">${esc(slot ? slotPt(slot) : t('v.sk.noItem'))}</h3>` : ''}${gs.map((g) => `
          <button type="button" class="sk-item ${g.index === st.selGroup ? 'on' : ''} ${g.enabled && g.slotEnabled ? '' : 'off'}" data-group="${g.index}">
            <span class="gems">${g.gems.map((x) => gemArt(x, x.enabled ? '' : 'dim')).join('')}</span>
            <span class="name">${esc(g.label || g.displayLabel || g.gems.find((x) => !x.support)?.name || t('v.sk.emptyGroup'))}</span>
            ${g.main ? `<em>${t('build.main')}</em>` : ''}${g.source ? `<em class="dim">${t('v.sk.fromItem')}</em>` : ''}${g.spiritReserved ? `<em class="dim">${t('v.sk.spirit', { n: g.spiritReserved })}</em>` : ''}${g.slotEnabled ? '' : `<em class="dim">${t('v.sk.otherSet')}</em>`}
          </button>`).join('')}</section>`).join('') || `<p class="muted">${t('v.sk.none')}</p>`}
      </nav>
      <div class="sk-edit">${sel ? groupEditor(sel, slots, st.skills.weaponSetCount) : `<div class="empty-state"><h2>${t('v.sk.emptyTitle')}</h2><p>${t('v.sk.emptyText')}</p></div>`}</div>
    </div>
    <datalist id="gem-names">${[...st.gemByLabel].map(([label, g]) => `<option value="${esc(label)}">${g.support ? t('v.sk.support') : 'Skill'} · ${esc(g.tags || '')}</option>`).join('')}</datalist>`;
  bindSkills(root, sel);
}

// PoB2 0.25: "Set 1/2/3" checkboxes (set 3 only with an additional weapon set); locked for skills granted by a weapon
// or reserving Spirit in every set, struck out where PoB2 says the group's skill cannot run with that set's weapons
function setChecks(g, count) {
  const fixed = g.setLocked || g.setForced;
  const title = g.setForced ? t('v.sk.setForced') : g.setLocked ? t('v.sk.setLocked') : '';
  return `<span class="sk-sets" role="group" aria-label="${esc(t('v.it.sets'))}"${title ? ` title="${esc(title)}"` : ''}>${[1, 2, 3].slice(0, count || 2).map((n) => `
    <label class="chk${g.setValid?.[n - 1] === false ? ' invalid' : ''}"${g.setValid?.[n - 1] === false ? ` title="${esc(t('v.sk.setInvalid', { n: 'I'.repeat(n) }))}"` : ''}><input type="checkbox" data-gset="${n}" ${g.sets[n - 1] ? 'checked' : ''} ${fixed || g.setValid?.[n - 1] === false ? 'disabled' : ''}> ${t('v.sk.set', { n: 'I'.repeat(n) })}</label>`).join('')}</span>`;
}

function groupEditor(g, slots, setCount) {
  return `
    <header class="sk-edit-head">
      <input class="ttl" id="g-label" value="${esc(g.label)}" placeholder="${esc(g.displayLabel || t('v.sk.groupName'))}" aria-label="${t('v.sk.groupName')}">
      <div class="row">
        ${g.sets ? setChecks(g, setCount) : `<label>Slot <select id="g-slot"><option value="">${t('v.none')}</option>${slots.map((s) => `<option value="${esc(s)}" ${s === g.slot ? 'selected' : ''}>${esc(slotPt(s))}</option>`).join('')}</select></label>`}
        <label class="chk"><input type="checkbox" id="g-enabled" ${g.enabled ? 'checked' : ''}> ${t('v.sk.enabled')}</label>
        <label class="chk"><input type="checkbox" id="g-fulldps" ${g.includeInFullDPS ? 'checked' : ''}> ${t('v.sk.fullDps')}</label>
        <button type="button" class="btn sm ${g.main ? 'primary' : ''}" data-sk="main" ${g.main ? 'disabled' : ''}>${g.main ? t('v.mainSkill') : t('v.sk.makeMain')}</button>
        <button type="button" class="btn sm danger-ghost" data-sk="del">${t('v.sk.deleteGroup')}</button>
      </div>
    </header>
    <table class="gem-table"><thead><tr><th></th><th>${t('v.sk.gem')}</th><th>${t('side.level')}</th><th>${t('v.sk.qualShort')}</th><th>${t('v.sk.active')}</th><th></th></tr></thead><tbody>
      ${g.gems.map((x, i) => `<tr data-gem="${i + 1}" class="${x.errMsg ? 'err' : ''}">
        <td>${gemArt(x)}</td>
        <td><input class="g-name" list="gem-names" value="${esc(gemLabel(x))}" aria-label="${t('v.sk.gem')}">${x.errMsg ? `<small class="err">${esc(x.errMsg)}</small>` : ''}</td>
        <td><input class="g-level num" type="number" min="1" max="40" value="${x.level ?? 20}" aria-label="${t('side.level')}"></td>
        <td><input class="g-quality num" type="number" min="0" max="23" value="${x.quality ?? 0}" aria-label="${t('v.sk.quality')}"></td>
        <td><input class="g-enabled" type="checkbox" ${x.enabled ? 'checked' : ''} aria-label="${t('v.sk.active')}"></td>
        <td><button type="button" class="icon-btn sm" data-sk="gem-del" aria-label="${t('v.sk.removeGem')}">×</button></td></tr>`).join('')}
      <tr class="new"><td><i class="gem g-w dim"></i></td><td colspan="5"><input class="g-new" list="gem-names" placeholder="${t('v.sk.addGemPh')}" aria-label="${t('v.sk.addGem')}"></td></tr>
    </tbody></table>`;
}

function gemLabel(x) {
  for (const [label, g] of st.gemByLabel) if (g.id === x.id) return label;
  return x.name;
}

// picked label -> PoB2 gem id (as GemSelectControl sets gemId); free text falls back to PoB2's FindSkillGem
const gemPick = (text) => { const g = st.gemByLabel.get(text.trim()); return g ? { id: g.id } : { name: text.trim() }; };

function bindSkills(root, sel) {
  const update = async (method, args) => {
    try { st.skills = await engine.call(method, args); } catch (e) { fail(e); }
    await renderSkills(root);
    ctx.onChanged('skills');
  };
  root.onclick = async (e) => {
    // only the group list's buttons: <body data-group> (the header's tab group) must not count as a group
    const gb = e.target.closest('.sk-item[data-group]');
    if (gb) { st.selGroup = Number(gb.dataset.group); renderSkills(root); return; }
    const act = e.target.closest('[data-sk]')?.dataset.sk;
    if (act === 'add') { await update('group_add', {}); st.selGroup = st.skills.groups.length; renderSkills(root); }
    if (!sel) return;
    if (act === 'main') { await engine.call('set_main', { index: sel.index }); await renderSkills(root); ctx.onChanged('main'); }
    if (act === 'del' && confirm(t('v.sk.deleteConfirm', { name: sel.label || sel.displayLabel || sel.index }))) update('group_delete', { index: sel.index });
    if (act === 'gem-del') update('gem_delete', { group: sel.index, gem: Number(e.target.closest('[data-gem]').dataset.gem) });
  };
  if (!sel) return;
  $('#g-label', root).onchange = (e) => update('group_set', { index: sel.index, label: e.target.value });
  const slotSel = $('#g-slot', root);
  if (slotSel) slotSel.onchange = (e) => update('group_set', { index: sel.index, slot: e.target.value });
  root.querySelectorAll('[data-gset]').forEach((box) => {
    box.onchange = () => {
      const sets = [1, 2, 3].map((n) => root.querySelector(`[data-gset="${n}"]`)?.checked ?? sel.sets[n - 1]);
      if (!sets.some(Boolean)) { box.checked = true; return; } // PoB2 keeps at least one set on
      update('group_set', { index: sel.index, sets });
    };
  });
  $('#g-enabled', root).onchange = (e) => update('group_set', { index: sel.index, enabled: e.target.checked });
  $('#g-fulldps', root).onchange = (e) => update('group_set', { index: sel.index, includeInFullDPS: e.target.checked });
  root.querySelectorAll('[data-gem]').forEach((tr) => {
    const gem = Number(tr.dataset.gem);
    const art = tr.firstElementChild; // PoB2's own gem tooltip on the gem art
    art.onmouseenter = () => showTip(art, () => engine.call('gem_tooltip', { group: sel.index, gem }));
    art.onmouseleave = hideTip;
    tr.querySelector('.g-name').onchange = (e) => update('gem_set', { group: sel.index, gem, ...gemPick(e.target.value) });
    tr.querySelector('.g-level').onchange = (e) => update('gem_set', { group: sel.index, gem, level: Number(e.target.value) });
    tr.querySelector('.g-quality').onchange = (e) => update('gem_set', { group: sel.index, gem, quality: Number(e.target.value) });
    tr.querySelector('.g-enabled').onchange = (e) => update('gem_set', { group: sel.index, gem, enabled: e.target.checked });
  });
  const nw = $('.g-new', root);
  nw.onchange = () => { if (nw.value.trim()) update('gem_set', { group: sel.index, ...gemPick(nw.value) }).then(() => $('.g-new', root)?.focus()); };
}

// ---------------------------------------------------------------- items
// PoB2 item.type values (Data/Bases)
const ITEM_TYPES = ['', 'One Hand Sword', 'Two Hand Sword', 'One Hand Axe', 'Two Hand Axe', 'One Hand Mace', 'Two Hand Mace', 'Spear', 'Flail', 'Sceptre', 'Staff', 'Wand', 'Bow', 'Crossbow', 'Quiver', 'Claw', 'Dagger', 'Talisman', 'Focus', 'Shield', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring', 'Belt', 'Jewel', 'Charm', 'Flask'];

// Equipment as the game's inventory shows it (after PoB Redux's equipment panel, MIT): weapons at the sides, helmet,
// amulet, body armour and rings in the middle, gloves, belt and boots below, then flasks and charms. Grid cells:
// [slot, column, row, width, height]; the weapon cells show the active weapon set.
const DOLL = [
  ['Weapon 1', 1, 1, 2, 4], ['Helmet', 4, 1, 2, 2], ['Amulet', 6, 2, 1, 1], ['Weapon 2', 7, 1, 2, 4],
  ['Ring 1', 3, 4, 1, 1], ['Body Armour', 4, 3, 2, 3], ['Ring 2', 6, 4, 1, 1],
  ['Gloves', 1, 5, 2, 2], ['Belt', 4, 6, 2, 1], ['Boots', 7, 5, 2, 2],
];
const DOLL_BELT = ['Flask 1', 'Charm 1', 'Charm 2', 'Charm 3', 'Flask 2'];
function dollHTML(slots, byId) {
  const at = new Map(slots.map((s) => [s.name, s]));
  // the weapon cells follow the active set: "Weapon 1 Swap" while the second set is in use, "Weapon 1 Set 3" for the third
  const pick = (name) => (/^Weapon [12]$/.test(name) && [' Swap', ' Set 3'].map((x) => at.get(name + x)).find((s) => s?.shown)) || at.get(name);
  const cell = (name, style) => {
    const s = pick(name);
    if (!s) return '';
    const it = byId.get(s.itemId);
    const label = slotPt(s.name);
    return `<button type="button" class="doll-cell ${it ? 'r-' + it.rarity.toLowerCase() : 'empty'}${s.shown ? '' : ' off'}" style="${style}" ${it ? `data-show="${it.id}" data-tipid="${it.id}"` : `data-doll="${esc(s.name)}"`}
      title="${esc(it ? '' : label)}" aria-label="${esc(label + (it ? ': ' + it.name.split(',')[0] : ''))}">${it ? itemArt(it, 'doll-art') : `<span class="doll-empty">${esc(label)}</span>`}</button>`;
  };
  return `<div class="it-doll">${DOLL.map(([n, c, r, w, h]) => cell(n, `grid-column:${c} / span ${w};grid-row:${r} / span ${h}`)).join('')}</div>
    <div class="it-doll-belt">${DOLL_BELT.map((n) => cell(n, '')).join('')}</div>`;
}

export async function renderItems(root) {
  let edState;
  try { [st.items, edState] = await Promise.all([engine.call('items'), engine.call('editor_state'), iconsReady]); } catch (e) { fail(e); return; }
  itemsRoot = root;
  const { slots, items } = st.items;
  const byId = new Map(items.map((i) => [i.id, i]));
  // every weapon set stays listed (the inactive ones dimmed) so their weapons are seen and can be equipped.
  // PoB2 0.25 adds set III ("Weapon 1 Set 3") with "Gain an additional Weapon Set"; weaponSet is the active one (1-3)
  const WEAPON = /^Weapon [12]( Swap| Set 3)?$/;
  const setOf = (name) => (/ Swap$/.test(name) ? 2 : / Set 3$/.test(name) ? 3 : 1);
  const gear = slots.filter((s) => !s.jewelNode && (s.shown || (WEAPON.test(s.name) && setOf(s.name) <= (st.items.weaponSetCount || 2))));
  const active = st.items.weaponSet || (st.items.useSecondWeaponSet ? 2 : 1);
  const inSet = (n) => slots.filter((s) => WEAPON.test(s.name) && setOf(s.name) === n && s.itemId).length;
  const roman = (n) => 'I'.repeat(n);
  const setBtn = (n) => `<button type="button" role="radio" aria-checked="${active === n}" data-wset="${n}" title="${esc(t('v.it.setTitle', { n: roman(n), k: inSet(n) }))}">${roman(n)}<span>${inSet(n)}</span></button>`;
  const setBtns = Array.from({ length: Math.max(2, st.items.weaponSetCount || 2) }, (_, i) => setBtn(i + 1)).join('');
  const jewels = slots.filter((s) => s.jewelNode && s.allocated);
  const slotRow = (s) => {
    const it = byId.get(s.itemId);
    return `<div class="slot-row ${it ? 'r-' + it.rarity.toLowerCase() : 'empty'}${s.shown ? '' : ' off'}">${itemArt(it, 'slot-art')}
      <span class="slot-name" title="${esc(slotPt(SLOT_PT[s.name] ? s.name : s.label || s.name))}">${esc(slotPt(SLOT_PT[s.name] ? s.name : s.label || s.name))}</span>
      <select data-slot="${esc(s.name)}" aria-label="${esc(slotPt(s.name))}"><option value="0">—</option>${s.options.map((id) => `<option value="${id}" ${id === s.itemId ? 'selected' : ''}>${esc(byId.get(id)?.name.split(',')[0] || id)}</option>`).join('')}</select>
      ${it ? `<button type="button" class="icon-btn sm" data-show="${it.id}" aria-label="${t('v.it.view')}">${ctx.icon('eye', 14)}</button>` : ''}</div>`;
  };
  root.innerHTML = `
    <div class="ev-head"><div><span class="eyebrow">${t('v.it.eyebrow')}</span><h2>${t('nav.items')}</h2></div>
      <div class="row">        <button type="button" class="btn sm" data-it="trade" title="${t('v.it.tradeTitle')}">Trade</button>
        <button type="button" class="btn sm" data-it="craft-text">${t('v.it.fromText')}</button>
        <button type="button" class="btn primary sm" data-it="craft">${ctx.icon('plus')}${t('v.it.craft')}</button></div></div>
    <div class="it-layout">
      <section class="panel it-slots"><div class="it-doll-head"><h3>${t('v.it.equipment')}</h3><div class="seg" role="radiogroup" aria-label="${esc(t('v.it.sets'))}">${setBtns}</div></div>${dollHTML(slots, byId)}<h3>Slots</h3>${gear.map(slotRow).join('')}
        ${jewels.length ? `<h3>${t('v.it.treeJewels')}</h3>${jewels.map(slotRow).join('')}` : ''}</section>
      ${edState.open || edState.popup ? '<section class="panel it-editor" id="it-editor"></section>' : `<section class="panel it-view"><h3>Item</h3><div id="item-tip">${st.selItem ? '' : `<p class="muted">${t('v.it.pick')}</p>`}</div>
        <div id="item-actions"></div></section>
      <section class="panel it-add">
        <h3>${t('v.it.add')}</h3>
        <textarea id="item-raw" rows="7" placeholder="${t('v.it.rawPh')}"></textarea>
        <div class="row"><button type="button" class="btn primary sm" data-it="paste">${t('v.add')}</button><button type="button" class="btn sm" data-it="preview">${t('v.it.preview')}</button></div>
        <h3>${t('v.it.db')}</h3>
        <div class="row"><input id="db-q" type="search" placeholder="${t('v.it.dbPh')}" value="${esc(st.dbQuery)}">
          <select id="db-type">${ITEM_TYPES.map((ty) => `<option value="${ty}" ${ty === st.dbType ? 'selected' : ''}>${ty || t('v.all')}</option>`).join('')}</select></div>
        <ul id="db-list" class="db-list"><li class="muted">${t('v.typeToSearch')}</li></ul>
        <h3>${t('v.it.all')} <small class="num">${items.length}</small></h3>
        <ul class="db-list all">${items.map((i) => `<li><button type="button" class="r-${i.rarity.toLowerCase()}" data-show="${i.id}">${itemArt(i, 'list-art')}${esc(i.name.split(',')[0])}<small>${esc(i.base || i.type || '')}</small></button></li>`).join('')}</ul>
      </section>`}
    </div>`;
  bindItems(root);
  if (edState.open || edState.popup) { renderEditor(edState); return; }
  if (st.selItem) showItem(root, st.selItem);
  if (st.dbQuery || st.dbType) searchDB(root);
}

async function showItem(root, id) {
  st.selItem = id;
  const tip = $('#item-tip', root);
  const it = st.items?.items.find((i) => i.id === id);
  try { tip.innerHTML = (it && itemIcon(it) ? `<div class="item-hero">${itemArt(it, 'hero-art')}</div>` : '') + tooltipHTML(await engine.call('item_tooltip', { id })); } catch (e) { tip.textContent = String(e); }
  const runes = (it?.runes || []).filter((r) => r !== 'None');
  if (runes.length) tip.insertAdjacentHTML('beforeend', `<p class="muted it-runes">${t('v.it.runes', { list: runes.map(esc).join(' · ') })}</p>`);
  $('#item-actions', root).innerHTML = `<button type="button" class="btn sm" data-it="edit">${t('v.it.edit')}</button><button type="button" class="btn sm danger-ghost" data-it="delete">${t('v.it.delete')}</button>`;
}

let dbTimer;
async function searchDB(root) {
  const list = $('#db-list', root);
  if (!st.dbQuery && !st.dbType) { list.innerHTML = `<li class="muted">${t('v.typeToSearch')}</li>`; return; }
  const r = await engine.call('item_db', { q: st.dbQuery, type: st.dbType || undefined, limit: 60 });
  list.innerHTML = r.items.map((i) => `<li><button type="button" class="r-unique" data-unique="${esc(i.name)}">${itemArt({ rarity: 'UNIQUE', name: i.name, base: i.base }, 'list-art')}${esc(i.name.split(',')[0])}<small>${esc(i.base || '')} · ${t('v.it.req', { n: i.req })}</small></button></li>`).join('')
    + (r.total > r.items.length ? `<li class="muted">${t('v.it.more', { n: r.total - r.items.length })}</li>` : '') || `<li class="muted">${t('v.nothing')}</li>`;
}

function bindItems(root) {
  const after = async () => { ctx.onChanged('items'); await renderItems(root); };
  root.onchange = async (e) => {
    const s = e.target.closest('[data-slot]');
    if (s) { try { await engine.call('item_equip', { slot: s.dataset.slot, id: Number(s.value) }); } catch (er) { fail(er); } after(); }
    if (e.target.id === 'db-type') { st.dbType = e.target.value; searchDB(root); }
  };
  const q = $('#db-q', root);
  if (q) q.oninput = (e) => { st.dbQuery = e.target.value.trim(); clearTimeout(dbTimer); dbTimer = setTimeout(() => searchDB(root), 180); };
  // PoB's tooltip of the equipped item beside its cell in the equipment panel
  root.onmouseover = (e) => {
    const c = e.target.closest('[data-tipid]');
    if (c && !c.contains(e.relatedTarget)) showTip(c, () => engine.call('item_tooltip', { id: Number(c.dataset.tipid) }));
  };
  root.onmouseout = (e) => { const c = e.target.closest('[data-tipid]'); if (c && !c.contains(e.relatedTarget)) hideTip(); };
  root.onclick = async (e) => {
    const wset = e.target.closest('[data-wset]');
    if (wset) {
      if (wset.getAttribute('aria-checked') !== 'true') { try { await engine.call('weapon_swap', { set: Number(wset.dataset.wset) }); } catch (er) { fail(er); } after(); }
      return;
    }
    const empty = e.target.closest('[data-doll]');
    if (empty) { const sel = root.querySelector(`select[data-slot="${CSS.escape(empty.dataset.doll)}"]`); sel?.scrollIntoView({ block: 'center' }); sel?.focus(); return; }
    const show = e.target.closest('[data-show]');
    if (show) hideTip();
    if (show) { showItem(root, Number(show.dataset.show)); return; }
    const uq = e.target.closest('[data-unique]');
    if (uq) {
      const tip = $('#item-tip', root);
      tip.innerHTML = tooltipHTML(await engine.call('item_tooltip', { unique: uq.dataset.unique }));
      $('#item-actions', root).innerHTML = `<button type="button" class="btn primary sm" data-it="add-unique" data-name="${esc(uq.dataset.unique)}">${t('v.it.addToBuild')}</button>`;
      return;
    }
    const act = e.target.closest('[data-it]');
    if (!act) return;
    try {
      if (act.dataset.it === 'trade') return openPobPopup('trade_open');
      if (act.dataset.it === 'craft') return edCall('editor_craft');
      if (act.dataset.it === 'craft-text') return edCall('editor_text');
      if (act.dataset.it === 'edit' && st.selItem) return edCall('editor_open', { id: st.selItem });
      if (act.dataset.it === 'paste') {
        const raw = $('#item-raw', root).value.trim();
        if (!raw) return;
        const r = await engine.call('item_add', { raw });
        st.selItem = r.id; ctx.toast(t('v.it.added')); after();
      } else if (act.dataset.it === 'preview') {
        $('#item-tip', root).innerHTML = tooltipHTML(await engine.call('item_tooltip', { raw: $('#item-raw', root).value }));
      } else if (act.dataset.it === 'add-unique') {
        const r = await engine.call('item_db_add', { name: act.dataset.name });
        st.selItem = r.id; ctx.toast(t('v.it.uniqueAdded')); after();
      } else if (act.dataset.it === 'delete' && st.selItem && confirm(t('v.it.deleteConfirm'))) {
        await engine.call('item_delete', { id: st.selItem }); st.selItem = null; after();
      }
    } catch (er) { fail(er); }
  };
}

// ---------------------------------------------------------------- item editor
// PoB's own display-item controls (craft popup, affixes and rolls, influence, quality, catalyst, sockets,
// enchant/anoint/corrupt/implicit/custom-mod popups), serialised by the engine and rendered generically.
let itemsRoot, edState;
const ED_PT = {
  'Add to build': 'Adicionar ao build', Save: 'Salvar', 'Edit...': 'Editar texto…', Cancel: 'Cancelar', Create: 'Criar',
  'Anoint...': 'Ungir…', 'Anoint 2...': 'Ungir 2…', 'Corrupt...': 'Corromper…', 'Add Implicit...': 'Adicionar implícito…',
  'Add modifier...': 'Adicionar modificador…', 'Add Crucible mod...': 'Mod de Crucible…', 'Change Enchantment...': 'Encantamento…',
  'Change Enchantment 2...': 'Encantamento 2…', 'Buy similar': 'Comprar similar', 'Manage Spectres...': 'Gerenciar spectres…', 'Prefix:': 'Prefixo', 'Suffix:': 'Sufixo', 'Explicit:': 'Explícito', 'Roll:': 'Rolagem',
  'Modifier sorting:': 'Ordenar mods por', 'Rarity:': 'Raridade', 'Type:': 'Tipo', 'Base:': 'Base', 'Remove': 'Remover',
  'Sort by:': 'Ordenar por', 'Source:': 'Origem', 'Implicit #1:': 'Implícito 1', 'Implicit #2:': 'Implícito 2', 'Added Passives:': 'Passivas', 'Quality:': 'Qualidade', Add: 'Adicionar', 'Crafted:': 'Bench:', 'Modifier:': 'Modificador', Corrupted: 'Corromper', 'Notable:': 'Notável', 'Search:': 'Buscar', 'Enchant:': 'Encantamento', 'Influence': 'Influência', 'Catalyst': 'Catalisador', None: 'Nenhum',
};
const edText = (runs) => {
  const tr = runs?.length === 1 && ptLabel(ED_PT, runs[0][0].trim());
  return tr ? esc(tr) : runsHTML(runs);
};
const plain = (runs) => (runs || []).map((r) => r[0]).join('');

function sliderText(c) {
  const text = (c.lines || []).filter((l) => !l.sep).map((l) => plain(l.runs));
  const tier = text.find((t) => t.startsWith('Affix:'));
  return text.length ? `${text[0]}${tier ? ` · ${tier.replace(/^Affix: /, '')}` : ''}` : `${Math.round(c.val * 100)}%`;
}

function ctlHTML(c, pop, scope) {
  const a = `data-ed="${esc(c.name)}" data-k="${c.kind}"${pop ? ' data-pop="1"' : ''}${scope ? ` data-scope="${scope}"` : ''}${c.tip ? ` title="${esc(c.tip)}"` : ''}${c.enabled ? '' : ' disabled'}`;
  switch (c.kind) {
    case 'label': return `<span class="ed-label">${edText(c.label)}</span>`;
    case 'button': return `<button type="button" class="btn sm" ${a}>${edText(c.label)}</button>`;
    case 'check': return `<label class="chk"><input type="checkbox" ${a} ${c.state ? 'checked' : ''}>${edText(c.label)}</label>`;
    case 'edit': return c.h >= 60 ? `<textarea ${a} rows="16" spellcheck="false">${esc(c.text)}</textarea>`
      : `<input ${a} value="${esc(c.text)}" placeholder="${esc(c.placeholder || '')}" style="width:${Math.max(70, Math.min(c.w, 360))}px">`;
    case 'slider': return `<span class="ed-slider"><input type="range" ${a} min="0" max="1" step="0.001" value="${c.val}"><small>${esc(sliderText(c))}</small></span>`;
    case 'drop': return `<button type="button" class="ed-drop" ${a} style="flex:1 1 ${Math.min(c.w + 30, 180)}px;max-width:${Math.max(70, Math.min(c.w + 30, 460))}px"><span>${runsHTML(c.options[c.sel - 1])}</span>${c.details?.[c.sel - 1] ? `<small class="dd-detail">${runsHTML(c.details[c.sel - 1])}</small>` : ''}<i aria-hidden="true">▾</i></button>`;
    case 'list': return `<ul class="ed-list" ${a}>${c.rows.map((r, i) => `<li><button type="button" data-i="${i + 1}" class="${i + 1 === c.sel ? 'on' : ''}${c.cells ? ' cols' : ''}"><span>${runsHTML(r)}</span>${(c.cells?.[i] || []).map((x) => `<span class="cell">${runsHTML(x)}</span>`).join('')}</button></li>`).join('')}</ul>`;
  }
  return '';
}

// PoB lays controls out in pixels; group them into rows by their y position.
function formHTML(controls, pop, scope) {
  const rows = [];
  for (const c of controls) {
    const last = rows[rows.length - 1];
    if (last && c.y - last.y < 12) last.items.push(c); else rows.push({ y: c.y, items: [c] });
  }
  return rows.map((r) => `<div class="ed-row">${r.items.sort((p, q) => p.x - q.x).map((c) => ctlHTML(c, pop, scope)).join('')}</div>`).join('');
}

async function edCall(method, args) {
  try { edState = await engine.call(method, args); } catch (e) { fail(e); return; }
  // PoB's "Buy similar" builds a trade URL and copies it (Copy/OpenURL are handed over by the engine)
  if (edState.clipboard) navigator.clipboard.writeText(edState.clipboard).then(() => ctx.toast(edState.openUrl ? t('v.tradeUrl') : t('v.copied')), () => {});
  if (!edState.open && !edState.popup) { ctx.onChanged('items'); return renderItems(itemsRoot); }
  if (!$('#it-editor', itemsRoot)) return renderItems(itemsRoot);
  renderEditor(edState);
}

function renderEditor(s) {
  edState = s;
  const box = $('#it-editor', itemsRoot);
  const focus = document.activeElement?.dataset?.ed;
  const focusVal = focus && 'value' in document.activeElement && document.activeElement.type !== 'range' ? document.activeElement.value : null;
  closeMenu();
  box.innerHTML = s.open ? `
    <div class="ed-grid">
      <div class="ed-form"><h3>${s.inBuild ? t('v.ed.edit') : t('v.ed.new')}</h3>${formHTML(s.controls)}</div>
      <div class="ed-tip">${tooltipHTML(s.tooltip)}</div>
    </div>` : `<div class="empty-state"><h2>${t('v.it.craft')}</h2><p>${t('v.ed.pick')}</p></div>`;
  itemsRoot.querySelector('.ed-modal')?.remove();
  if (s.popup) {
    itemsRoot.insertAdjacentHTML('beforeend', `
      <div class="ed-modal" role="dialog" aria-modal="true" aria-label="${esc(s.popup.title)}"><div class="ed-modal-card" style="width:min(${Math.max(s.popup.w + 60, 420)}px, 94vw)">
        <header><h3>${esc(s.popup.title)}</h3><button type="button" class="icon-btn sm" data-ed-close aria-label="${t('common.close')}">×</button></header>
        <div class="ed-form">${formHTML(s.popup.controls, true)}</div></div></div>`);
  }
  if (focus) {
    const el = itemsRoot.querySelector(`[data-ed="${CSS.escape(focus)}"]`);
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
      if (focusVal != null) el.value = focusVal;
      el.focus(); if (el.type !== 'range') el.setSelectionRange?.(el.value.length, el.value.length);
    }
  }
  bindEditor();
}

const ctlOf = (el) => ({ name: el.dataset.ed, popup: !!el.dataset.pop, scope: el.dataset.scope });
let tipTimer, editTimer;

function hoverTip(el, args, anchor) { showTip(anchor, () => engine.call('editor_tip', { ...ctlOf(el), ...args })); }
// PoB tooltip lines from fetch(), floated beside anchor
function showTip(anchor, fetch) {
  clearTimeout(tipTimer);
  tipTimer = setTimeout(async () => {
    let lines;
    try { lines = await fetch(); } catch { return; }
    let tip = $('#ed-hover');
    if (!lines?.length) { tip?.remove(); return; }
    if (!tip) { tip = document.createElement('div'); tip.id = 'ed-hover'; document.body.append(tip); }
    tip.innerHTML = tooltipHTML(lines);
    const r = anchor.getBoundingClientRect();
    const left = r.right + 12 + 380 < innerWidth ? r.right + 12 : Math.max(8, r.left - 392);
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(8, Math.min(r.top, innerHeight - tip.offsetHeight - 8))}px`;
  }, 140);
}
function hideTip() { clearTimeout(tipTimer); $('#ed-hover')?.remove(); }

function closeMenu() { $('#ed-menu')?.remove(); hideTip(); }

// controls: the serialised controls the button came from; pick(index) applies the choice.
function openMenu(btn, controls = [...(edState.controls || []), ...(edState.popup?.controls || [])],
  pick = (i) => edCall('editor_set', { ...ctlOf(btn), index: i })) {
  closeMenu();
  const c = controls.find((x) => x.name === btn.dataset.ed && x.kind === 'drop');
  if (!c) return;
  const menu = document.createElement('div');
  menu.id = 'ed-menu';
  menu.setAttribute('role', 'listbox');
  menu.innerHTML = `${c.options.length > 12 ? `<input type="search" placeholder="${t('v.filterPh')}" aria-label="${t('v.filterOpts')}">` : ''}
    <ul>${c.options.map((o, i) => `<li><button type="button" role="option" data-i="${i + 1}" class="${i + 1 === c.sel ? 'on' : ''}${c.details ? ' cols' : ''}" aria-selected="${i + 1 === c.sel}"><span>${runsHTML(o)}</span>${c.details?.[i] ? `<span class="cell">${runsHTML(c.details[i])}</span>` : ''}</button></li>`).join('')}</ul>`;
  document.body.append(menu);
  const r = btn.getBoundingClientRect();
  menu.style.minWidth = `${r.width}px`;
  menu.style.left = `${Math.min(r.left, innerWidth - menu.offsetWidth - 8)}px`;
  const below = innerHeight - r.bottom - 12;
  menu.style.maxHeight = `${Math.max(below, r.top - 12) - 4}px`;
  menu.style.top = below > 260 || below > r.top ? `${r.bottom + 4}px` : `${Math.max(8, r.top - menu.offsetHeight - 4)}px`;
  const filter = menu.querySelector('input');
  filter?.focus();
  menu.querySelector('.on')?.scrollIntoView({ block: 'center' });
  if (filter) filter.oninput = () => {
    const q = filter.value.toLowerCase();
    menu.querySelectorAll('li').forEach((li) => { li.hidden = q && !li.textContent.toLowerCase().includes(q); });
  };
  menu.onmouseover = (e) => { const o = e.target.closest('[data-i]'); if (o) hoverTip(btn, { index: Number(o.dataset.i) }, menu); };
  menu.onclick = (e) => {
    const o = e.target.closest('[data-i]');
    if (!o) return;
    closeMenu();
    pick(Number(o.dataset.i));
  };
}

// ---------------------------------------------------------------- skill selectors (PoB sidebar + Calcs "View Skill Details")
// Group, active skill, part, stages, mines, minion, minion skill and (Calcs) minion stats/calc mode, as PoB shows them.
const SKILL_PT = {
  'Socket Group': 'Grupo', 'Active Skill': 'Skill ativa', 'Skill Part': 'Parte', 'Skill Stages': 'Estágios', 'Active Mines': 'Minas ativas',
  Minion: 'Minion', Spectres: 'Spectres', 'Spectre Library': 'Spectres', 'Minion Skill': 'Skill do minion', 'Show Minion Stats': 'Stats do minion', 'Calculation Mode': 'Modo de cálculo',
};

export async function renderSkillSelect(root, scope, onChanged) {
  let sel;
  try { sel = await engine.call('skill_select', { scope }); } catch (e) { root.innerHTML = ''; return; }
  const draw = (s) => {
    const controls = s.rows.map((r) => r.control);
    root.innerHTML = s.rows.length ? s.rows.map((r) => `<label class="sk-sel"><span>${esc(ptLabel(SKILL_PT, r.label) || r.label)}</span>${ctlHTML(r.control, false, scope)}</label>`).join('')
      : `<p class="muted">${t('v.sk.noSkill')}</p>`;
    const apply = async (args) => {
      try { draw(await engine.call('editor_set', args)); } catch (e) { fail(e); return; }
      onChanged();
    };
    root.onclick = (e) => {
      const b = e.target.closest('[data-k="button"]');
      if (b) { e.preventDefault(); apply({ ...ctlOf(b), click: true }); return; } // e.g. Manage Spectres… opens PoB's popup
      const t = e.target.closest('[data-k="drop"]');
      if (!t) return;
      e.preventDefault();
      $('#ed-menu') ? closeMenu() : openMenu(t, controls, (i) => apply({ ...ctlOf(t), index: i }));
    };
    root.onchange = (e) => {
      const t = e.target.closest('[data-ed]');
      if (t?.dataset.k === 'check') apply({ ...ctlOf(t), state: t.checked });
      if (t?.dataset.k === 'edit') apply({ ...ctlOf(t), text: t.value });
    };
    showPopup(s, scope, (next) => { draw(next); if (!next.popup) onChanged(); });
  };
  draw(sel);
}

// A PoB popup opened from a non-modal place (sidebar/Calcs skill selectors): PoB's controls in a modal.
// onState receives whatever editor_set returns for this scope (it carries .popup while PoB keeps it open).
let popTimer, popPoll;
// Open a PoB popup through an engine method that returns { popup } (e.g. timeless_open).
export async function openPobPopup(method, args) {
  const run = (s) => { showPopup(s, 'build', run); if (!s.popup) ctx.onSets(); };
  try { run(await engine.call(method, args)); } catch (e) { fail(e); }
}

function showPopup(state, scope, onState) {
  if (state.clipboard) {
    navigator.clipboard.writeText(state.clipboard).then(() => ctx.toast(state.openUrl ? t('v.tradeUrl') : t('v.copied')), () => {});
  }
  const old = document.querySelector('.ed-modal.global');
  const focus = old?.contains(document.activeElement) ? document.activeElement.dataset.ed : null;
  const focusVal = focus && 'value' in document.activeElement ? document.activeElement.value : null;
  old?.remove();
  const p = state.popup;
  if (!p) return;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="ed-modal global" role="dialog" aria-modal="true" aria-label="${esc(p.title)}"><div class="ed-modal-card" style="width:min(${Math.max(p.w + 60, 420)}px, 94vw)">
      <header><h3>${esc(p.title)}</h3><button type="button" class="icon-btn sm" data-pop-close aria-label="${t('common.close')}">×</button></header>
      <div class="pop-abs surf" style="width:${p.w}px;height:${p.h}px">${(p.draw || []).map((d) => d.t === 'r'
        ? `<i class="sr" style="left:${d.x}px;top:${d.y}px;width:${d.w}px;height:${d.h}px;background:${d.c}"></i>`
        : `<span class="ss${d.f === 'FIXED' ? ' mono' : ''}" style="left:${d.x}px;top:${d.y}px;font-size:${Math.round(d.h * 0.8)}px;line-height:${d.h}px;transform:${{ r: 'translateX(-100%)', c: 'translateX(-50%)', l: 'none' }[d.m]}">${runsHTML(d.r)}</span>`).join('')}${p.controls.map((c) => `<div class="sc k-${c.kind}" style="${c.kind === 'check' ? `left:${c.x + c.w}px;transform:translateX(-100%);` : c.kind === 'label' && c.x < 0 ? `left:${c.x + c.w / 2}px;transform:translateX(-50%);` /* text estimated wider than the popup: a centred banner */ : `left:${c.x}px;`}top:${c.y}px;${c.kind === 'label' || c.kind === 'check' ? '' : `width:${c.w}px;`}${c.kind === 'list' || (c.kind === 'edit' && c.h >= 60) ? `height:${c.h}px;` : ''}">${ctlHTML(c, true, scope)}</div>`).join('')}</div></div></div>`);
  const m = document.querySelector('.ed-modal.global');
  if (focus) {
    const el = m.querySelector(`[data-ed="${CSS.escape(focus)}"]`);
    if (el && focusVal != null && el.dataset.k === 'edit') el.value = focusVal;
    el?.focus(); el?.setSelectionRange?.(el.value.length, el.value.length);
  }
  let busy = false;
  const set = async (args) => {
    if (busy) return; // one action at a time: a second click could target a popup PoB already closed
    busy = true; hideTip();
    try { onState(await engine.call('editor_set', args)); } catch (e) { fail(e); } finally { busy = false; }
  };
  const close = async () => { m.remove(); await engine.call('editor_popup_close'); onState(await engine.call('skill_select', { scope })); };
  m.onclick = (e) => {
    if (e.target === m || e.target.closest('[data-pop-close]')) return close();
    const t = e.target.closest('[data-ed]');
    if (!t || t.disabled) return;
    if (t.dataset.k === 'button') set({ ...ctlOf(t), click: true });
    if (t.dataset.k === 'drop') { $('#ed-menu') ? closeMenu() : openMenu(t, p.controls, (i) => set({ ...ctlOf(t), index: i })); }
    if (t.dataset.k === 'list') { const o = e.target.closest('[data-i]'); if (o) set({ ...ctlOf(t), index: Number(o.dataset.i) }); }
  };
  // wheel over a self-drawn PoB list (Similar Builds): scroll it in PoB
  if (p.scroll?.length) m.onwheel = (e) => {
    if (e.target.closest('.ed-list, textarea')) return;
    e.preventDefault();
    set({ name: p.scroll[0], popup: true, scope, scroll: e.deltaY > 0 ? 1 : -1 });
  };
  m.ondblclick = (e) => {
    const t = e.target.closest('[data-k="list"]');
    const o = e.target.closest('[data-i]');
    if (t && o) set({ ...ctlOf(t), index: Number(o.dataset.i), activate: true });
  };
  m.onchange = (e) => { const t = e.target.closest('[data-ed]'); if (t?.dataset.k === 'check') set({ ...ctlOf(t), state: t.checked }); };
  m.oninput = (e) => {
    const t = e.target;
    if (t.dataset.k !== 'edit') return;
    clearTimeout(popTimer);
    popTimer = setTimeout(() => set({ ...ctlOf(t), text: t.value }), 250);
  };
  m.onmouseover = (e) => {
    const t = e.target.closest('[data-k="list"]');
    const o = e.target.closest('[data-i]');
    if (t && o) hoverTip(t, { index: Number(o.dataset.i) }, o);
  };
  m.onmouseout = (e) => { if (!e.relatedTarget?.closest?.('[data-k="list"]')) hideTip(); };
  // PoB keeps working while some popups are open (Trader searches, rate-limit countdowns): poll it.
  clearTimeout(popPoll);
  const shown = JSON.stringify(p);
  const tick = async () => {
    if (!document.body.contains(m)) return;
    if (busy || m.contains(document.activeElement) && document.activeElement.dataset.k === 'edit') { popPoll = setTimeout(tick, 1000); return; }
    let next;
    try { next = await engine.call('popup_tick', { scope }); } catch { return; }
    if (!document.body.contains(m)) return;
    if (next.clipboard || JSON.stringify(next.popup) !== shown) onState(next); else popPoll = setTimeout(tick, 400);
  };
  popPoll = setTimeout(tick, 400);
}

document.addEventListener('pointerdown', (e) => {
  if ($('#ed-menu') && !e.target.closest('#ed-menu, .ed-drop')) closeMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('#ed-menu')) { closeMenu(); e.stopPropagation(); } else if (itemsRoot?.querySelector('.ed-modal')) edCall('editor_popup_close');
}, true);

function bindEditor() {
  for (const el of [$('#it-editor', itemsRoot), itemsRoot.querySelector('.ed-modal')]) {
    if (!el) continue;
    el.onclick = (e) => {
      if (e.target.closest('[data-ed-close]')) return edCall('editor_popup_close');
      if (e.target === el && el.classList.contains('ed-modal')) return edCall('editor_popup_close');
      const t = e.target.closest('[data-ed]');
      if (!t || t.disabled) return;
      if (t.dataset.k === 'button') { hideTip(); edCall('editor_set', { ...ctlOf(t), click: true }); }
      if (t.dataset.k === 'drop') { $('#ed-menu') ? closeMenu() : openMenu(t); }
      if (t.dataset.k === 'list') { const o = e.target.closest('[data-i]'); if (o) edCall('editor_set', { ...ctlOf(t), index: Number(o.dataset.i) }); }
    };
    el.ondblclick = (e) => {
      const t = e.target.closest('[data-k="list"]');
      const o = e.target.closest('[data-i]');
      if (t && o) edCall('editor_set', { ...ctlOf(t), index: Number(o.dataset.i), activate: true });
    };
    el.onchange = (e) => {
      const t = e.target.closest('[data-ed]');
      if (!t) return;
      if (t.dataset.k === 'check') edCall('editor_set', { ...ctlOf(t), state: t.checked });
      if (t.dataset.k === 'slider') edCall('editor_set', { ...ctlOf(t), val: Number(t.value) });
      if (t.tagName === 'TEXTAREA') edCall('editor_set', { ...ctlOf(t), text: t.value });
    };
    // single-line edits (quality, popup search filters) update as you type, like PoB
    el.oninput = (e) => {
      const t = e.target;
      if (t.dataset.k === 'slider') { const s = t.nextElementSibling; if (s) s.textContent = `${Math.round(t.value * 100)}%`; return; }
      if (t.dataset.k !== 'edit' || t.tagName === 'TEXTAREA') return;
      clearTimeout(editTimer);
      editTimer = setTimeout(() => edCall('editor_set', { ...ctlOf(t), text: t.value }), 300);
    };
    el.onmouseover = (e) => {
      const t = e.target.closest('[data-ed]');
      if (!t) return;
      if (t.dataset.k === 'list') { const o = e.target.closest('[data-i]'); if (o) hoverTip(t, { index: Number(o.dataset.i) }, o); }
      else if (t.dataset.k === 'button' && t.dataset.pop) hoverTip(t, {}, t);
      else if (t.dataset.k === 'slider') hoverTip(t, {}, t);
    };
    el.onmouseout = (e) => { if (!e.relatedTarget?.closest?.('[data-ed]')) hideTip(); };
  }
}

// ---------------------------------------------------------------- surfaces: PoB's Party and Compare tabs
// The engine runs the tab's own Draw and returns what it drew (text, rectangles) plus the controls it laid out,
// all in PoB pixels. Here they are placed 1:1 and the controls stay live (same bridge as the item editor).
// eyebrow, title, hint keys: v.surf.<scope>.eyebrow / .title / .hint
const SURF_PT = {
  'Import...': 'Importar…', 'Re-import Current': 'Reimportar atual', Remove: 'Remover', 'Compare with:': 'Comparar com:', 'Tree set:': 'Árvore:',
  'Skill set:': 'Skills:', 'Item set:': 'Itens:', 'Config set:': 'Config:', 'Skill:': 'Skill:', Summary: 'Resumo', Skills: 'Skills', Items: 'Itens',
  Calcs: 'Cálculos', Config: 'Config', Import: 'Importar', Clear: 'Limpar', Append: 'Somar', 'Show Advanced Info': 'Avançado',
  'Disable Party Effects': 'Desativar efeitos', 'Rebuild All': 'Reaplicar tudo', Auras: 'Auras', 'Warcry Skills': 'Warcries', 'Link Skills': 'Links',
  Curses: 'Curses', 'Party Member Stats': 'Stats do membro', 'Enemy Conditions': 'Condições do inimigo', 'Enemy Modifiers': 'Modificadores do inimigo',
  'Enter a build code/URL below:': 'Código da build do colega:', 'Copy tree': 'Copiar árvore', 'Expanded mode': 'Modo expandido',
  'Show only differences': 'Só diferenças', 'Overlay comparison': 'Sobrepor', 'Authorize with Path of Exile': 'Entrar com a conta Path of Exile', 'Logout': 'Sair', 'Logout from Path of Exile API': 'Sair da conta',
  'Start': 'Buscar', 'Passive Tree and Jewels': 'Árvore e joias', 'Items and Skills': 'Itens e skills',
  'Delete jewels': 'Apagar joias', 'Delete skills': 'Apagar skills', 'Delete equipment': 'Apagar equipamento', 'Ignore weapon swap': 'Ignorar troca de arma', 'Done': 'Concluir',
};
let surfTimer, surfBusyTimer;

export async function renderSurface(root, scope) {
  const [eyebrow, title, hint] = ['eyebrow', 'title', 'hint'].map((k) => t(`v.surf.${scope}.${k}`));
  if (!root.querySelector('.surf') || root.dataset.lang !== getLang()) { // the header is built once per language
    root.dataset.lang = getLang();
    root.innerHTML = `
      <div class="ev-head"><div><span class="eyebrow">${eyebrow}</span><h2>${title}</h2><p class="muted surf-hint">${esc(hint)}</p></div>
        ${scope === 'party' ? `<button type="button" class="btn sm" id="party-export" title="${t('v.surf.supportTitle')}">${t('v.surf.supportCopy')}</button>` : ''}
        ${scope === 'compare' ? `<label class="surf-open">${t('v.surf.saved')} <select id="cmp-saved"><option value="">${t('v.surf.compareWith')}</option></select></label>` : ''}</div>
      <div class="surf-wrap"><div class="surf" data-scope="${scope}"></div></div>`;
    if (scope === 'party') {
      $('#party-export', root).onclick = async () => {
        try { await navigator.clipboard.writeText((await engine.call('export', { support: true })).code); ctx.toast(t('v.surf.supportCopied')); } catch (e) { fail(e); }
      };
    }
    if (scope === 'compare') {
      engine.call('builds_list').then((list) => {
        const sel = $('#cmp-saved', root);
        if (!sel) return;
        sel.insertAdjacentHTML('beforeend', (list.builds || []).map((b) => `<option>${esc(b.name)}</option>`).join(''));
        sel.onchange = () => { if (sel.value) surfCall(root, scope, 'compare_import', { name: sel.value }); sel.value = ''; };
      }).catch(() => {});
    }
  }
  const wrap = $('.surf-wrap', root);
  const width = Math.max(900, Math.floor(wrap.clientWidth || 1200));
  const height = scope === 'compare' ? surfH.compare || 4000 : visibleH(wrap);
  try { drawSurface(root, scope, await engine.call('surface', { scope, width, height })); } catch (e) { fail(e); }
}
const visibleH = (wrap) => Math.max(560, Math.floor(innerHeight - wrap.getBoundingClientRect().top - 40));
const surfH = {};

let surfBusy = false;
async function surfCall(root, scope, method, args, refresh = true) {
  hideTip();
  if (surfBusy && refresh) return; // ignore repeat clicks while PoB is still handling the last one (imports can take seconds)
  let s;
  surfBusy = refresh;
  try { s = await engine.call(method, args); } catch (e) { fail(e); return; } finally { if (refresh) surfBusy = false; }
  drawSurface(root, scope, s);
  if (!refresh) return; // typing: keep focus in the field, no full app refresh
  // compare can copy trees/items into this build and party buffs change its numbers: refresh everything
  if (scope === 'compare' || scope === 'import') ctx.onSets(); else ctx.onChanged('party');
}

function surfText(c) {
  if (c.kind !== 'label' && c.kind !== 'button' && c.kind !== 'check') return c;
  const tr = c.label?.length === 1 && ptLabel(SURF_PT, c.label[0][0].trim());
  return tr ? { ...c, label: [[tr, c.label[0][1]]] } : c;
}

function drawSurface(root, scope, s) {
  const surf = $('.surf', root);
  // Compare's Tree mode lays its footer at the viewport bottom; other modes scroll inside a tall surface.
  if (scope === 'compare') {
    const want = s.tree ? visibleH($('.surf-wrap', root)) : 4000;
    if (surfH.compare !== want && (s.tree || surfH.compare)) {
      surfH.compare = want;
      engine.call('surface', { scope, width: s.width, height: want }).then((n) => drawSurface(root, scope, n), fail);
      return;
    }
    surfH.compare = want;
  }
  const focusEl = document.activeElement?.closest?.('.surf') === surf ? document.activeElement : null;
  const focus = focusEl?.dataset.ed;
  const focusVal = focusEl && 'value' in focusEl ? focusEl.value : null; // keep keys typed while the engine answered
  closeMenu();
  surf.style.width = `${s.width}px`;
  surf.style.height = `${s.height}px`;
  const shift = { r: 'translateX(-100%)', c: 'translateX(-50%)', l: 'none' };
  surf.innerHTML = s.draw.map((d) => d.t === 'r'
    ? `<i class="sr" style="left:${d.x}px;top:${d.y}px;width:${d.w}px;height:${d.h}px;background:${d.c}"></i>`
    : `<span class="ss${d.f === 'FIXED' ? ' mono' : ''}" style="left:${d.x}px;top:${d.y}px;font-size:${Math.round(d.h * 0.8)}px;line-height:${d.h}px;transform:${shift[d.m]}">${runsHTML(d.r)}</span>`).join('')
    + (s.tree ? `<canvas class="cmp-tree" style="left:${s.tree.x}px;top:${s.tree.y}px;width:${s.tree.w}px;height:${s.tree.h}px" aria-label="${t('v.cmp.tree')}"></canvas>
      <div class="cmp-legend" style="left:${s.tree.x + 12}px;top:${s.tree.y + 10}px"></div>` : '')
    + s.controls.filter((c) => !['treeOverlayCheck', 'overlayTreeSearch'].includes(c.name)).map((c) => `<div class="sc k-${c.kind}" style="${c.kind === 'check' ? `left:${c.x + c.w}px;transform:translateX(-100%);` : `left:${c.x}px;`}top:${c.y}px;${c.kind === 'label' ? `font-size:${Math.round(c.h * 0.8)}px;line-height:${c.h}px;` : ''}${c.kind === 'label' || c.kind === 'check' ? '' : `width:${c.w}px;`}${c.kind === 'list' || (c.kind === 'edit' && c.h >= 60) ? `height:${c.h}px;` : ''}">${ctlHTML(surfText(c), false, scope)}</div>`).join('');
  if (s.tree) mountCompareTree($('.cmp-tree', surf), $('.cmp-legend', surf), s.tree);
  // a PoB sub-script is running (OAuth login waiting for the browser): keep the tab fresh until it finishes
  clearTimeout(surfBusyTimer);
  if (s.busy) surfBusyTimer = setTimeout(() => { if (root.offsetParent) renderSurface(root, scope); }, 1000);
  root.querySelector('.ed-modal')?.remove();
  if (s.popup) {
    root.insertAdjacentHTML('beforeend', `
      <div class="ed-modal" role="dialog" aria-modal="true" aria-label="${esc(s.popup.title)}"><div class="ed-modal-card" style="width:min(${Math.max(s.popup.w + 60, 420)}px, 94vw)">
        <header><h3>${esc(s.popup.title)}</h3><button type="button" class="icon-btn sm" data-surf-close aria-label="${t('common.close')}">×</button></header>
        <div class="ed-form">${formHTML(s.popup.controls, true, scope)}</div></div></div>`);
  }
  if (focus) {
    const el = root.querySelector(`[data-ed="${CSS.escape(focus)}"]`);
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
      if (focusVal != null && el.type !== 'checkbox') el.value = focusVal;
      el.focus(); el.setSelectionRange?.(el.value.length, el.value.length);
    }
  }
  const controlsOf = (t) => (t.dataset.pop ? s.popup?.controls : s.controls) || [];
  const set = (args, refresh) => surfCall(root, scope, 'editor_set', args, refresh);
  root.onclick = (e) => {
    if (e.target.closest('[data-surf-close]') || e.target.classList.contains('ed-modal')) {
      engine.call('editor_popup_close').then(() => renderSurface(root, scope));
      return;
    }
    const t = e.target.closest('[data-ed]');
    if (!t || t.disabled) return;
    if (t.dataset.k === 'button') set({ ...ctlOf(t), click: true });
    if (t.dataset.k === 'drop') { $('#ed-menu') ? closeMenu() : openMenu(t, controlsOf(t), (i) => set({ ...ctlOf(t), index: i })); }
    if (t.dataset.k === 'list') { const o = e.target.closest('[data-i]'); if (o) set({ ...ctlOf(t), index: Number(o.dataset.i) }); }
  };
  root.ondblclick = (e) => {
    const t = e.target.closest('[data-k="list"]');
    const o = e.target.closest('[data-i]');
    if (t && o) set({ ...ctlOf(t), index: Number(o.dataset.i), activate: true });
  };
  root.onchange = (e) => {
    const t = e.target.closest('[data-ed]');
    if (!t) return;
    if (t.dataset.k === 'check') set({ ...ctlOf(t), state: t.checked });
    if (t.dataset.k === 'slider') set({ ...ctlOf(t), val: Number(t.value) });
    if (t.tagName === 'TEXTAREA') set({ ...ctlOf(t), text: t.value });
  };
  root.oninput = (e) => {
    const t = e.target;
    if (t.dataset.k !== 'edit' || t.tagName === 'TEXTAREA') return;
    clearTimeout(surfTimer);
    surfTimer = setTimeout(() => set({ ...ctlOf(t), text: t.value }, false), 350);
  };
  root.onmouseover = (e) => {
    const t = e.target.closest('[data-ed]');
    if (t?.dataset.k === 'list') { const o = e.target.closest('[data-i]'); if (o) hoverTip(t, { index: Number(o.dataset.i) }, o); }
  };
  root.onmouseout = (e) => { if (!e.relatedTarget?.closest?.('[data-ed]')) hideTip(); };
}

// Compare > Tree: both trees overlaid on the planner's own renderer (PoB sprites).
// gold = in both, red = only in this build, dashed orange = only in the compared build.
let cmpCam = null;
function mountCompareTree(canvas, legend, tr) {
  const tree = ctx.getTree();
  const r = new Renderer(canvas, tree);
  r.reducedMotion = true;
  r.resize();
  const p = new Set(tr.primary.alloc.filter((id) => tree.nodes.has(id)));
  const c = new Set(tr.compare.alloc.filter((id) => tree.nodes.has(id)));
  const onlyP = new Set([...p].filter((id) => !c.has(id)));
  const onlyC = new Set([...c].filter((id) => !p.has(id)));
  const view = {
    alloc: p, mastery: new Map(), classIndex: Math.max(0, tree.classIndexOf(tr.primary.classId)), ascId: tree.ascendancyId(tree.classIndexOf(tr.primary.classId), tr.primary.ascendClassId),
    hover: null, preview: { add: onlyC, remove: onlyP }, matches: new Set(), focus: null,
  };
  if (!cmpCam) {
    const pts = [...p, ...c].map((id) => tree.nodes.get(id)).filter((n) => n && n.x !== undefined && !n.ascendancyName);
    const xs = pts.map((n) => n.x), ys = pts.map((n) => n.y);
    const [x0, x1, y0, y1] = pts.length ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] : [-5000, 5000, -5000, 5000];
    cmpCam = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: Math.min(r.w / (x1 - x0 + 1600), r.h / (y1 - y0 + 1600)) };
  }
  r.cam = cmpCam;
  let raf = 0;
  const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => r.draw(view)); };
  r.onNeedsDraw = draw;
  draw();
  legend.innerHTML = `<span class="lg both"></span>${t('v.cmp.both', { n: p.size - onlyP.size })}<span class="lg mine"></span>${t('v.cmp.mine', { n: onlyP.size })}<span class="lg theirs"></span>${t('v.cmp.theirs', { name: esc(tr.compareLabel || t('v.cmp.compared')), n: onlyC.size })}
    ${tr.compare.classId !== tr.primary.classId || tr.compare.ascendClassId !== tr.primary.ascendClassId ? `<em>${t('v.cmp.diffClass')}</em>` : ''}<b class="hov"></b>`;
  const hov = legend.querySelector('.hov');
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const b = canvas.getBoundingClientRect();
    const sx = e.clientX - b.left, sy = e.clientY - b.top;
    const [wx, wy] = r.toWorld(sx, sy);
    cmpCam.s = Math.min(1.2, Math.max(0.02, cmpCam.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const [nx, ny] = r.toWorld(sx, sy);
    cmpCam.x += wx - nx; cmpCam.y += wy - ny;
    draw();
  }, { passive: false });
  let drag = null;
  canvas.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointerup = () => { drag = null; };
  canvas.onpointermove = (e) => {
    if (drag) {
      cmpCam.x -= (e.clientX - drag.x) / cmpCam.s; cmpCam.y -= (e.clientY - drag.y) / cmpCam.s;
      drag = { x: e.clientX, y: e.clientY };
      draw();
      return;
    }
    const b = canvas.getBoundingClientRect();
    const n = r.hit(e.clientX - b.left, e.clientY - b.top);
    if (n !== view.hover) {
      view.hover = n;
      hov.textContent = n ? `${n.name}${onlyP.has(n.id) ? t('v.cmp.hovMine') : onlyC.has(n.id) ? t('v.cmp.hovTheirs') : p.has(n.id) ? t('v.cmp.hovBoth') : ''}` : '';
      draw();
    }
  };
}

// ---------------------------------------------------------------- calcs
// After PoB Redux's Calcs (MIT): the headline numbers on top, PoB's sections in three bands, and sections with
// nothing in them (every value zero or empty) closed until the player opens them; the player's choice is kept.
const CALC_OPEN_KEY = 'umbra-forge:calcs-open';
const calcOpen = (() => { try { return JSON.parse(localStorage.getItem(CALC_OPEN_KEY)) || {}; } catch { return {}; } })();
const CALC_TOTALS = new Set(['Life', 'Mana', 'EnergyShield', 'Ward', 'Armour', 'Evasion']);
const CALC_DEFENCE = new Set(['DamageTaken', 'Life', 'EnergyShield', 'Ward']);
const runsText = (v) => (v || []).map((r) => r[0]).join('').trim();
function cellMeaningful(text) {
  if (!text) return false;
  const nums = text.match(/[-+]?\d[\d,.]*/g);
  if (nums) return nums.some((n) => Math.abs(parseFloat(n.replace(/,/g, ''))) > 1e-6);
  return !['false', 'none', 'n/a', '-'].includes(text.toLowerCase());
}
function subRelevant(sec, sub) {
  let rows = sub.rows;
  if (CALC_TOTALS.has(sec.id)) { const tot = rows.filter((r) => r.label === 'Total'); if (tot.length) rows = tot; }
  else if (sec.id === 'Rage') rows = rows.filter((r) => r.label === 'Maximum Rage');
  else if (sec.id === 'Charges') rows = rows.filter((r) => r.label === 'Current');
  else if (sec.id === 'Flasks') rows = rows.filter((r) => r.label !== 'Tincture Limit');
  return rows.some((r) => r.values.some((v) => cellMeaningful(runsText(v))));
}
const calcBand = (sec) => (CALC_DEFENCE.has(sec.id) || sec.group === 3 ? 'defence' : sec.group === 1 ? 'offence' : 'other');
function calcNum(v, d = 0) {
  const a = Math.abs(v);
  const f = (x, dd) => x.toLocaleString(locale(), { maximumFractionDigits: dd });
  return a >= 1e6 ? f(v / 1e6, 2) + 'M' : a >= 1e4 ? f(v / 1e3, 1) + 'k' : f(v, d);
}
function calcSummaryHTML(s) {
  const tile = (label, value, cls = '', title = '') => `<div class="calc-hero ${cls}"${title ? ` title="${esc(title)}"` : ''}><span>${esc(label)}</span><b>${value}</b></div>`;
  const hits = s.hits.map((h) => `<b class="hit-${h.type.toLowerCase()}" title="${esc(t('v.calc.s.hit.' + h.type))}">${calcNum(h.v)}</b>`).join('');
  return `<div class="calc-heroes">
    ${tile(t(s.minion ? 'v.calc.s.minionDps' : 'v.calc.s.dps'), calcNum(s.dps) + (s.fullDps > 0 ? `<small>${esc(t('v.calc.s.full', { v: calcNum(s.fullDps) }))}</small>` : ''), 'dps')}
    ${s.hit > 0 ? tile(t('v.calc.s.hit'), calcNum(s.hit)) : ''}
    ${s.dot > 0 ? tile(t('v.calc.s.dot'), calcNum(s.dot, 1)) : ''}
    ${s.speed > 0 ? tile(t('v.calc.s.speed'), calcNum(s.speed, 2) + '<small>/s</small>') : ''}
    ${s.crit > 0 ? tile(t('v.calc.s.crit'), calcNum(s.crit, 1) + '%') : ''}
    ${tile(t('v.calc.s.ehp'), calcNum(s.ehp), 'ehp')}
    <div class="calc-hero hits" title="${esc(t('v.calc.s.maxHitTip'))}"><span>${esc(t('v.calc.s.maxHit'))}</span><div>${hits}</div></div>
    ${tile(t('v.calc.s.life'), calcNum(s.life), 'life')}
    ${s.es > 0 ? tile(t('v.calc.s.es'), calcNum(s.es), 'es') : ''}
    ${tile(t('v.calc.s.mana'), calcNum(s.mana), 'mana')}
    ${s.spirit > 0 ? tile(t('v.calc.s.spirit'), `${calcNum(s.spiritFree)}<small>/${calcNum(s.spirit)}</small>`, s.spiritFree < 0 ? 'bad' : '') : ''}
  </div>`;
}

export async function renderCalcs(root) {
  const charts = root.dataset.mode === 'charts';
  let secs, data;
  let sum = null;
  try {
    if (charts) data = await engine.call('charts');
    else [secs, sum] = await Promise.all([engine.call('calcs'), engine.call('calcs_summary').catch(() => null), iconsReady]);
  } catch (e) { fail(e); return; }
  const q = root.dataset.q || '';
  const modeBtns = `<div class="seg-toggle" role="group" aria-label="${t('v.calc.display')}"><button type="button" data-mode="" aria-pressed="${!charts}">${t('v.calc.tables')}</button><button type="button" data-mode="charts" aria-pressed="${charts}">${t('v.calc.charts')}</button></div>`;
  const head = `
    <div class="ev-head"><div><span class="eyebrow">${t('v.calc.eyebrow')}</span><h2>${t('nav.calcs')}</h2></div>
      <div class="row">${modeBtns}${charts ? '' : `<input id="calc-q" type="search" placeholder="${t('v.calc.filter')}" value="${esc(q)}">`}</div></div>
    <section class="calc-skill" aria-label="${t('v.calc.skillAria')}"><span class="label">${t('v.calc.skill')}</span><div id="calc-skill" class="sk-sel-row"></div>${sum?.group?.gems.length ? calcGemsHTML(sum.group) : ''}</section>`;
  if (!root.dataset.modeBound) { // bindBreakdowns owns root.onclick, so the toggle uses its own listener
    root.dataset.modeBound = '1';
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) { root.dataset.mode = b.dataset.mode; renderCalcs(root); } });
  }
  if (charts) { root.onclick = root.onmouseover = root.onmouseout = null; closeBreakdown(); }
  if (charts) {
    root.innerHTML = head + chartsHTML(data);
    renderSkillSelect($('#calc-skill', root), 'calcs', () => renderCalcs(root));
    bindChartTips(root);
    return;
  }
  const subHTML = (sec, sub) => {
      const rows = sub.rows.filter((r) => !q || r.label.toLowerCase().includes(q.toLowerCase()));
      if (!rows.length) return '';
      const key = sec.id + '/' + sub.label;
      const relevant = subRelevant(sec, sub);
      const def = !sub.collapsed && relevant;
      const open = q || (calcOpen[key] ?? def);
      return `<details class="calc-sec g${sec.group}${relevant ? '' : ' empty'}" data-key="${esc(key)}" data-def="${def ? 1 : 0}" ${open ? 'open' : ''}><summary><span>${esc(sub.label)}</span>${sub.extra ? `<small>${esc(sub.extra)}</small>` : ''}</summary>
        <table><tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th>${r.values.map((v, i) => {
          const ref = Array.isArray(r.bd) ? r.bd[i] : r.bd?.[String(i + 1)];
          return ref ? `<td class="has-bd" tabindex="0" data-bd="${ref.join(',')}">${runsHTML(v)}</td>` : `<td>${runsHTML(v)}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table></details>`;
    };
  const bands = ['offence', 'defence', 'other'].map((b) => {
    const body = secs.filter((sec) => calcBand(sec) === b).map((sec) => sec.subs.map((sub) => subHTML(sec, sub)).join('')).join('');
    return body ? `<section class="calc-band"><h3>${esc(t('v.calc.band.' + b))}</h3><div class="calc-cols">${body}</div></section>` : '';
  }).join('');
  root.innerHTML = head + (sum && !q ? calcSummaryHTML(sum) : '') + bands;
  if (!root.dataset.openBound) { // <details> toggle does not bubble: listen in the capture phase, once
    root.dataset.openBound = '1';
    root.addEventListener('toggle', (e) => {
      const d = e.target;
      if (!d.matches?.('details.calc-sec') || root.querySelector('#calc-q')?.value) return;
      // the browser also fires toggle for sections drawn open: keep only what differs from the default
      if (d.open === (d.dataset.def === '1')) delete calcOpen[d.dataset.key]; else calcOpen[d.dataset.key] = d.open;
      try { localStorage.setItem(CALC_OPEN_KEY, JSON.stringify(calcOpen)); } catch { /* storage full */ }
    }, true);
  }
  renderSkillSelect($('#calc-skill', root), 'calcs', () => renderCalcs(root));
  bindCalcGems(root, sum?.group);
  bindBreakdowns(root);
  const qi = $('#calc-q', root);
  qi.oninput = () => { root.dataset.q = qi.value; renderCalcs(root).then(() => { const n = $('#calc-q', root); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); };
}

// The gems of the group Calcs computes, with their art (after PoB Redux's Calcs header): the active skill first in
// line is marked, supports follow, disabled or broken gems are dimmed; hovering one shows PoB's gem tooltip.
function calcGemsHTML(g) {
  return `<div class="calc-gems" role="list" aria-label="${esc(g.label || t('v.calc.skill'))}">${g.gems.map((x, i) => {
    const cls = [i + 1 === g.active ? 'active' : x.support ? 'sup' : 'skill', x.enabled === false ? 'off' : '', x.errMsg ? 'err' : ''].filter(Boolean).join(' ');
    return `<span class="calc-gem ${cls}" role="listitem" tabindex="0" data-cgem="${i + 1}" aria-label="${esc(x.name + (x.level ? ' ' + x.level : ''))}">${gemArt(x, 'cg-art')}<small>${x.level ?? ''}${x.quality ? '/' + x.quality : ''}</small></span>`;
  }).join('')}</div>`;
}
function bindCalcGems(root, g) {
  if (!g) return;
  root.querySelectorAll('[data-cgem]').forEach((el) => {
    const show = () => showTip(el, () => engine.call('gem_tooltip', { group: g.index, gem: Number(el.dataset.cgem) }));
    el.onmouseenter = show; el.onfocus = show;
    el.onmouseleave = hideTip; el.onblur = hideTip;
  });
}

// PoB's stat breakdown for a Calcs cell: hover shows it, click (or Enter) pins it, Esc/click outside closes.
// The engine returns what PoB's CalcBreakdownControl draws (sources table, formulas) in PoB pixels.
let bdTimer, bdPinned = null;
function closeBreakdown() { clearTimeout(bdTimer); $('#bd-pop')?.remove(); bdPinned = null; }
async function showBreakdown(cell, pin) {
  const key = cell.dataset.bd;
  let b;
  try { b = await engine.call('calc_breakdown', { ref: key.split(',').map(Number) }); } catch (e) { fail(e); return; }
  if (b.empty) { if (pin) ctx.toast(t('v.calc.noBd')); return; }
  if (!pin && bdPinned) return;
  $('#bd-pop')?.remove();
  const pop = document.createElement('div');
  pop.id = 'bd-pop';
  pop.className = 'bd-pop' + (pin ? ' pinned' : '');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', t('v.calc.bd'));
  const shift = { r: 'translateX(-100%)', c: 'translateX(-50%)', l: 'none' };
  pop.innerHTML = `<div class="surf" style="width:${b.width}px;height:${b.height}px">${b.draw.map((d) => d.t === 'r'
    ? `<i class="sr" style="left:${d.x}px;top:${d.y}px;width:${d.w}px;height:${d.h}px;background:${d.c}"></i>`
    : `<span class="ss${d.f === 'FIXED' ? ' mono' : ''}" style="left:${d.x}px;top:${d.y}px;font-size:${Math.round(d.h * 0.8)}px;line-height:${d.h}px;transform:${shift[d.m]}">${runsHTML(d.r)}</span>`).join('')}</div>`;
  document.body.append(pop);
  const r = cell.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = `${r.right + 8 + w < innerWidth ? r.right + 8 : Math.max(8, r.left - 8 - w)}px`;
  pop.style.top = `${Math.max(8, Math.min(r.top, innerHeight - h - 8))}px`;
  if (pin) bdPinned = key;
}
function bindBreakdowns(root) {
  root.onmouseover = (e) => {
    const cell = e.target.closest('td.has-bd');
    if (!cell || bdPinned) return;
    clearTimeout(bdTimer);
    bdTimer = setTimeout(() => showBreakdown(cell, false), 160);
  };
  root.onmouseout = (e) => {
    if (bdPinned || e.relatedTarget?.closest?.('td.has-bd')) return;
    clearTimeout(bdTimer); $('#bd-pop')?.remove();
  };
  root.onclick = (e) => {
    const cell = e.target.closest('td.has-bd');
    if (!cell) { if (bdPinned) closeBreakdown(); return; }
    if (bdPinned === cell.dataset.bd) { closeBreakdown(); return; }
    bdPinned = null; showBreakdown(cell, true);
  };
  root.onkeydown = (e) => {
    const cell = e.target.closest('td.has-bd');
    if (cell && e.key === 'Enter') { e.preventDefault(); showBreakdown(cell, true); }
  };
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#bd-pop')) closeBreakdown(); });
document.addEventListener('pointerdown', (e) => {
  if (bdPinned && !e.target.closest('#bd-pop, td.has-bd')) closeBreakdown();
});

// ---------------------------------------------------------------- node power (tree heat map)
// PoB's PowerBuilder runs in the engine in slices; the tree paints each node by its gain, the list ranks them.
const PW_DEPTH = ['', '5', '10', '15'];
export function mountPowerPanel(panel, hooks) {
  const toggle = $('#power-toggle');
  if (!panel || !toggle || !engine) return;
  let stats = null, runId = 0;
  const st = { index: 1, depth: '' };
  const html = (body) => {
    panel.innerHTML = `<header><h3>${t('tree.power')}</h3><button type="button" class="icon-btn sm" data-pw="close" aria-label="${t('common.close')}">×</button></header>
      <div class="pw-row"><select data-pw="stat" aria-label="${t('v.pw.stat')}">${(stats || []).map((x) => `<option value="${x.index}" ${x.index === st.index ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
        <select data-pw="depth" aria-label="${t('v.pw.depth')}" title="${t('v.pw.depthTitle')}">${PW_DEPTH.map((v) => `<option value="${v}" ${v === st.depth ? 'selected' : ''}>${v || t('v.all')}</option>`).join('')}</select></div>
      ${body}`;
  };
  const list = (r) => {
    if (!r.top.length) return `<p class="muted">${t('v.pw.none')}</p>`;
    return `<p class="pw-legend">${r.combined ? `<span class="lg off"></span>${t('v.pw.off')} <span class="lg def"></span>${t('v.pw.def')}` : '<span class="lg off"></span>' + esc(r.label)} · ${t('v.pw.best')}</p>
      <ol class="pw-list">${r.top.map((e) => `<li><button type="button" data-node="${esc(e.id)}"><span class="nm t-${esc((e.type || '').toLowerCase())}">${esc(e.name)}</span>
        ${r.combined ? `<span class="v off">${(e.o * 100).toFixed(1)}</span><span class="v def">${(e.d * 100).toFixed(1)}</span>`
          : `<span class="v">${runsHTML(e.power)}</span><span class="v pp" title="${t('v.pw.perPoint', { n: e.pathDist })}">${runsHTML(e.perPoint)}<small>/${e.pathDist}</small></span>`}</button></li>`).join('')}</ol>`;
  };
  const run = async () => {
    const id = ++runId;
    html(`<div class="pw-progress"><i style="width:0%"></i></div><p class="muted">${t('v.pw.running')}</p>`);
    let r;
    try {
      r = await engine.call('node_power', { start: true, index: st.index, maxDepth: st.depth ? Number(st.depth) : undefined });
      while (!r.done) {
        if (id !== runId) return;
        const bar = panel.querySelector('.pw-progress i');
        if (bar) bar.style.width = `${r.progress || 0}%`;
        r = await engine.call('node_power', { index: st.index });
      }
    } catch (e) { fail(e); return; }
    if (id !== runId) return;
    hooks.setHeat({ nodes: r.nodes, max: r.max, combined: r.combined, theme: r.theme });
    panel.dataset.theme = r.theme;
    html(list(r));
  };
  const open = async (on) => {
    panel.hidden = !on;
    toggle.setAttribute('aria-pressed', String(on));
    if (!on) { runId++; hooks.setHeat(null); return; }
    if (!stats) { try { stats = await engine.call('power_stats'); } catch (e) { fail(e); return; } }
    run();
  };
  toggle.onclick = () => open(panel.hidden);
  panel.onclick = (e) => {
    if (e.target.closest('[data-pw="close"]')) return open(false);
    const n = e.target.closest('[data-node]');
    if (n) hooks.focusNode(n.dataset.node);
  };
  panel.onchange = (e) => {
    const k = e.target.dataset.pw;
    if (k === 'stat') st.index = Number(e.target.value);
    if (k === 'depth') st.depth = e.target.value;
    if (k) run();
  };
}

// ---------------------------------------------------------------- config
export async function renderConfig(root) {
  let secs;
  try { secs = await engine.call('config'); } catch (e) { fail(e); return; }
  const input = (v) => {
    const id = 'cfg-' + v.var;
    if (v.type === 'check') return `<label class="cfg chk" title="${esc(v.tooltip || '')}"><input type="checkbox" id="${id}" data-var="${v.var}" data-type="check" ${v.value ? 'checked' : ''}><span>${esc(v.label)}</span></label>`;
    if (v.type === 'list') return `<label class="cfg" title="${esc(v.tooltip || '')}"><span>${esc(v.label)}</span><select data-var="${v.var}" data-type="list">${v.list.map((o, i) => `<option value="${i}" ${String(o.val) === String(v.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
    if (v.type === 'text') return `<label class="cfg wide" title="${esc(v.tooltip || '')}"><span>${esc(v.label)}</span><textarea data-var="${v.var}" data-type="text" rows="4">${esc(v.value || '')}</textarea></label>`;
    return `<label class="cfg" title="${esc(v.tooltip || '')}"><span>${esc(v.label)}</span><input type="number" step="${v.type === 'float' ? 'any' : '1'}" data-var="${v.var}" data-type="num" value="${v.value ?? ''}" class="num"></label>`;
  };
  root.innerHTML = `
    <div class="ev-head"><div><span class="eyebrow">${t('v.cfg.eyebrow')}</span><h2>${t('view.config')}</h2></div></div>
    <section class="panel cm-sec" id="custom-mods" aria-label="${t('v.cm.title')}"></section>
    <div class="cfg-cols">${secs.filter((s) => s.vars.length).map((s) => `<section class="panel cfg-sec"><h3>${esc(s.name)}</h3>${s.vars.map(input).join('')}</section>`).join('')}</div>`;
  renderCustomMods($('#custom-mods', root), root);
  root.onchange = async (e) => {
    if (e.target.closest('#custom-mods')) return; // handled by renderCustomMods
    const el = e.target.closest('[data-var]');
    if (!el) return;
    const sec = secs.flatMap((s) => s.vars).find((v) => v.var === el.dataset.var);
    let value;
    if (el.dataset.type === 'check') value = el.checked;
    else if (el.dataset.type === 'list') value = sec.list[Number(el.value)].val;
    else if (el.dataset.type === 'num') value = el.value === '' ? null : Number(el.value);
    else value = el.value;
    const scroll = root.scrollTop;
    try { await engine.call('config_set', { var: el.dataset.var, value }); } catch (er) { fail(er); }
    await renderConfig(root);
    root.scrollTop = scroll;
    ctx.onChanged('config');
  };
}

// PoB's "Custom Modifiers": groups of free-text mods (one per line), each group can be switched off.
// Every line is checked by PoB's own parser: unrecognised lines are flagged in red, like PoB does.
async function renderCustomMods(box, cfgRoot) {
  let data;
  try { data = await engine.call('custom_mods'); } catch (e) { box.innerHTML = ''; return; }
  const blocks = data.blocks;
  const lineList = (b) => b.lines.length ? `<ul class="cm-lines">${b.lines.map((l) => `<li class="${l.ok ? 'ok' : 'bad'}" title="${l.ok ? t('v.cm.ok') : t('v.cm.bad') + (l.extra ? ': ' + esc(l.extra) : '')}">${l.ok ? '✓' : '✗'} ${esc(l.text)}</li>`).join('')}</ul>` : '';
  box.innerHTML = `<header><div><h3>${t('v.cm.title')}</h3><p class="muted">${t('v.cm.help')}</p></div>
      <button type="button" class="btn sm" data-cm="add">${ctx.icon('plus', 14)}${t('v.sk.newGroup')}</button></header>
    ${blocks.map((b, i) => `<div class="cm-block ${b.enabled ? '' : 'off'}" data-i="${i}">
      <div class="cm-head"><label class="chk"><input type="checkbox" data-cm="enabled" ${b.enabled ? 'checked' : ''} aria-label="${t('v.cm.enable')}"></label>
        <input class="cm-title" data-cm="title" value="${esc(b.title)}" aria-label="${t('v.sk.groupName')}">
        <button type="button" class="btn sm" data-cm="pick" title="${t('v.cm.pickTitle')}">${t('v.cm.pick')}</button>
        <button type="button" class="icon-btn sm" data-cm="del" aria-label="${t('v.sk.deleteGroup')}">${ctx.icon('x', 14)}</button></div>
      <textarea data-cm="text" rows="${Math.max(3, b.text.split('\n').length + 1)}" spellcheck="false" placeholder="+50 to maximum Life">${esc(b.text)}</textarea>
      ${lineList(b)}</div>`).join('')}`;
  const collect = () => [...box.querySelectorAll('.cm-block')].map((el) => ({
    title: el.querySelector('[data-cm="title"]').value, enabled: el.querySelector('[data-cm="enabled"]').checked, text: el.querySelector('[data-cm="text"]').value,
  }));
  const save = async (list) => {
    try { await engine.call('custom_mods_set', { blocks: list }); } catch (e) { fail(e); return; }
    await renderCustomMods(box, cfgRoot);
    ctx.onChanged('config');
  };
  box.onchange = (e) => { if (e.target.dataset.cm) save(collect()); };
  box.onclick = (e) => {
    const b = e.target.closest('[data-cm]');
    if (!b || b.tagName === 'INPUT' || b.tagName === 'TEXTAREA') return;
    const list = collect();
    const i = Number(b.closest('.cm-block')?.dataset.i);
    if (b.dataset.cm === 'add') save([...list, { title: t('build.group', { n: list.length + 1 }), enabled: true, text: '' }]);
    if (b.dataset.cm === 'del' && confirm(t('v.sk.deleteConfirm', { name: list[i].title }))) save(list.filter((_, j) => j !== i));
    if (b.dataset.cm === 'pick') {
      // save typed text first so PoB's picker appends to the current block
      engine.call('custom_mods_set', { blocks: list }).then(() => openPobPopup('custom_mods_add_popup', { index: i + 1 })).catch(fail);
    }
  };
}

// ---------------------------------------------------------------- notes
// After PoB Redux's NotesView (MIT): PoB's colour buttons drop a code at the cursor, and the notes read in colour
// until the player chooses to edit them. The text keeps PoB's codes (^7, ^xRRGGBB), so PoB shows the same colours.
const DIGIT_COLOUR = ['#000000', '#ff4040', '#40ff40', '#6060ff', '#ffff40', '#ff40ff', '#40ffff', '', '#b4b4b4', '#808080'];
/** PoB text with colour codes as HTML: one span per coloured run (^7, the default, takes the page's text colour). */
export function pobTextHTML(text) {
  let out = '', colour = '';
  for (const part of String(text ?? '').split(/(\^x[0-9A-Fa-f]{6}|\^\d)/)) {
    if (/^\^x[0-9A-Fa-f]{6}$/.test(part)) colour = '#' + part.slice(2);
    else if (/^\^\d$/.test(part)) colour = DIGIT_COLOUR[+part[1]];
    else if (part) out += colour ? `<span style="color:${colour}">${esc(part)}</span>` : esc(part);
  }
  return out;
}
let notesEditing = null;
export async function renderNotes(root) {
  const { text = '', palette = [] } = await engine.call('notes');
  let value = text || '';
  // an empty build opens straight into the editor; otherwise the notes read in colour first
  if (notesEditing === null || !value.trim()) notesEditing = !value.trim();
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${t('v.notes.eyebrow')}</span><h2>${t('nav.notes')}</h2></div></div>
    <div class="notes-bar" role="toolbar" aria-label="${esc(t('v.notes.colours'))}">
      ${palette.map((c) => `<button type="button" class="notes-sw" data-code="${esc(c.code)}" title="${esc(t('v.notes.insert', { name: c.name }))}">${pobTextHTML(c.code + c.name)}</button>`).join('')}
      <button type="button" class="btn sm notes-toggle" aria-pressed="${notesEditing}" title="${esc(t('v.notes.editTitle'))}">${t('v.notes.edit')}</button>
    </div>
    <div class="notes-pane"></div>`;
  const pane = $('.notes-pane', root), toggle = $('.notes-toggle', root);
  let timer = 0;
  const save = () => { clearTimeout(timer); timer = 0; return engine.call('notes_set', { text: value }).then(() => ctx.onChanged('notes')); };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 500); };
  const draw = () => {
    toggle.setAttribute('aria-pressed', String(notesEditing));
    for (const b of root.querySelectorAll('.notes-sw')) b.disabled = !notesEditing;
    if (notesEditing) {
      pane.innerHTML = `<textarea id="notes-text" class="notes-edit" spellcheck="false" placeholder="${esc(t('v.notes.placeholder'))}">${esc(value)}</textarea>`;
      const area = $('#notes-text', pane);
      area.oninput = () => { value = area.value; later(); };
      area.onblur = () => { if (timer) save(); };
    } else {
      pane.innerHTML = `<div class="notes-view">${value.trim() ? pobTextHTML(value) : `<span class="dim">${t('v.notes.empty')}</span>`}</div>`;
    }
  };
  for (const b of root.querySelectorAll('.notes-sw')) {
    b.onmousedown = (e) => e.preventDefault(); // keeps the cursor (and the selection) in the text
    b.onclick = () => {
      const area = $('#notes-text', pane);
      if (!area) return;
      const at = area.selectionStart ?? value.length, to = area.selectionEnd ?? at;
      area.setRangeText(b.dataset.code, at, to, 'end');
      value = area.value; area.focus(); later();
    };
  }
  toggle.onclick = () => {
    if (timer) save();
    notesEditing = !notesEditing; draw();
    if (notesEditing) $('#notes-text', pane)?.focus();
  };
  draw();
}

// ---------------------------------------------------------------- builds (shared with desktop PoB's Builds folder)
// PoB's build screen: sub-folders, sort, filter, rename / copy / move / delete. Same Builds folder as PoB.
// PoE2 classes coloured by attribute (str red, dex green, int blue, hybrids mixed), like PoB
const CLASS_COLOR = { Warrior: '#e05030', Ranger: '#70ff70', Huntress: '#e0e070', Mercenary: '#e0e070', Witch: '#7070ff', Sorceress: '#7070ff', Monk: '#30c0d0', Druid: '#c040ff', Duelist: '#e0e070', Shadow: '#30c0d0' };
const BL = { folder: null, sort: 'date', q: '' };
export async function openBuildsDialog(onOpen) {
  const d = $('#builds-dialog');
  let r;
  const load = async (folder) => {
    try { r = await engine.call('builds_list', { folder }); } catch (e) { fail(e); return; }
    BL.folder = r.folder;
    draw();
  };
  const sorters = {
    date: (x, y) => y.modified - x.modified,
    name: (x, y) => x.name.localeCompare(y.name, locale(), { sensitivity: 'base' }),
    class: (x, y) => (x.ascendancy || x.class || '~').localeCompare(y.ascendancy || y.class || '~') || x.name.localeCompare(y.name),
    level: (x, y) => (y.level || 0) - (x.level || 0),
  };
  const draw = () => {
    const parts = r.folder ? r.folder.split('/') : [];
    const q = BL.q.toLowerCase();
    const builds = r.builds.filter((b) => !q || b.name.toLowerCase().includes(q) || (b.ascendancy || b.class || '').toLowerCase().includes(q)).sort(sorters[BL.sort]);
    const folders = r.folders.filter((f) => !q || f.name.toLowerCase().includes(q));
    d.querySelector('.builds-dir').textContent = r.dir + (r.folder ? r.folder + '/' : '');
    d.querySelector('.bl-bar').innerHTML = `
      <nav class="bl-crumbs" aria-label="${t('v.bl.folder')}"><button type="button" data-go="">Builds</button>${parts.map((p, i) => `<span aria-hidden="true">/</span><button type="button" data-go="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`).join('')}</nav>
      <input type="search" class="bl-q" placeholder="${t('v.bl.filterPh')}" value="${esc(BL.q)}" aria-label="${t('v.bl.filter')}">
      <select class="bl-sort" aria-label="${t('v.bl.sort')}">${[['date', 'v.bl.recent'], ['name', 'common.name'], ['class', 'side.class'], ['level', 'side.level']].map(([v, k]) => `<option value="${v}" ${v === BL.sort ? 'selected' : ''}>${t(k)}</option>`).join('')}</select>
      <button type="button" class="btn sm" data-bl="new-folder">${ctx.icon('folder', 14)}${t('v.bl.newFolder')}</button>`;
    const act = (kind, name) => `<span class="bl-acts">
      <button type="button" class="icon-btn sm" data-bl="${kind}-rename" data-name="${esc(name)}" title="${t('v.rename')}" aria-label="${t('v.renameNamed', { name: esc(name) })}">${ctx.icon('edit', 14)}</button>
      ${kind === 'build' ? `<button type="button" class="icon-btn sm" data-bl="build-copy" data-name="${esc(name)}" title="${t('v.copy')}" aria-label="${t('v.copyNamed', { name: esc(name) })}">${ctx.icon('copy', 14)}</button>
      <button type="button" class="icon-btn sm" data-bl="build-move" data-name="${esc(name)}" title="${t('v.bl.moveTitle')}" aria-label="${t('v.bl.moveNamed', { name: esc(name) })}">${ctx.icon('folder', 14)}</button>` : ''}
      <button type="button" class="icon-btn sm" data-bl="${kind}-delete" data-name="${esc(name)}" title="${t('v.delete')}" aria-label="${t('v.deleteNamed', { name: esc(name) })}">${ctx.icon('x', 14)}</button></span>`;
    d.querySelector('ul').innerHTML = [
      ...(r.folder ? [`<li class="bl-folder"><button type="button" data-go="${esc(parts.slice(0, -1).join('/'))}"><span>${ctx.icon('folder', 14)} ..</span></button></li>`] : []),
      ...folders.map((f) => `<li class="bl-folder"><button type="button" data-go="${esc((r.folder ? r.folder + '/' : '') + f.name)}"><span>${ctx.icon('folder', 14)} ${esc(f.name)}</span></button>${act('folder', f.name)}</li>`),
      ...builds.map((b) => `<li><button type="button" data-open="${esc(b.name)}"><span>${esc(b.name)}</span>
        <small>${b.class ? `<b style="color:${CLASS_COLOR[b.class] || 'inherit'}">${esc(b.ascendancy || className(b.class))}</b> · ${t('build.level', { n: b.level ?? '?' })} · ` : ''}${new Date(b.modified * 1000).toLocaleString(locale())}</small></button>${act('build', b.name)}</li>`),
    ].join('') || `<li class="muted">${t('v.bl.empty')}</li>`;
  };
  const run = async (method, args) => {
    try { r = await engine.call(method, { folder: BL.folder, ...args }); draw(); } catch (e) { fail(e); }
  };
  d.onclick = async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) return load(go.dataset.go);
    const open = e.target.closest('[data-open]');
    if (open) {
      d.close();
      try { await engine.call('open_build', { name: open.dataset.open, folder: BL.folder }); onOpen(open.dataset.open); } catch (er) { fail(er); }
      return;
    }
    const b = e.target.closest('[data-bl]');
    if (!b) return;
    const name = b.dataset.name;
    switch (b.dataset.bl) {
      case 'new-folder': { const n = await askName(t('v.bl.newFolder')); if (n) run('build_folder', { op: 'new', name: n }); break; }
      case 'folder-rename': { const n = await askName(t('v.bl.renameFolder'), name); if (n && n !== name) run('build_folder', { op: 'rename', name, new: n }); break; }
      case 'folder-delete': if (confirm(t('v.bl.deleteFolder', { name }))) run('build_folder', { op: 'delete', name }); break;
      case 'build-rename': { const n = await askName(t('v.bl.renameBuild'), name); if (n && n !== name) run('build_file', { op: 'rename', name, new: n }); break; }
      case 'build-copy': { const n = await askName(t('v.bl.copyAs'), t('v.copyName', { name })); if (n) run('build_file', { op: 'copy', name, new: n }); break; }
      case 'build-move': {
        const n = await askName(t('v.bl.moveAsk'), BL.folder || '/');
        const to = n === '/' ? '' : n;
        if (n !== null && to !== BL.folder) run('build_file', { op: 'move', name, to });
        break;
      }
      case 'build-delete':
        if (confirm(t('v.bl.deleteBuild', { name }))) run('build_file', { op: 'delete', name });
        break;
    }
  };
  d.oninput = (e) => { if (e.target.classList.contains('bl-q')) { BL.q = e.target.value; draw(); const i = d.querySelector('.bl-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } };
  d.onchange = (e) => { if (e.target.classList.contains('bl-sort')) { BL.sort = e.target.value; draw(); } };
  await load(BL.folder ?? undefined);
  if (r) d.showModal();
}
