// Regex tab, ported from Guia do Exilado (src/app/pages/regex, MIT): builds vendor/stash searches and only copies them
// to the clipboard; the player pastes in the game (Ctrl+F, Ctrl+V). Nothing is sent to the game.
// Three views: Criar (builder in 3 columns), Biblioteca (ready-made searches + details, Personalizar) and Meus RegEx
// (saved searches; favourites form the quick-access order that the in-game F6 menu will use in phase 2).
// Dropped from GdE: the F6 quick menu and its Ajustes tab (needs the overlay and global hotkeys) and the gem-list tab
// GdE no longer shows. GdE's game-language switch is the app language mode: item classes and mods show pt only in 'pt'.
import { SEARCH_LIMIT, VENDOR_CLASSES, VENDOR_GROUPS, buildVendorRegex, optionAllowed } from './vendor-regex.js';
import { REGEX_LIBRARY } from './regex-library.js';
import { clientLang, setClientLang } from './client-lang.js';
import { ATTRS, DROP_CLASSES, buildModSearch, hasMin, mergeModData, modData, modTokens, numberAtLeast, retryData, statLines } from './mod-regex.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { copyText } from './clip.js';
import { t, getLang } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => crypto.randomUUID();
// item class / modifier name as the game shows it in this language mode
const nm = (o) => (getLang() === 'pt' ? o.pt : o.en);

/** GdE ConfigService SEED_STRINGS: added once, on first use. */
// names in the UI language at seeding time (they become the player's own editable data)
const SEED_STRINGS = () => [
  { id: 'seed-ms', name: t('regex.x.bootsWithMovementSpeed'), category: t('camp.vendor'), variants: ['"movement speed"'] },
  { id: 'seed-res', name: t('regex.x.elementalResistances'), category: t('camp.vendor'), variants: ['"to (fire|cold|lightning) res"', '"all elemental res"'] },
  { id: 'seed-life', name: t('regex.x.maximumLife'), category: t('camp.vendor'), variants: ['"to maximum life"'] },
  { id: 'seed-lvl', name: t('regex.x.levelOfGems'), category: t('camp.vendor'), variants: ['"level of all"'] },
];

const GROUP_ICON = { armour: 'shirt', offhand: 'shield', weapon1h: 'sword', weapon2h: 'swords', jewellery: 'gem' };
const MOVE_OPTIONS = [0, 10, 15, 20, 25, 30];
const PROPS = ['rarity', 'defence', 'props'];
const MOD_ORDER = ['damage', 'defmods', 'res', 'speed', 'skills', 'attr', 'other', 'rarity', 'defence', 'props'];
const LIB_SECTIONS = [['favs', 'eco.favorites'], ['all', 'atlas.all'], ['essentials', 'regex.libf.essentials'], ['class', 'regex.libf.class']];

// Module state survives tab switches (renderRegex runs on every visit).
const S = {
  tab: 'vendor',
  classes: new Set(), options: new Set(), modMode: 'any', moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0,
  saveName: '', done: '', modQuery: '',
  libFilter: '', libSection: null, libSel: null,
  savedFilter: '', catFilter: '', filtersOpen: false, importing: null, editing: null, editVariants: '',
  savedOpen: new Set(), dragId: null, delArmed: '',
  // GdE 0.6.6 builders for tablets, relics and item bases (category of the Criar view)
  cat: 'vendor', mod: { tablet: null, relic: null, base: null }, baseQuery: '', statQuery: '',
};
const emptyMod = (cls = 'rings', allMods = false) => ({ cls, bases: [], attr: '', rarity: [], mods: {}, mode: 'any', minUses: 0, minItemLevel: 0, allMods });
for (const k of ['tablet', 'relic', 'base']) S.mod[k] = emptyMod();
let root = null;
let ctx = null;

/** Opens the Criar view on a builder category next time the tab renders (a guide's "Montar busca" button). */
export function selectRegexCat(cat) {
  if (!['vendor', 'tablet', 'relic', 'base'].includes(cat)) return;
  S.tab = 'vendor';
  S.cat = cat;
}

// ---------------------------------------------------------------- saved searches (localStorage gde.regex.saved)
let savedList = null;
function getSaved() {
  if (savedList) return savedList;
  const raw = load('regex.saved', []);
  savedList = Array.isArray(raw) ? raw.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && Array.isArray(s.variants) && s.variants.every((v) => typeof v === 'string'))
    .map((s) => (typeof s.category === 'string' ? s : { ...s, category: '' })) : [];
  if (!load('regex.seeded', false)) {
    savedList = [...SEED_STRINGS(), ...savedList];
    save('regex.saved', savedList);
    save('regex.seeded', true);
  }
  return savedList;
}
/** Saves a search; the same search saved again updates the entry it already has (GdE 0.7.0: no duplicates). */
function addSaved(entry) {
  const key = entry.variants.join('\n');
  const old = getSaved().find((s) => s.variants.join('\n') === key);
  const next = old ? { ...old, name: entry.name, fav: entry.fav || old.fav } : entry;
  setSaved([next, ...getSaved().filter((s) => s !== old)]);
}
function setSaved(list) {
  savedList = list;
  if (!save('regex.saved', list)) ctx?.toast(t('regex.x.couldNotSaveBrowser'), false, true);
  paint();
}
const isQuick = (s) => s.fav && s.variants.length;

// ---------------------------------------------------------------- builder (Criar)
const result = () => buildVendorRegex({ ...S, lang: clientLang() });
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
  // GdE 0.6.6: with a class picked, modifiers that class never has are hidden (Spirit on boots...)
  const groups = MOD_ORDER.map((id) => VENDOR_GROUPS.find((g) => g.id === id)).filter(Boolean)
    .map((g) => ({ ...g, options: g.options.filter((o) => optionAllowed(S.classes, g.id, o.id)) })).filter((g) => g.options.length);
  if (!q) return groups;
  return groups
    .map((g) => ({ ...g, options: g.options.filter((o) => o.en.toLowerCase().includes(q) || o.pt.toLowerCase().includes(q)) }))
    .filter((g) => g.options.length);
}

function picked() {
  const pick = (groups, has, kind) => groups.flatMap((g) => g.options.filter((o) => has(g.id, o.id)).map((o) => ({ kind, group: g.id, id: o.id, name: nm(o) })));
  const all = pick(VENDOR_GROUPS, isOn, 'm');
  return {
    classes: pick(VENDOR_CLASSES, (_g, id) => S.classes.has(id), 'c'),
    mods: all.filter((m) => !PROPS.includes(m.group)),
    props: all.filter((m) => PROPS.includes(m.group)),
  };
}

const moveText = (n) => t('regex.explain.move', { n });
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

/** A search longer than the game's box is not copied: the game would cut it (GdE 0.7.0). */
const writeClip = (text) => {
  if (text.length > SEARCH_LIMIT) { ctx?.toast(t('regex.tooLong', { n: text.length, max: SEARCH_LIMIT }), false, true); return Promise.resolve(false); }
  return copyText(text, ctx?.toast);
};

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
  addSaved({ id: uid(), name, category: t('camp.vendor'), variants: [text], fav });
}

// ---------------------------------------------------------------- tablets, relics and item bases (GdE 0.6.6 mod-regex)
const MOD_RARITIES = { tablet: ['rare', 'magic', 'normal'], relic: [], base: ['rare', 'magic', 'normal'] };
// the base builder keeps one shield file (regex/shields.json, split by attribute), so its class matches every 1.0 shield class
const ANY_SHIELD = { id: 'shields', en: 'Shields', pt: 'Escudos', pattern: 's: (sh|tow|cre|targ)', ptPattern: 'm: esc' };
const SPLIT_SHIELD_IDS = ['tower', 'crest', 'targes'];
const BASE_CLASSES = () => [...VENDOR_CLASSES.flatMap((g) => g.options).filter((c) => !SPLIT_SHIELD_IDS.includes(c.id)).map((c) => (c.id === 'shields' ? ANY_SHIELD : c)), ...DROP_CLASSES];
const modSel = () => S.mod[S.cat];
const modFile = () => (S.cat === 'base' ? modSel().cls : S.cat);
const allMods = () => S.cat === 'base' && !!modSel().allMods;
/** Files the builder needs: the class's, plus every equipment class with "all equipment" on (GdE 0.8.4). */
const modFiles = () => (allMods() ? [modFile(), ...BASE_CLASSES().map((c) => c.id).filter((id) => id !== modFile())] : [modFile()]);
const ownLoaded = () => { const d = modData(modFile(), () => paint()); return d && !d.error ? d : null; };
/** The class's data, or merged with every class (null until all have loaded: a missing one would leave lines out of the token check). */
function modLoaded() {
  const own = ownLoaded();
  if (!own || !allMods()) return own;
  const list = modFiles().map((id) => modData(id, () => paint()));
  return list.every((d) => d && !d.error) ? mergeModData(own, list) : null;
}
const rarityOpt = (id) => VENDOR_GROUPS.find((g) => g.id === 'rarity').options.find((o) => o.id === id);
const optText = (o) => (clientLang() === 'pt' ? o.ptPattern ?? o.pattern : o.pattern);
/** Short label of a tablet or relic type (the full name is long and repeated). */
const typeName = (b) => nm(b).replace(/^Relíquia: |^Tábua (de |do |da )?| (Tablet|Relic)$/g, '').replace(/^./, (c) => c.toUpperCase());

function modView() {
  const kind = S.cat;
  const sel = modSel();
  const data = modLoaded();
  const failed = modFiles().some((id) => modData(id)?.error);
  const lines = data ? statLines(data) : [];
  const own = ownLoaded();
  const ownKeys = new Set(own ? statLines(own).map((l) => l.key) : []);
  const chosen = (data?.bases ?? []).filter((b) => sel.bases.includes(b.en));
  // only the stats the chosen types, bases or attribute can have
  const subs = new Set(chosen.map((b) => b.sub).filter(Boolean));
  if (!subs.size && sel.attr) subs.add(sel.attr);
  const possible = allMods() ? lines : lines.filter((l) => !subs.size || !l.subs.length || l.subs.some((s) => subs.has(s)));
  const q = S.statQuery.trim().toLowerCase();
  const shown = possible.filter((l) => !q || l.en.toLowerCase().includes(q) || l.pt.toLowerCase().includes(q)).sort((a, b) => nm(a).localeCompare(nm(b)));
  const pickedLines = possible.filter((l) => l.key in sel.mods);
  const r = modResult(data, chosen, pickedLines);
  const needBoth = sel.mode === 'affix' && pickedLines.length > 0 && !(pickedLines.some((l) => l.gen === 1) && pickedLines.some((l) => l.gen === 2));
  const usedAttrs = ATTRS.filter((a) => own?.bases.some((b) => b.sub === a));
  const bq = S.baseQuery.trim().toLowerCase();
  const baseList = (own?.bases ?? []).filter((b) => (!sel.attr || b.sub === sel.attr) && (!bq || nm(b).toLowerCase().includes(bq)));
  const btn = (on, act, attrs, label, cls = 'rx-eq') => `<button type="button" class="${cls}" aria-pressed="${on}" data-act="${act}" ${attrs}>${label}</button>`;
  const first = kind === 'base' ? `
      <select class="rx-sel" data-in="modCls" aria-label="${t('regex.x.mod.class')}">${BASE_CLASSES().map((c) => `<option value="${c.id}" ${c.id === sel.cls ? 'selected' : ''}>${esc(nm(c))}</option>`).join('')}</select>
      ${usedAttrs.length ? `<div class="chips">${btn(!sel.attr, 'mod-attr', 'data-v=""', t('regex.any'), 'rx-eq sm')}${usedAttrs.map((a) => btn(sel.attr === a, 'mod-attr', `data-v="${a}"`, t('regex.x.attr.' + a), 'rx-eq sm')).join('')}</div>` : ''}
      <input class="rx-search" type="search" data-in="baseQuery" placeholder="${t('regex.x.mod.searchBase')}" value="${esc(S.baseQuery)}" aria-label="${t('regex.x.mod.searchBase')}">
      <div class="rx-grid2" data-scroll="bases">${baseList.map((b) => btn(sel.bases.includes(b.en), 'mod-base', `data-v="${esc(b.en)}"`, esc(nm(b)))).join('') || `<p class="muted">${t(own ? 'map.noMatch' : 'regex.x.mod.loading')}</p>`}</div>`
    : `<div class="rx-grid3">${(data?.bases ?? []).map((b) => btn(sel.bases.includes(b.en), 'mod-base', `data-v="${esc(b.en)}" title="${esc(nm(b))}"`, esc(typeName(b)))).join('')}</div>`;
  const rar = MOD_RARITIES[kind].map(rarityOpt);
  const groups = [1, 2].map((gen) => ({ gen, list: shown.filter((l) => l.gen === gen) })).filter((g) => g.list.length);
  const stat = (l) => {
    const on = l.key in sel.mods;
    const other = allMods() && !ownKeys.has(l.key);
    return `<div class="rx-stat${other ? ' other' : ''}"><button type="button" class="rx-ck" role="checkbox" aria-checked="${on}" data-act="mod-stat" data-key="${esc(l.key)}" ${other ? `title="${esc(t('regex.x.mod.otherHint'))}"` : ''}><span class="rx-box">${on ? gi('check', 12, 3) : ''}</span>${esc(nm(l))}</button>
      ${on && hasMin(l) ? `<label class="rx-min">${t('regex.x.mod.min')} <input type="number" min="0" data-in="modMin" data-key="${esc(l.key)}" value="${sel.mods[l.key] || ''}" placeholder="—" title="${esc(t('regex.x.mod.upTo', { n: l.max }))}"></label>` : ''}</div>`;
  };
  const sug = modName(chosen, pickedLines);
  return `<div class="rx-vendor">
    <section class="rx-col" data-scroll="mfirst"><h3>${t('regex.x.mod.first.' + kind)}</h3>${first}
      ${rar.length ? `<div class="rx-grp"><h4>${t('regex.x.mod.rarity')}</h4><div class="chips">${rar.map((o) => btn(sel.rarity.includes(o.id), 'mod-rar', `data-v="${o.id}"`, esc(nm(o)), `rx-eq sm${o.id === 'magic' ? ' r-magic' : o.id === 'rare' ? ' r-rare' : ''}`)).join('')}</div></div>` : ''}
      ${kind === 'tablet' ? `<div class="rx-levels"><label>${t('regex.x.mod.uses')} <input type="number" min="0" max="100" data-in="minUses" value="${sel.minUses || ''}" placeholder="—"></label></div>` : ''}
      ${kind === 'base' ? `<div class="rx-levels"><label>${t('regex.vendor.minIlvl')} <input type="number" min="0" max="100" data-in="modIlvl" value="${sel.minItemLevel || ''}" placeholder="—"></label></div>` : ''}
    </section>
    <section class="rx-col" data-scroll="mstats">
      <div class="rx-col-head"><h3>${t('regex.sec.mods')}</h3>
        <div class="seg" role="radiogroup" aria-label="${t('regex.x.combineModifiers')}">
          ${['any', 'all', 'affix'].map((m) => `<button type="button" role="radio" aria-checked="${sel.mode === m}" data-act="mod-mode" data-v="${m}" ${m === 'affix' ? `title="${esc(t('regex.x.mod.affixHint'))}"` : ''}>${t(m === 'any' ? 'regex.vendor.any' : m === 'all' ? 'atlas.all' : 'regex.x.mod.affix')}</button>`).join('')}
        </div></div>
      ${kind === 'base' ? `<label class="rx-allmods" title="${esc(t('regex.x.mod.allModsHint'))}"><input type="checkbox" data-act="mod-allmods" ${sel.allMods ? 'checked' : ''}> ${t('regex.x.mod.allMods')}</label>` : ''}
      <input class="rx-search" type="search" data-in="statQuery" placeholder="${t('regex.modSearch')}" value="${esc(S.statQuery)}" aria-label="${t('regex.x.searchModifier')}">
      ${groups.map((g) => `<div class="rx-grp"><h4>${t(g.gen === 1 ? 'regex.x.mod.prefix' : 'regex.x.mod.suffix')}</h4>${g.list.map(stat).join('')}</div>`).join('')
        || (failed ? `<p class="rx-warn">${t('regex.x.mod.failed')}</p><button type="button" class="btn sm" data-act="mod-retry">${t('regex.x.mod.retry')}</button>` : `<p class="muted">${t(data ? 'map.noMatch' : 'regex.x.mod.loading')}</p>`)}
    </section>
    <section class="rx-col rx-summary" data-scroll="msum">
      <div class="rx-col-head"><h3>${t('mp.q.result')}</h3>${r.text ? `<button type="button" class="linkish" data-act="mod-reset">${t('regex.none')}</button>` : ''}</div>
      <p class="label">${sel.mode === 'all' ? t('regex.x.allTheModifiers') : sel.mode === 'affix' ? t('regex.x.mod.sAffix') : t('regex.x.atLeastOneOf')}</p>
      ${pickedLines.length ? `<ul class="rx-list">${pickedLines.map((l) => `<li><span>✓ ${esc(nm(l))}${sel.mods[l.key] ? ` (${t('regex.x.mod.min')} ${sel.mods[l.key]})` : ''}</span>${rmBtn('mod-stat', `data-key="${esc(l.key)}"`)}</li>`).join('')}</ul>` : `<p class="muted">${t('regex.s.noMods')}</p>`}
      <div class="rx-block">
        <div class="rx-top"><p class="label">${t('regex.x.generatedRegex')}</p>${count(r.text.length, r.over)}</div>
        <div class="rx-out${r.text ? '' : ' empty'}">${esc(r.text || t('regex.rxPlaceholder'))}</div>
        ${needBoth ? `<p class="rx-warn">${t('regex.x.mod.needBoth')}</p>` : ''}
        ${r.over ? `<p class="rx-warn">${t('regex.tooLong')}</p>` : ''}
      </div>
      <button type="button" class="btn primary rx-wide${S.done === 'copy' ? ' ok' : ''}" data-act="mod-copy" ${r.text ? '' : 'disabled'}>${gi(S.done === 'copy' ? 'check' : 'copy', 17)} ${S.done === 'copy' ? t('set.obs.copied') : t('regex.copyRegex')}</button>
      <p class="label">${t('regex.x.searchName')}</p>
      <input class="rx-name" data-in="saveName" maxlength="80" placeholder="${esc(sug)}" value="${esc(S.saveName)}" aria-label="${t('regex.x.searchName')}">
      <div class="rx-save">
        <button type="button" class="btn${S.done === 'save' ? ' ok' : ''}" data-act="mod-save" ${r.text ? '' : 'disabled'}>${gi(S.done === 'save' ? 'check' : 'bookmark', 17)} ${S.done === 'save' ? t('regex.savedBtn') : t('regex.saveRegex')}</button>
        <button type="button" class="btn rx-star${S.done === 'star' ? ' ok' : ''}" data-act="mod-save-fav" ${r.text ? '' : 'disabled'} title="${t('regex.x.alsoSaveAsA')}" aria-label="${t('regex.x.saveAsFavourite')}">${gi(S.done === 'star' ? 'check' : 'star', 18)}</button>
      </div>
    </section>
  </div>`;
}

/** The search of the current tablet / relic / base builder: { text, over }. */
function modResult(data, chosen, pickedLines) {
  const sel = modSel();
  if (!data) return { text: '', over: false };
  const tokens = modTokens(data, clientLang());
  const required = [];
  if (chosen.length) required.push(chosen.map((b) => tokens.base(b.en)).join('|'));
  // a base token is only unique inside its class ("gold" is in other items too): the class always goes along
  if (S.cat === 'base') { const cls = BASE_CLASSES().find((c) => c.id === sel.cls); if (cls) required.push(optText(cls)); }
  required.push(MOD_RARITIES[S.cat].filter((id) => sel.rarity.includes(id)).map((id) => optText(rarityOpt(id))).join('|'));
  if (S.cat === 'tablet' && sel.minUses > 0) required.push(clientLang() === 'pt' ? `restam ${numberAtLeast(sel.minUses)} util` : `${numberAtLeast(sel.minUses)} uses rem`);
  if (S.cat === 'base' && sel.minItemLevel > 0) required.push(`${clientLang() === 'pt' ? 'do item: ' : 'm level: '}${numberAtLeast(sel.minItemLevel)}`);
  // "1 of each" needs both sides; a class alone is not worth a search
  if (sel.mode === 'affix' && pickedLines.length && !(pickedLines.some((l) => l.gen === 1) && pickedLines.some((l) => l.gen === 2))) return { text: '', over: false };
  const something = pickedLines.length || chosen.length || sel.rarity.length || sel.minUses || sel.minItemLevel;
  return something ? buildModSearch({ required, picked: pickedLines.map((l) => ({ key: l.key, gen: l.gen, min: sel.mods[l.key] })), mode: sel.mode }, tokens) : { text: '', over: false };
}
function modName(chosen, pickedLines) {
  const head = chosen.map((b) => (S.cat === 'base' ? nm(b) : typeName(b)));
  if (!head.length && S.cat === 'base') { const c = BASE_CLASSES().find((x) => x.id === modSel().cls); if (c) head.push(nm(c)); }
  const mods = pickedLines.map((l) => nm(l));
  const short = (l, sep) => (l.length > 2 ? `${l.slice(0, 2).join(sep)} +${l.length - 2}` : l.join(sep));
  return [short(head, ', '), short(mods, ' + ')].filter(Boolean).join(' — ').slice(0, 80) || t('regex.x.cat.' + S.cat);
}
function modCurrent() {
  const data = modLoaded();
  const sel = modSel();
  const lines = data ? statLines(data) : [];
  const chosen = (data?.bases ?? []).filter((b) => sel.bases.includes(b.en));
  const subs = new Set(chosen.map((b) => b.sub).filter(Boolean));
  if (!subs.size && sel.attr) subs.add(sel.attr);
  const pickedLines = lines.filter((l) => (allMods() || !subs.size || !l.subs.length || l.subs.some((s) => subs.has(s))) && l.key in sel.mods);
  return { data, chosen, pickedLines, r: modResult(data, chosen, pickedLines) };
}
function modSave(fav) {
  const { chosen, pickedLines, r } = modCurrent();
  if (!r.text) return;
  confirmBtn(fav ? 'star' : 'save');
  addSaved({ id: uid(), kind: S.cat, name: (S.saveName.trim() || modName(chosen, pickedLines)).slice(0, 80), category: t('regex.x.cat.' + S.cat), variants: [r.text], fav });
}
function modClick(act, b) {
  const sel = modSel();
  const v = b.dataset.v;
  const flip = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  switch (act) {
    case 'mod-base': sel.bases = flip(sel.bases, v); break;
    case 'mod-rar': sel.rarity = flip(sel.rarity, v); break;
    case 'mod-attr': sel.attr = v; sel.bases = []; break;
    case 'mod-stat': { const k = b.dataset.key; if (k in sel.mods) delete sel.mods[k]; else sel.mods[k] = 0; break; }
    case 'mod-mode': sel.mode = v; break;
    case 'mod-reset': S.mod[S.cat] = emptyMod(sel.cls, sel.allMods); break;
    case 'mod-retry': modFiles().forEach((id) => { if (modData(id)?.error) retryData(id); }); break;
    case 'mod-allmods': {
      // back to the class's own list: picks from other equipment would stay hidden in the search, so they go
      const on = !sel.allMods;
      if (!on) { const own = ownLoaded(); const keys = new Set(own ? statLines(own).map((l) => l.key) : []); sel.mods = Object.fromEntries(Object.entries(sel.mods).filter(([k]) => keys.has(k))); }
      sel.allMods = on;
      break;
    }
    case 'mod-copy': { const { r } = modCurrent(); if (r.text) void writeClip(r.text).then((ok) => { if (ok) { confirmBtn('copy'); paint(); } }); return true; }
    case 'mod-save': modSave(false); return true;
    case 'mod-save-fav': modSave(true); return true;
    default: return false;
  }
  paint();
  return true;
}

// ---------------------------------------------------------------- library (Biblioteca)
function libAll() {
  const favs = getSaved().filter(isQuick);
  const order = (text) => favs.findIndex((s) => s.variants.includes(text));
  // the search in the game client's language (each library entry has both)
  return REGEX_LIBRARY.map((e) => { const text = clientLang() === 'pt' ? e.textPt : e.text; return { ...e, text, fav: order(text) >= 0, favOrder: order(text) }; });
}
function libItems() {
  const q = S.libFilter.trim().toLowerCase();
  const sec = S.libSection;
  let list = libAll().filter((e) => sec === 'all' || (sec === 'favs' ? e.fav : e.section === sec));
  if (sec === 'favs') list = [...list].sort((a, b) => a.favOrder - b.favOrder);
  return list.filter((e) => !q || e.name.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q) || e.text.toLowerCase().includes(q));
}
function libDetail(e) {
  const classes = VENDOR_CLASSES.flatMap((g) => g.options).filter((o) => e.sel.classes?.includes(o.id)).map(nm);
  const mods = VENDOR_GROUPS.flatMap((g) => g.options.filter((o) => e.sel.mods?.includes(g.id + ':' + o.id)).map(nm));
  if (e.sel.moveSpeed) mods.unshift(t('regex.vendor.move'));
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
    setSaved([{ id: uid(), name: e.name, category: t('regex.tab.library'), variants: [e.text], fav: true }, ...getSaved()]);
    ctx?.toast(t('regex.lib.savedOk'));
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
  if (await writeClip(JSON.stringify({ app: 'guia-do-exilado', kind: 'regex-collection', items }))) ctx?.toast(t('regex.saved.exported'));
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
    ctx?.toast(t('regex.saved.imported', { n: items.length }));
  } catch {
    ctx?.toast(t('regex.x.invalidTextPasteA'), false, true);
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
  if (text && (await writeClip(text))) ctx?.toast(t('regex.copied'));
}

// ---------------------------------------------------------------- views
const count = (n, over) => `<span class="rx-count num${over ? ' over' : ''}">${n}/${SEARCH_LIMIT}</span>`;
const rmBtn = (act, extra = '') => `<button type="button" class="rx-x" data-act="${act}" ${extra} aria-label="${t('mp.remove')}">×</button>`;

function vendorView() {
  const r = result();
  const pk = picked();
  const hot = hotSet();
  const q = S.modQuery.trim();
  const groups = modsFiltered();
  const sug = suggestedName();
  const equip = VENDOR_CLASSES.map((g) => `
    <div class="rx-grp"><h4>${gi(GROUP_ICON[g.id], 15)} ${esc(nm(g))}</h4><div class="rx-grid3">
      ${g.options.map((c) => `<button type="button" class="rx-eq" aria-pressed="${S.classes.has(c.id)}" data-act="class" data-id="${c.id}" title="${esc(c.pattern)}">${esc(nm(c))}</button>`).join('')}
    </div></div>`).join('');
  const mods = groups.map((g) => `
    <div class="rx-grp"><h4>${esc(nm(g))} <button type="button" class="rx-all" data-act="all" data-g="${g.id}">${allOn('m', g) ? t('regex.none') : t('regex.all')}</button></h4><div class="rx-grid2">
      ${g.options.map((op) => `<button type="button" class="rx-ck${hot.has(g.id + ':' + op.id) ? ' hot' : ''}${op.id === 'magic' && g.id === 'rarity' ? ' r-magic' : ''}${op.id === 'rare' && g.id === 'rarity' ? ' r-rare' : ''}" role="checkbox" aria-checked="${isOn(g.id, op.id)}" data-act="opt" data-g="${g.id}" data-id="${op.id}" title="${esc(op.pattern)}"><span class="rx-box">${isOn(g.id, op.id) ? gi('check', 12, 3) : ''}</span>${esc(nm(op))}</button>`).join('')}
    </div></div>`).join('');
  const extras = !q ? `
    <div class="rx-grp"><h4>${t('regex.vendor.move')} ${hot.has('move') ? `<span class="rx-hot">${t('regex.hot')}</span>` : ''}</h4><div class="chips">
      ${MOVE_OPTIONS.map((m) => `<button type="button" class="rx-eq sm" aria-pressed="${S.moveSpeed === m}" data-act="move" data-n="${m}">${m ? m + '%+' : t('regex.any')}</button>`).join('')}
    </div></div>
    <div class="rx-levels">
      <label>${t('regex.vendor.minIlvl')} <input type="number" min="0" max="99" data-in="minItemLevel" value="${S.minItemLevel || ''}" placeholder="—"></label>
      <label>${t('regex.vendor.maxReq')} <input type="number" min="0" max="99" data-in="maxReqLevel" value="${S.maxReqLevel || ''}" placeholder="—"></label>
    </div>` : !groups.length ? `<p class="muted">${t('map.noMatch')}</p>` : '';
  const anyMod = pk.props.length || pk.mods.length || S.moveSpeed || S.minItemLevel || S.maxReqLevel;
  const li = (text, act, extra = '') => `<li><span>✓ ${esc(text)}</span>${rmBtn(act, extra)}</li>`;
  return `<div class="rx-vendor">
    <section class="rx-col" data-scroll="equip"><h3>${t('regex.sec.equip')}</h3>${equip}</section>
    <section class="rx-col" data-scroll="mods">
      <div class="rx-col-head"><h3>${t('regex.sec.mods')}</h3>
        <div class="seg" role="radiogroup" aria-label="${t('regex.x.combineModifiers')}">
          <button type="button" role="radio" aria-checked="${S.modMode === 'any'}" data-act="mode" data-v="any">${t('regex.vendor.any')}</button>
          <button type="button" role="radio" aria-checked="${S.modMode === 'all'}" data-act="mode" data-v="all">${t('atlas.all')}</button>
        </div></div>
      <input class="rx-search" type="search" data-in="modQuery" placeholder="${t('regex.modSearch')}" value="${esc(S.modQuery)}" aria-label="${t('regex.x.searchModifier')}">
      ${mods}${extras}
    </section>
    <section class="rx-col rx-summary" data-scroll="sum">
      <div class="rx-col-head"><h3>${t('mp.q.result')}</h3>${r.text ? `<button type="button" class="linkish" data-act="reset">${t('regex.none')}</button>` : ''}</div>
      <p class="label">${t('regex.sec.equip')}</p>
      ${pk.classes.length ? `<div class="rx-tags">${pk.classes.map((c) => `<span class="rx-tag">${esc(c.name)} ${rmBtn('class', `data-id="${c.id}"`)}</span>`).join('')}</div>` : `<p class="muted">${t('regex.anyEquip')}</p>`}
      <p class="label">${S.modMode === 'all' ? t('regex.x.allTheModifiers') : t('regex.x.atLeastOneOf')}</p>
      ${anyMod ? `<ul class="rx-list">
        ${S.moveSpeed ? li(moveText(S.moveSpeed), 'move', 'data-n="0"') : ''}
        ${[...pk.props, ...pk.mods].map((m) => li(m.name, 'opt', `data-g="${m.group}" data-id="${m.id}"`)).join('')}
        ${S.minItemLevel ? li(t('regex.explain.ilvl', { n: S.minItemLevel }), 'clear-ilvl') : ''}
        ${S.maxReqLevel ? li(t('regex.explain.req', { n: S.maxReqLevel }), 'clear-req') : ''}
      </ul>` : `<p class="muted">${t('regex.s.noMods')}</p>`}
      <div class="rx-block">
        <div class="rx-top"><p class="label">${t('regex.x.generatedRegex')}</p>${count(r.text.length, r.over)}</div>
        <div class="rx-out${r.text ? '' : ' empty'}">${esc(r.text || t('regex.rxPlaceholder'))}</div>
        ${r.over ? `<p class="rx-warn">${t('regex.tooLong')}</p>` : ''}
      </div>
      <button type="button" class="btn primary rx-wide${S.done === 'copy' ? ' ok' : ''}" data-act="copy-now" ${r.text ? '' : 'disabled'}>${gi(S.done === 'copy' ? 'check' : 'copy', 17)} ${S.done === 'copy' ? t('set.obs.copied') : t('regex.copyRegex')}</button>
      <p class="label">${t('regex.x.searchName')}</p>
      <input class="rx-name" data-in="saveName" maxlength="80" placeholder="${esc(sug || t('common.name'))}" value="${esc(S.saveName)}" aria-label="${t('regex.x.searchName')}">
      <div class="rx-save">
        <button type="button" class="btn${S.done === 'save' ? ' ok' : ''}" data-act="save" ${r.text ? '' : 'disabled'}>${gi(S.done === 'save' ? 'check' : 'bookmark', 17)} ${S.done === 'save' ? t('regex.savedBtn') : t('regex.saveRegex')}</button>
        <button type="button" class="btn rx-star${S.done === 'star' ? ' ok' : ''}" data-act="save-fav" ${r.text ? '' : 'disabled'} title="${t('regex.x.alsoSaveAsA')}" aria-label="${t('regex.x.saveAsFavourite')}">${gi(S.done === 'star' ? 'check' : 'star', 18)}</button>
      </div>
    </section>
  </div>`;
}

function libraryView() {
  const items = libItems();
  const e = items.find((x) => x.id === S.libSel) ?? items[0] ?? null;
  const star = (x, size) => `<button type="button" class="icon-btn sm rx-fav" aria-pressed="${x.fav}" data-act="lib-star" data-id="${x.id}" title="${t('regex.lib.save')}" aria-label="${t('regex.x.favourite')}">${gi('star', size)}</button>`;
  let detail = '';
  if (e) {
    const d = libDetail(e);
    detail = `<div class="rx-d-head"><span class="rx-ic big">${gi(e.icon, 26, 1.5)}</span><div><h3>${esc(e.name)}</h3><small>${e.section === 'class' ? t('regex.libf.class') : t('regex.libf.essentials')}</small></div>${star(e, 22)}</div>
      <p class="muted">${esc(e.desc)}</p>
      <p class="label">${t('regex.x.equipment')}</p><p class="rx-d-eq">${esc(d.classes.length ? d.classes.join(', ') : t('regex.anyEquip'))}</p>
      ${d.mods.length ? `<p class="label">${t('regex.sec.mods')}</p><ul class="rx-list">${d.mods.map((m) => `<li><span>✓ ${esc(m)}</span></li>`).join('')}</ul>` : ''}
      <div class="rx-block"><div class="rx-top"><p class="label">Regex</p>${count(e.text.length, e.text.length > SEARCH_LIMIT)}</div><div class="rx-out">${esc(e.text)}</div></div>
      <div class="rx-d-btns">
        <button type="button" class="btn primary" data-act="copy-lib" data-id="${e.id}">${gi('copy', 17)} ${t('regex.copy')}</button>
        <button type="button" class="btn" data-act="customize" data-id="${e.id}">${gi('edit', 16)} ${t('regex.lib.customize')}</button>
      </div>
      <p class="rx-d-fav${e.fav ? ' on' : ''}">${gi('star', 15)} ${e.fav ? t('regex.x.favouriteShowsInMy') : t('regex.x.favouriteItToPut')}</p>`;
  }
  return `<div class="rx-lib">
    <div class="rx-lib-top">
      <div class="seg" role="radiogroup" aria-label="${t('regex.x.section')}">${LIB_SECTIONS.map(([k, key]) => `<button type="button" role="radio" aria-checked="${S.libSection === k}" data-act="lib-sec" data-v="${k}">${k === 'favs' ? gi('star', 14) + ' ' : ''}${t(key)}</button>`).join('')}</div>
      <input class="rx-search" type="search" data-in="libFilter" placeholder="${t('regex.lib.filter')}" value="${esc(S.libFilter)}" aria-label="${t('regex.x.searchTheLibrary')}">
    </div>
    <div class="rx-lib-body">
      <div class="panel rx-lib-list">
        <div class="rx-lib-cols label"><span>${t('regex.x.searchName')}</span><span>${t('regex.x.actions')}</span></div>
        <div class="rx-lib-scroll" data-scroll="lib">
          ${items.map((x) => `<div class="rx-lib-row${e?.id === x.id ? ' sel' : ''}" data-act="lib-sel" data-id="${x.id}">
            <span class="rx-ic">${gi(x.icon, 20)}</span><b>${esc(x.name)}</b>${star(x, 18)}
            <button type="button" class="icon-btn sm" data-act="copy-lib" data-id="${x.id}" title="${t('regex.copy')}" aria-label="${t('regex.copy')}">${gi('copy', 18)}</button>
          </div>`).join('') || `<p class="muted">${t('regex.x.noSearchMatchesThis')}</p>`}
        </div>
        <p class="rx-lib-count muted">${t('regex.lib.count', { n: items.length })}</p>
      </div>
      <aside class="panel rx-lib-detail">${detail || `<p class="muted">${t('regex.x.nothingToShow')}</p>`}</aside>
    </div>
  </div>`;
}

function savedView() {
  const quick = quickList();
  const others = otherList();
  const cats = categories();
  const ed = S.editing;
  const codes = (s) => (S.savedOpen.has(s.id) ? s.variants.map((v) => `<code>${esc(v)}</code>`).join('') : '');
  const rxBtn = (s) => `<button type="button" class="icon-btn sm rx-code" aria-pressed="${S.savedOpen.has(s.id)}" data-act="show-rx" data-id="${s.id}" title="${t('regex.showRx')}" aria-label="${t('regex.x.showTheRegex')}">&lt;/&gt;</button>`;
  const actions = (s, del) => `${rxBtn(s)}
    <button type="button" class="icon-btn sm rx-fav" aria-pressed="${!!s.fav}" data-act="fav" data-id="${s.id}" title="${t('regex.x.favouriteQuickAccess')}" aria-label="${t('regex.x.favourite2')}">${gi('star', 19)}</button>
    <button type="button" class="icon-btn sm" data-act="copy-saved" data-id="${s.id}" title="${t('regex.copy')}" aria-label="${t('regex.copy')}">${gi('copy', 18)}</button>
    <button type="button" class="icon-btn sm" data-act="edit" data-id="${s.id}" title="${t('tools.edit')}" aria-label="${t('tools.edit')}">${gi('edit', 17)}</button>
    ${del ? (S.delArmed === s.id ? `<button type="button" class="btn sm danger rx-del" data-act="del" data-id="${s.id}">${t('regex.deleteConfirm')}</button>` : `<button type="button" class="icon-btn sm rx-del" data-act="del" data-id="${s.id}" title="${t('regex.delete')}" aria-label="${t('regex.delete')}">${gi('trash', 17)}</button>`) : ''}`;
  const lines = S.editVariants.split(/\r?\n/);
  return `<div class="rx-saved">
    <div class="rx-toolbar">
      <div class="rx-s-search">${gi('search', 18)}
        <input type="search" data-in="savedFilter" placeholder="${t('regex.saved.filterLong')}" value="${esc(S.savedFilter)}" aria-label="${t('regex.x.filterSavedSearches')}">
        <span class="sep"></span>
        <div class="rx-filt">
          <button type="button" class="btn ghost sm${S.catFilter ? ' on' : ''}" data-act="filters" aria-expanded="${S.filtersOpen}">${gi('sliders', 16)} ${esc(S.catFilter || t('regex.filters'))} ${gi('chevronDown', 14)}</button>
          ${S.filtersOpen ? `<div class="rx-filt-menu" role="menu">
            <button type="button" role="menuitemradio" aria-checked="${!S.catFilter}" data-act="cat" data-v="">${t('regex.allCats')}</button>
            ${cats.map((c) => `<button type="button" role="menuitemradio" aria-checked="${S.catFilter === c}" data-act="cat" data-v="${esc(c)}">${esc(c)}</button>`).join('')}
          </div>` : ''}
        </div>
      </div>
      <button type="button" class="btn" data-act="export">${gi('download', 17).replace('class="ico"', 'class="ico rx-up"')} ${t('map.profile.export')}</button>
      <button type="button" class="btn" data-act="import-open">${gi('download', 17)} ${t('map.profile.import')}</button>
      <button type="button" class="btn primary" data-act="new">${gi('plus', 17)} ${t('regex.saved.new')}</button>
    </div>
    ${S.importing !== null ? `<div class="panel rx-editor">
      <label>${t('regex.saved.importPh')}<textarea rows="3" data-in="importing">${esc(S.importing)}</textarea></label>
      <div class="rx-ed-actions"><button type="button" class="btn sm" data-act="import-cancel">${t('common.cancel')}</button><button type="button" class="btn sm primary" data-act="import">${t('map.profile.import')}</button></div>
    </div>` : ''}
    ${ed ? `<div class="panel rx-editor">
      <div class="rx-row2"><label>${t('common.name')}<input data-in="edit.name" value="${esc(ed.name)}"></label><label>${t('regex.saved.category')}<input data-in="edit.category" value="${esc(ed.category)}"></label></div>
      <label>${t('regex.saved.variants')}<textarea rows="4" data-in="editVariants">${esc(S.editVariants)}</textarea></label>
      <div class="rx-var-counts">${lines.map((v, i) => (v.trim() ? `<span class="rx-count num${v.trim().length > SEARCH_LIMIT ? ' over' : ''}">${i + 1}: ${v.trim().length}/${SEARCH_LIMIT}</span>` : '')).join('')}</div>
      <div class="rx-ed-actions"><button type="button" class="btn sm" data-act="edit-cancel">${t('common.cancel')}</button><button type="button" class="btn sm primary" data-act="edit-save" ${ed.name.trim() ? '' : 'disabled'}>${t('common.save')}</button></div>
    </div>` : ''}
    <div class="rx-sec">${gi('star', 22)}<h3>${t('regex.quick.title')}</h3><span class="muted">${t('regex.items', { n: quick.length })}</span><i></i></div>
    <p class="rx-sec-sub muted">${t('regex.x.yourFavouritesInThe')}</p>
    <div class="rx-rows">
      ${quick.map((s, i) => `<div class="rx-row${S.dragId === s.id ? ' drag' : ''}" draggable="true" data-drag="${s.id}">
        <span class="rx-grab" title="${t('regex.x.dragToReorder')}"><svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg></span>
        <span class="rx-no num${s.no > 9 ? ' off' : ''}">${s.no <= 9 ? s.no : '·'}</span>
        <span class="rx-ic">${gi(iconFor(s.name), 20)}</span>
        <div class="rx-txt"><b>${esc(s.name)}</b>${s.variants.length > 1 ? `<small>${t('regex.quick.variants', { n: s.variants.length })}</small>` : ''}${codes(s)}</div>
        <span class="rx-mv">
          <button type="button" data-act="up" data-id="${s.id}" ${i === 0 ? 'disabled' : ''} title="${t('regex.quick.up')}" aria-label="${t('regex.quick.up')}">▲</button>
          <button type="button" data-act="down" data-id="${s.id}" ${i === quick.length - 1 ? 'disabled' : ''} title="${t('regex.quick.down')}" aria-label="${t('regex.quick.down')}">▼</button>
        </span>
        ${actions(s, false)}
      </div>`).join('') || `<p class="muted">${t('regex.x.starASearchTo')}</p>`}
    </div>
    <div class="rx-sec">${gi('layers', 22)}<h3>${t('regex.others.title')}</h3><span class="muted">${t('regex.items', { n: others.length })}</span><i></i></div>
    <div class="rx-rows">
      ${others.map((s) => `<div class="rx-row">
        <span class="rx-ic">${gi('bookmark', 20)}</span>
        <div class="rx-txt"><b>${esc(s.name)}</b>${s.category ? `<span class="rx-cat">${esc(s.category)}</span>` : ''}${codes(s)}</div>
        ${actions(s, true)}
      </div>`).join('') || `<p class="muted">${t('regex.saved.empty')}</p>`}
    </div>
  </div>`;
}

/** What the builder searches for: vendor items (the original builder), tablets, relics or item bases. */
const catBar = () => `<nav class="rx-cats chips" role="radiogroup" aria-label="${t('regex.x.cat.title')}">
  ${[['vendor', 'bag'], ['tablet', 'layers'], ['relic', 'gem'], ['base', 'shirt']].map(([k, ic]) => `<button type="button" class="rx-eq sm" role="radio" aria-checked="${S.cat === k}" aria-pressed="${S.cat === k}" data-act="cat" data-v="${k}">${gi(ic, 15)} ${t('regex.x.cat.' + k)}</button>`).join('')}
</nav>`;

function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const focus = root.contains(a) && a.dataset.in ? { k: a.dataset.in, key: a.dataset.key, s: a.selectionStart, e: a.selectionEnd } : null;
  const scroll = Object.fromEntries([...root.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollTop]));
  const top = root.scrollTop;
  const tab = (k, ic, label) => `<button type="button" role="tab" aria-selected="${S.tab === k}" data-act="tab" data-v="${k}">${gi(ic, 17)} ${label}</button>`;
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${t('regex.x.vendorAndStashSearches')}</span><h2>Regex</h2></div>
      <div class="seg rx-client" role="radiogroup" aria-label="${t('regex.x.client')}" title="${esc(t('regex.x.clientHint'))}"><span class="muted">${t('regex.x.client')}</span>
        ${['en', 'pt'].map((l) => `<button type="button" role="radio" aria-checked="${clientLang() === l}" data-act="client-lang" data-v="${l}">${l === 'en' ? 'English' : 'Português'}</button>`).join('')}</div>
      <nav class="rx-tabs" role="tablist" aria-label="Regex">${tab('vendor', 'sliders', t('regex.tab.create'))}${tab('library', 'library', t('regex.tab.library'))}${tab('saved', 'bookmark', t('regex.tab.saved'))}</nav></div>
    ${S.tab === 'vendor' ? catBar() + (S.cat === 'vendor' ? vendorView() : modView()) : S.tab === 'library' ? libraryView() : savedView()}`;
  root.scrollTop = top;
  for (const x of root.querySelectorAll('[data-scroll]')) x.scrollTop = scroll[x.dataset.scroll] ?? 0;
  if (focus) {
    // several stat minimum fields share data-in: data-key tells them apart
    const f = [...root.querySelectorAll(`[data-in="${focus.k}"]`)].find((x) => focus.key === undefined || x.dataset.key === focus.key);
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
  if (act.startsWith('mod-') && modClick(act, b)) return;
  switch (act) {
    case 'tab': S.tab = v; break;
    case 'client-lang': setClientLang(v); break;
    case 'cat': S.cat = v; S.saveName = ''; S.statQuery = ''; S.baseQuery = ''; break;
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
    case 'copy-lib': return void copy(libFav()?.text);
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
    case 'del': {
      // the first click arms the button, the second deletes (GdE 0.7.0: deleting asks first)
      if (S.delArmed !== id) { S.delArmed = id; setTimeout(() => { if (S.delArmed === id) { S.delArmed = ''; paint(); } }, 3000); break; }
      S.delArmed = '';
      return setSaved(getSaved().filter((s) => s.id !== id));
    }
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
  const m = S.mod[S.cat];
  if (k === 'modCls') { S.mod.base = emptyMod(val, S.mod.base.allMods); S.baseQuery = ''; S.statQuery = ''; }
  else if (k === 'modMin') m.mods[e.target.dataset.key] = num(val, 9999);
  else if (k === 'minUses') m.minUses = num(val, 100);
  else if (k === 'modIlvl') m.minItemLevel = num(val, 100);
  else if (k === 'minItemLevel' || k === 'maxReqLevel') S[k] = num(val);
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
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.dataset?.in === 'saveName') (S.cat === 'vendor' ? saveVendor(false) : modSave(false)); };
  el.ondragstart = (e) => { const r = e.target.closest?.('[data-drag]'); if (r) { S.dragId = r.dataset.drag; r.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.dataset.drag); } };
  el.ondragover = (e) => { if (S.dragId && e.target.closest?.('[data-drag]')) e.preventDefault(); };
  el.ondrop = (e) => { const r = e.target.closest?.('[data-drag]'); if (r && S.dragId) { e.preventDefault(); dropOn(r.dataset.drag); } };
  el.ondragend = () => { if (S.dragId) { S.dragId = null; paint(); } };
  paint();
}
