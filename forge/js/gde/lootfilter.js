// Ferramentas → Filtro de itens: adjusts the online loot filter the game downloaded (NeverSink / FilterBlade) without
// leaving the game. Ported from Guia do Exilado 0.8.0 (MIT: renderer/src/web/lootfilter/*, main/src/lootfilter/*).
// The online filter is only read; the changes are kept here (gde.lootfilter.v1) and "Aplicar no jogo" writes the app's
// own copy (UmbraForge.filter, previous one backed up; app/src-tauri/src/native/lootfilter.rs) and sends ONE
// "/itemfilter UmbraForge" chat message. "Buscar atualização" sends ONE "/itemfilter <online name>" message so the game
// downloads the new version. Logic in lootfilter-core.js (tools/gde_lootfilter_check.mjs).
import * as L from './lootfilter-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { gameName } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const CHANGES = 'changes';
const HELP = 'help';
const TOAST_MS = 6000;
const MIN_QUERY = 2;
const MAX_HITS = 80;
const PEEK = 4;
const STORE = 'lootfilter.v1';
// the game downloads the new version in the next seconds (GdE FETCH_RECHECK_MS)
const FETCH_RECHECK_MS = [5000, 15000, 40000];

let st = L.cleanStore(load(STORE, null));
const S = {
  list: null, base: null, baseKey: '', open: '', query: '', busy: false, error: '', toast: '', loaded: false,
  opened: new Set(), adding: {}, folderDraft: '', folderBad: false, menu: null, drag: null, sending: false,
  header: null, // NeverSink strictness/style of the followed filter (GdE 0.8.2)
  lookClip: null, // a tier's look copied to paste on another (GdE 0.8.2)
};
// names the community already knows; the others are just "Som N" (GdE 0.8.1)
const NAMED_SOUNDS = new Set([1, 2, 3, 5, 6]);
let toastTimer = null;
let sentOff = null;

function persist() { save(STORE, st); }

export function mountLootfilter(host, { t, native, locale }) {
  const name = (b) => gameName(b) || b;
  const status = () => (S.list ? L.filterStatus(st, S.list.online) : null);
  const active = () => status()?.active ?? null;
  const intents = () => { const a = active(); return a ? st.intents[a.name] ?? [] : []; };

  // the filter with the changes, cached while neither changes
  let viewCache = { base: null, list: null, v: null };
  function view() {
    if (!S.base) return null;
    const list = intents();
    if (viewCache.base === S.base && viewCache.list === list) return viewCache.v;
    const { filter, unresolved } = L.applyIntents(S.base, list);
    const v = { ...L.buildView(filter), filter, intents: list, unresolved: new Map(unresolved.map((u) => [u.index, u.reason])) };
    v.groups = L.buildGroups(v);
    viewCache = { base: S.base, list, v };
    return v;
  }

  function say(text) {
    S.toast = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { S.toast = ''; if (host.isConnected) paint(); }, TOAST_MS);
  }

  const code = (e, fallback) => { const m = String(e?.message ?? e ?? ''); return /^[a-z-]+$/.test(m) && t('lf.err.' + m) !== 'lf.err.' + m ? m : fallback; };

  async function run(job) {
    if (S.busy) return;
    S.busy = true; S.error = ''; paint();
    try { await job(); } catch (e) { console.warn('lootfilter', e); S.error = code(e, 'unexpected'); }
    S.busy = false;
    if (host.isConnected) paint();
  }

  async function loadBase() {
    const a = active();
    if (!a) { S.base = null; S.baseKey = ''; return; }
    const key = a.file + '|' + a.hash;
    if (S.baseKey === key && S.base) return;
    const text = await native.call('filter_read', { dir: S.list.gameDir, file: a.file });
    S.base = L.parseFilter(String(text));
    S.header = L.readHeader(String(text));
    S.baseKey = key;
    if (!S.open) S.open = view().groups[0]?.id ?? CHANGES;
  }

  async function refresh() {
    await run(async () => {
      S.list = await native.call('filter_list', { dir: st.gameDir });
      const r = L.filterStatus(st, S.list.online);
      if (r.st !== st) { st = r.st; persist(); }
      await loadBase();
    });
    S.loaded = true;
    if (host.isConnected) paint();
  }

  async function useFolder() {
    const dir = S.folderDraft.trim();
    if (!dir) return;
    await run(async () => {
      const r = await native.call('filter_list', { dir });
      S.folderBad = !r.chosenOk;
      if (S.folderBad) return;
      st = { ...st, gameDir: dir }; persist();
      S.list = r; S.base = null; S.baseKey = '';
      await loadBase();
    });
  }

  async function select(file) {
    const f = S.list?.online.find((x) => x.file === file);
    if (!f) return;
    // the changes of the previous filter stay under its name
    st = { ...st, active: { file: f.file, name: f.name } }; persist();
    S.base = null; S.baseKey = ''; S.open = ''; S.opened = new Set(); S.menu = null;
    await run(loadBase);
  }

  function setIntents(list) {
    const a = active();
    if (!a) return;
    st = { ...st, intents: { ...st.intents, [a.name]: list } }; persist();
  }

  function edit(intent) {
    if (S.busy || !S.base) return;
    const next = L.editIntents(S.base, intents(), intent);
    if (!next) { S.error = intents().length >= L.MAX_INTENTS ? 'too-many' : 'invalid'; paint(); return; }
    S.error = '';
    setIntents(next); paint();
  }

  // An empty list would catch every item, so taking the last one switches the tier off (asked first).
  const lastBaseOk = (tier) => tier.bases.length > 1 || confirm(t('lf.lastBaseConfirm'));
  const findTier = (id) => view()?.groups.flatMap((g) => g.tiers).find((x) => L.tierId(x) === id) ?? null;

  function moveBase(from, base, targetId) {
    const target = L.moveTargets(view().groups, from).find((x) => L.tierId(x) === targetId);
    if (!target || !lastBaseOk(from)) return;
    edit({ type: 'move-base', target: { type: target.type, tier: target.tier }, from: from.tier, base });
  }
  function removeBase(tier, base) {
    if (!lastBaseOk(tier)) return;
    edit({ type: 'remove-base', target: { type: tier.type, tier: tier.tier }, base });
  }

  // Only known names can be added: a typo would break the filter in the game.
  function knownBase(type, text) {
    const q = fold(text.trim());
    if (!q) return '';
    for (const x of view().groups.flatMap((g) => g.tiers)) {
      if (x.type !== type) continue;
      for (const b of x.bases) if (fold(b) === q || fold(name(b)) === q) return b;
    }
    return '';
  }
  function namesFor(type) {
    const set = new Set();
    for (const x of view().groups.flatMap((g) => g.tiers)) if (x.type === type) for (const b of x.bases) set.add(name(b));
    return [...set].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  }
  // Never listed twice: one already in another tier is moved instead.
  function addBase(tier, text) {
    const base = knownBase(tier.type, text);
    if (!base || tier.bases.includes(base)) return;
    const holder = view().groups.flatMap((g) => g.tiers).find((x) => x.type === tier.type && x.enabled && L.tierId(x) !== L.tierId(tier) && x.bases.includes(base));
    if (holder && !holder.editable) { say(t('lf.addLocked')); paint(); return; }
    S.adding[L.tierId(tier)] = '';
    if (holder) moveBase(holder, base, L.tierId(tier));
    else edit({ type: 'add-base', target: { type: tier.type, tier: tier.tier }, base });
  }

  function listenSent(onSent) {
    sentOff?.();
    sentOff = native.on('native:filter-sent', (p) => { sentOff?.(); sentOff = null; S.sending = false; onSent(p); if (host.isConnected) paint(); });
  }

  // One click = one chat message.
  async function apply() {
    if (!native.full()) { say(t('lf.appOnly')); paint(); return; }
    const a = active();
    const v = view();
    if (!a || !v) return;
    await run(async () => {
      try {
        await native.call('filter_write', { dir: S.list.gameDir, text: L.serializeFilter(L.stripOnlineHeader(v.filter)) });
      } catch (e) { console.warn('lootfilter write', e); throw new Error('write-failed'); }
      st = { ...st, applied: { ...st.applied, [a.name]: { hash: a.hash, at: Date.now(), changes: L.changesKey(v.intents) } } }; persist();
      const command = '/itemfilter ' + S.list.localName;
      const bad = v.unresolved.size;
      listenSent((p) => {
        const msg = t(p.sent ? 'lf.applied' : 'lf.saved', { command });
        say(bad ? `${msg} ${t('lf.appliedUnresolved', { n: bad })}` : msg);
      });
      S.sending = true;
      await native.call('filter_send', { text: command });
    });
  }

  async function fetchUpdate() {
    if (!native.full()) { say(t('lf.appOnly')); paint(); return; }
    const a = active();
    if (!a) return;
    const command = '/itemfilter ' + a.name;
    await run(async () => {
      listenSent((p) => {
        say(t(p.sent ? 'lf.fetchSent' : 'lf.fetchNotSent', { command }));
        if (p.sent) for (const ms of FETCH_RECHECK_MS) setTimeout(() => { if (host.isConnected && !S.busy) refresh(); }, ms);
      });
      S.sending = true;
      await native.call('filter_send', { text: command });
    });
  }

  // ------------------------------------------------------------------ views
  const look = (x) => L.lookOf(x.style);
  const color = (n) => (n && L.GAME_COLORS[n]) || 'var(--text-2)';
  const tierLabel = (type, tier) => `${t(L.groupLabelKey(type))} › ${L.tierName(type, tier)}`;

  function setupCard(title, text, buttons) {
    return `<section class="lf-setup"><h3>${esc(title)}</h3><p>${esc(text)}</p>${buttons}</section>`;
  }

  function folderForm() {
    return `<div class="lf-folder"><input type="text" data-in="folder" value="${esc(S.folderDraft)}" placeholder="${esc(t('lf.folderPlaceholder'))}" spellcheck="false">
      <button type="button" class="btn sm" data-act="folder" ${S.busy ? 'disabled' : ''}>${gi('folder', 15)} ${esc(t('lf.pickFolder'))}</button></div>
      ${S.folderBad ? `<p class="lf-warn">${esc(t('lf.folderBad'))}</p>` : ''}`;
  }

  function tierHTML(x, groups) {
    const id = L.tierId(x);
    const open = S.opened.has(id);
    const s = x.style || {};
    const head = !x.editable
      ? `<span class="lf-lock" title="${esc(t('lf.locked'))}">${gi('shield', 15)}</span>`
      : !x.enabled
        ? `<button type="button" class="btn sm" data-act="on" data-id="${esc(id)}" title="${esc(t('lf.off'))}">${esc(t('lf.turnOn'))}</button>`
        : `<input type="checkbox" class="lf-vis" data-act="vis" data-id="${esc(id)}" ${x.visibility !== 'Hide' ? 'checked' : ''} aria-label="${esc(t('lf.visibility'))}" title="${esc(t(x.visibility === 'Hide' ? 'lf.hiddenTag' : 'lf.show'))}">`;
    const peek = x.bases.slice(0, PEEK).map((b) => `<span class="lf-chip">${esc(name(b))}</span>`).join('');
    const more = x.bases.length > PEEK ? `<span class="lf-more">+${x.bases.length - PEEK}</span>` : !x.bases.length ? `<span class="lf-more">${esc(t('lf.noItems'))}</span>` : '';
    const marks = [
      s.minimap ? `<span class="lf-mark" style="color:${color(s.minimap.color)}" title="${esc(t('lf.minimap'))}">${L.MINIMAP_SHAPES[s.minimap.shape] || '●'}</span>` : '',
      s.effect ? `<span class="lf-beam" style="color:${color(s.effect.color)}" title="${esc(t('lf.beam'))}"></span>` : '',
      s.sound ? `<span class="lf-mark" title="${esc(t('lf.sound', { n: s.sound.id }))}">${gi('bell', 13)}${esc(s.sound.id)}</span>` : '',
    ].join('');
    let body = '';
    if (open) {
      const cards = x.bases.length
        ? `<div class="lf-cards">${x.bases.map((b) => `<span class="lf-card${x.editable ? ' drag' : ''}" ${x.editable ? 'draggable="true"' : ''} tabindex="0" data-card="${esc(b)}" data-id="${esc(id)}" title="${esc(x.editable ? t('lf.cardTip') : name(b))}">${esc(name(b))}${x.editable ? `<button type="button" class="lf-x" data-act="rm" data-id="${esc(id)}" data-base="${esc(b)}" title="${esc(t('lf.removeTip'))}" aria-label="${esc(t('lf.remove'))}">×</button>` : ''}</span>`).join('')}</div>`
        : `<p class="muted small">${esc(t('lf.byRules'))}</p>`;
      const listId = 'lf-add-' + groups.flatMap((g) => g.tiers).indexOf(x);
      const add = x.editable && x.enabled && x.bases.length
        ? `<div class="lf-add"><input type="text" list="${listId}" data-in="add" data-id="${esc(id)}" value="${esc(S.adding[id] ?? '')}" placeholder="${esc(t('lf.addItem'))}" aria-label="${esc(t('lf.addItem'))}">
            <button type="button" class="btn sm" data-act="add" data-id="${esc(id)}" ${knownBase(x.type, S.adding[id] ?? '') ? '' : 'disabled'}>${esc(t('lf.add'))}</button>
            <datalist id="${listId}">${namesFor(x.type).map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div>`
        : '';
      const rules = x.thresholds.length ? `<p class="lf-rules">${esc(t('lf.rules'))}: ${x.thresholds.map((r) => `<code>${esc(r.key)} ${esc(r.op)} ${esc(r.value)}</code>`).join(' ')}</p>` : '';
      body = `<div class="lf-body">${overridesHTML(x)}${cards}${add}${rules}${x.editable && x.enabled ? lookHTML(x) : ''}</div>`;
    }
    return `<section class="lf-tier${open ? ' open' : ''}${x.enabled ? '' : ' off'}${x.visibility === 'Hide' ? ' hidden' : ''}" data-tier="${esc(id)}">
      <header class="lf-head">${head}
        <button type="button" class="lf-title" data-act="toggle" data-id="${esc(id)}" aria-expanded="${open}" title="${esc(t(open ? 'lf.closeItems' : 'lf.openItems'))}">
          <span class="lf-name">${esc(L.tierName(x.type, x.tier))}</span><span class="lf-peek">${peek}${more}</span><span class="lf-marks">${marks}</span>
          <span class="lf-preview ${L.sizeClass(s)}" style="${look(x)}">${esc(x.bases[0] ? name(x.bases[0]) : L.tierName(x.type, x.tier))}</span>${gi(open ? 'chevronDown' : 'chevronRight', 16)}
        </button></header>${body}</section>`;
  }

  // ---- appearance panel (GdE 0.8.1/0.8.2 lootfilter-look / lootfilter-sound)
  function lookHTML(x) {
    const id = esc(L.tierId(x));
    const s = x.style || {};
    const sel = (look, options, value, label) => `<select data-look="${look}" data-id="${id}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const colors = L.COLOR_PARTS.map((p) => {
      const c = s[p.part] ?? p.fallback;
      return `<label class="lf-lk"><span>${esc(t(p.labelKey))}</span><input type="color" data-look="color" data-part="${p.part}" data-id="${id}" value="${L.toHex(c)}" aria-label="${esc(t(p.labelKey))}">
        <input type="range" min="0" max="100" data-look="alpha" data-part="${p.part}" data-id="${id}" value="${L.toPercent(c)}" title="${esc(t('lf.look.opacity'))} ${L.toPercent(c)}%" aria-label="${esc(t('lf.look.opacity'))}">
        ${s[p.part] ? '' : `<small class="muted">${esc(t('lf.look.noColor'))}</small>`}</label>`;
    }).join('');
    const font = s.fontSize ?? L.FONT_DEFAULT;
    const gameColors = Object.keys(L.GAME_COLORS);
    const beam = sel('beam', [['', t('lf.look.noBeam')], ...gameColors.map((c) => [c, c])], s.effect?.color ?? '', t('lf.beam'));
    const icon = [
      sel('iconSize', [['', t('lf.look.noIcon')], ...L.MINIMAP_SIZES.map((n) => [n, t('lf.look.icon' + n)])], s.minimap ? s.minimap.size : '', t('lf.look.iconSize')),
      s.minimap ? sel('iconColor', gameColors.map((c) => [c, c]), s.minimap.color, t('lf.look.iconColor')) : '',
      s.minimap ? sel('iconShape', Object.keys(L.MINIMAP_SHAPES).map((k) => [k, `${L.MINIMAP_SHAPES[k]} ${k}`]), s.minimap.shape, t('lf.minimap')) : '',
    ].join('');
    const snd = L.soundOf(s);
    const soundOpts = [['', t('lf.snd.none')], ...L.GAME_SOUNDS.map((n) => [n, NAMED_SOUNDS.has(n) ? t('lf.snd.named', { n, name: t('lf.snd.name' + n) }) : t('lf.snd.game', { n })]),
      ...(snd?.kind === 'custom' ? [['custom', t('lf.snd.custom', { file: snd.file })]] : [])];
    const sound = sel('sound', soundOpts, snd ? (snd.kind === 'game' ? snd.id : 'custom') : '', t('lf.snd.title'))
      + (snd ? sel('volume', L.VOLUMES.map((v) => [v, t('lf.snd.vol' + v)]), L.VOLUMES.includes(snd.volume) ? snd.volume : '', t('lf.snd.volume')) : '');
    const changed = intents().some((i) => (i.type === 'set-action' || i.type === 'set-sound') && i.target.type === x.type && i.target.tier === x.tier);
    return `<details class="lf-look"${S.lookOpen === L.tierId(x) ? ' open' : ''} data-look-panel="${id}"><summary>${gi('sliders', 15)} ${esc(t('lf.look.title', { tier: tierLabel(x.type, x.tier) }))}</summary>
      ${x.hasContinue ? `<p class="muted small">${esc(t('lf.look.continue'))}</p>` : ''}
      <div class="lf-look-grid">${colors}
        <label class="lf-lk"><span>${esc(t('lf.look.size'))}</span><input type="range" min="${L.FONT_MIN}" max="${L.FONT_MAX}" data-look="font" data-id="${id}" value="${font}" aria-label="${esc(t('lf.look.size'))}"><small>${font}</small></label>
        <label class="lf-lk"><span>${esc(t('lf.beam'))}</span>${beam}${s.effect ? `<label class="lf-ck"><input type="checkbox" data-look="beamTemp" data-id="${id}" ${s.effect.temp ? 'checked' : ''}> ${esc(t('lf.look.temp'))}</label>` : ''}</label>
        <label class="lf-lk"><span>${esc(t('lf.minimap'))}</span>${icon}</label>
        <label class="lf-lk"><span>${esc(t('lf.snd.title'))}</span>${sound}</label>
      </div>
      <div class="lf-row">
        <button type="button" class="btn sm ghost" data-act="lookCopy" data-id="${id}">${gi('copy', 14)} ${esc(t('lf.look.copy'))}</button>
        <button type="button" class="btn sm ghost" data-act="lookPaste" data-id="${id}" ${S.lookClip ? '' : 'disabled'}>${gi('edit', 14)} ${esc(t('lf.look.paste'))}</button>
        <button type="button" class="btn sm ghost" data-act="lookReset" data-id="${id}" title="${esc(t('lf.look.resetTip'))}" ${changed ? '' : 'disabled'}>${gi('reset', 14)} ${esc(t('lf.look.reset'))}</button>
      </div></details>`;
  }

  /** Earlier rules that take some of this tier's items first, e.g. in the campaign (GdE 0.8.2 lootfilter-overrides). */
  function overridesHTML(x) {
    if (!x.overrides?.length) return '';
    const snd = L.soundOf(x.style || {});
    const lines = x.overrides.map((o) => {
      const when = o.when.length ? o.when.map((w) => { const s = L.situationOf(w); return t(s.key, { n: s.n }); }).join(t('lf.ov.and')) : t('lf.ov.always');
      const shown = o.bases.slice(0, 3).map(name).join(', ') + (o.bases.length > 3 ? ' ' + t('lf.ov.more', { n: o.bases.length - 3 }) : '');
      const rule = tierLabel(o.type, o.tier);
      const other = findTier(L.tierId(o));
      const same = snd && other?.editable && other.visibility !== 'Hide' && JSON.stringify(L.soundOf(other.style || {})) !== JSON.stringify(snd);
      return `<li>${esc(t(o.visibility === 'Hide' ? 'lf.ov.lineHides' : 'lf.ov.line', { when: when.replace(/^./, (c) => c.toUpperCase()), rule, items: shown }))}
        ${same ? `<button type="button" class="linkish" data-act="ovSound" data-id="${esc(L.tierId(x))}" data-to="${esc(L.tierId(o))}" title="${esc(t('lf.ov.allItems'))}">${esc(t('lf.ov.sound'))}</button>` : ''}</li>`;
    }).join('');
    return `<div class="lf-ov">${gi('info', 15)}<div><p>${esc(t('lf.ov.title'))}</p><ul>${lines}</ul></div></div>`;
  }

  /** A look control changed: one set-action or set-sound change for the tier. */
  function lookChange(el) {
    const x = findTier(el.dataset.id);
    if (!x) return;
    const s = x.style || {};
    const target = { type: x.type, tier: x.tier };
    const action = (name, values) => edit({ type: 'set-action', target, action: name, values });
    S.lookOpen = L.tierId(x);
    const box = el.closest('[data-look-panel]');
    switch (el.dataset.look) {
      case 'color': case 'alpha': {
        const p = L.COLOR_PARTS.find((c) => c.part === el.dataset.part);
        const hex = box.querySelector(`[data-look="color"][data-part="${p.part}"]`).value;
        const pct = Number(box.querySelector(`[data-look="alpha"][data-part="${p.part}"]`).value);
        return action(p.action, L.colorValues(hex, L.alphaOf(pct)));
      }
      case 'font': return action('SetFontSize', [String(Math.max(L.FONT_MIN, Math.min(L.FONT_MAX, Number(el.value) || L.FONT_DEFAULT)))]);
      case 'beam': return action('PlayEffect', L.effectValues(el.value ? { color: el.value, temp: !!s.effect?.temp } : null));
      case 'beamTemp': return action('PlayEffect', L.effectValues(s.effect ? { ...s.effect, temp: el.checked } : null));
      case 'iconSize': return action('MinimapIcon', L.minimapValues(el.value === '' ? null : { size: Number(el.value), color: s.minimap?.color ?? 'White', shape: s.minimap?.shape ?? 'Circle' }));
      case 'iconColor': return s.minimap && action('MinimapIcon', L.minimapValues({ ...s.minimap, color: el.value }));
      case 'iconShape': return s.minimap && action('MinimapIcon', L.minimapValues({ ...s.minimap, shape: el.value }));
      case 'sound': {
        const cur = L.soundOf(s);
        if (el.value === 'custom') return;
        const sound = el.value === '' ? null : { kind: 'game', id: Number(el.value), volume: cur?.volume && L.VOLUMES.includes(cur.volume) ? cur.volume : L.DEFAULT_VOLUME };
        return edit({ type: 'set-sound', target, sound });
      }
      case 'volume': {
        const cur = L.soundOf(s);
        return cur && edit({ type: 'set-sound', target, sound: { ...cur, volume: Number(el.value) } });
      }
      default:
    }
  }

  /** Several changes at once (paste, same sound), each through the same rules as one edit. */
  function editAll(list) {
    if (S.busy || !S.base) return;
    let next = intents();
    for (const i of list) { const n = L.editIntents(S.base, next, i); if (n) next = n; }
    setIntents(next); paint();
  }

  function groupHTML(g, v) {
    const n = v.intents.filter((i) => g.types.includes(i.target.type)).length;
    return `<div class="lf-cat">${gi(g.icon, 22)}<h3>${esc(t(g.label))}</h3>${n ? `<span class="lf-count">${esc(t('lf.changesCount', { n }))}</span><button type="button" class="btn sm ghost" data-act="resetGroup" data-g="${esc(g.id)}">${esc(t('lf.resetGroup'))}</button>` : ''}</div>
      <p class="muted small">${esc(t('lf.hint'))}</p>
      <div class="lf-tiers">${g.subs.map((s) => `${g.subs.length > 1 ? `<h4 class="lf-sub">${esc(s.label ? t(s.label) : s.text)}</h4>` : ''}${s.tiers.map((x) => tierHTML(x, v.groups)).join('')}`).join('')}</div>`;
  }

  function changesHTML(v) {
    const rows = v.intents.map((i, index) => {
      const d = L.describeIntent(i);
      const text = t(d.key, { ...d.params, base: d.params.base ? name(d.params.base) : '', tier: tierLabel(i.target.type, i.target.tier), from: d.params.from ? tierLabel(i.target.type, d.params.from) : '' });
      const why = v.unresolved.get(index);
      return `<div class="lf-chg${why ? ' bad' : ''}"><span>${esc(text)}${why ? `<small>${esc(t('lf.why.' + why))}</small>` : ''}</span><button type="button" class="btn sm ghost" data-act="undo" data-i="${index}">${gi('reset', 14)} ${esc(t('lf.undo'))}</button></div>`;
    }).join('');
    return `<div class="lf-changes">${rows || `<p class="muted">${esc(t('lf.noChanges'))}</p>`}</div>${rows ? `<div class="lf-foot"><button type="button" class="btn sm ghost lf-danger" data-act="resetAll">${esc(t('lf.resetAll'))}</button></div>` : ''}`;
  }

  function helpHTML() {
    return `<section class="lf-help"><h3>${gi('info', 20)} ${esc(t('lf.howTo'))}</h3><p>${esc(t('lf.help.what'))}</p>
      <h4>${esc(t('lf.help.stepsTitle'))}</h4><ol>${[1, 2, 3, 4].map((n) => `<li>${esc(t('lf.help.step' + n))}</li>`).join('')}</ol><p>${esc(t('lf.help.undo'))}</p>
      <h4>${esc(t('lf.help.syncTitle'))}</h4>${[1, 2, 3, 4].map((n) => `<p>${esc(t('lf.help.sync' + n))}</p>`).join('')}
      <p class="lf-note">${gi('info', 16)}<span>${esc(t('lf.help.important'))}</span></p><p class="muted small">${esc(t('lf.credit'))}</p></section>`;
  }

  function searchHTML(v) {
    const q = fold(S.query.trim());
    const hits = [];
    scan: for (const g of v.groups) for (const x of g.tiers) for (const b of x.bases) {
      if (!fold(b).includes(q) && !fold(name(b)).includes(q)) continue;
      hits.push({ b, x });
      if (hits.length > MAX_HITS) break scan;
    }
    const shown = hits.slice(0, MAX_HITS);
    const rows = shown.map(({ b, x }) => {
      const id = L.tierId(x);
      const targets = x.editable ? L.moveTargets(v.groups, x) : [];
      const note = !x.enabled ? `<span class="lf-tag">${esc(t('lf.off'))}</span>` : x.visibility === 'Hide' ? `<span class="lf-tag">${esc(t('lf.hiddenTag'))}</span>` : '';
      const act = !x.editable
        ? `<span class="lf-tag" title="${esc(t('lf.locked'))}">${gi('shield', 13)} ${esc(t('lf.lockedShort'))}</span>`
        : `${targets.length ? `<select data-act="moveSel" data-id="${esc(id)}" data-base="${esc(b)}" aria-label="${esc(t('lf.moveTo'))}"><option value="">${esc(t('lf.moveTo'))}</option>${targets.map((d) => `<option value="${esc(L.tierId(d))}">${esc(L.tierName(d.type, d.tier) + (d.visibility === 'Hide' ? ' ' + t('lf.hidesTag') : ''))}</option>`).join('')}</select>` : ''}
           <button type="button" class="lf-x" data-act="rm" data-id="${esc(id)}" data-base="${esc(b)}" title="${esc(t('lf.removeTip'))}" aria-label="${esc(t('lf.remove'))}">×</button>`;
      return `<div class="lf-hit"><b>${esc(name(b))}</b><span class="lf-preview ${L.sizeClass(x.style)}" style="${look(x)}">${esc(tierLabel(x.type, x.tier))}</span><span>${note}</span><span class="lf-hit-acts">${act}</span></div>`;
    }).join('');
    return `<div class="lf-hits">${rows || `<p class="muted">${esc(t('lf.searchEmpty'))}</p>`}</div>${hits.length > MAX_HITS ? `<p class="muted small">${esc(t('lf.searchCapped', { n: shown.length }))}</p>` : ''}`;
  }

  function menuHTML(v) {
    const m = S.menu;
    const tier = m && findTier(m.id);
    if (!tier) return '';
    const targets = L.moveTargets(v.groups, tier);
    return `<div class="lf-backdrop" data-act="menuClose"></div><div class="lf-menu" role="menu" style="left:${m.x}px;top:${m.y}px">
      <p>${esc(t('lf.moveMenu', { base: name(m.base) }))}</p>
      ${targets.map((d) => `<button type="button" role="menuitem" data-act="menuMove" data-to="${esc(L.tierId(d))}">${esc(L.tierName(d.type, d.tier) + (d.visibility === 'Hide' ? ' ' + t('lf.hidesTag') : ''))}</button>`).join('') || `<p class="muted small">${esc(t('lf.noTargets'))}</p>`}
      <hr><button type="button" role="menuitem" class="lf-danger" data-act="menuRemove">${esc(t('lf.remove'))}</button></div>`;
  }

  function mainHTML() {
    const err = S.error && S.error !== 'no-game-folder' ? `<p class="up-err">${esc(t('lf.err.' + S.error))}</p>` : '';
    if (!S.loaded) return `<p class="muted">…</p>`;
    if (!native.available()) return `${err}<p class="muted">${esc(t('lf.appOnly'))}</p>`;
    if (!S.list?.gameDir) return err + setupCard(t('lf.noFolder.title'), t('lf.noFolder.text'), folderForm());
    const stt = status();
    if (!S.list.online.length) {
      return err + setupCard(t('lf.noOnline.title'), t('lf.noOnline.text'), `<p class="muted small">${esc(t('lf.folder', { dir: S.list.gameDir }))}</p>
        <div class="lf-row"><button type="button" class="btn primary sm" data-act="refresh">${gi('reset', 15)} ${esc(t('lf.lookAgain'))}</button></div>${folderForm()}`);
    }
    if (!stt.active) {
      return err + setupCard(t('lf.choose.title'), t('lf.choose.text'), `${stt.activeMissing ? `<p class="lf-warn">${esc(t('lf.activeMissing'))}</p>` : ''}
        <div class="lf-pick">${S.list.online.map((f) => `<button type="button" class="btn" data-act="select" data-file="${esc(f.file)}">${gi('scroll', 15)} ${esc(f.name)}${f.version ? ` <small>${esc(f.version)}</small>` : ''}</button>`).join('')}</div>`);
    }
    const v = view();
    const appliedText = stt.appliedAt ? t('lf.appliedAt', { time: new Date(stt.appliedAt).toLocaleTimeString(locale?.() || undefined, { hour: '2-digit', minute: '2-digit' }) }) : t('lf.neverApplied');
    const banner = stt.updateAvailable
      ? `<p class="lf-banner up">${gi('download', 16)}<span>${esc(t('lf.updateAvailable'))}</span><button type="button" class="btn primary sm" data-act="apply" ${S.busy ? 'disabled' : ''}>${esc(t('lf.apply'))}</button></p>`
      : stt.pending ? `<p class="lf-banner">${gi('info', 16)}<span>${esc(t(stt.changes ? 'lf.pendingHint' : 'lf.pendingUndone'))}</span></p>` : '';
    let body = '';
    if (v) {
      const g = v.groups.find((x) => x.id === S.open);
      body = !v.groups.length ? setupCard(t('lf.noTags.title'), t('lf.noTags.text'), '')
        : S.query.trim().length >= MIN_QUERY ? searchHTML(v)
          : S.open === HELP ? helpHTML()
            : S.open === CHANGES || !g ? changesHTML(v) : groupHTML(g, v);
    }
    return `<div class="lf-top">
        <input type="search" class="lf-search" data-in="query" value="${esc(S.query)}" placeholder="${esc(t('lf.search'))}" aria-label="${esc(t('lf.search'))}">
        <select data-act="selectSel" aria-label="${esc(t('lf.filter'))}" ${S.busy ? 'disabled' : ''}>${S.list.online.map((f) => `<option value="${esc(f.file)}" ${f.file === stt.active.file ? 'selected' : ''}>${esc(f.version ? `${f.name} (${f.version})` : f.name)}</option>`).join('')}</select>
        <button type="button" class="btn ghost sm" data-act="fetch" title="${esc(t('lf.fetchTip'))}" ${S.busy || S.sending ? 'disabled' : ''}>${gi('download', 15)} ${esc(t('lf.fetch'))}</button>
        <button type="button" class="btn primary sm" data-act="apply" title="${esc(t('lf.applyTip'))}" ${S.busy || S.sending ? 'disabled' : ''}>${gi('check', 15)} ${esc(t('lf.apply'))}</button>
      </div>
      <p class="lf-status muted small">${S.header?.strictness ? `<span>${esc(t('lf.strictness', { name: S.header.strictness }))}</span> · <span>${esc(t('lf.style', { name: S.header.style || t('lf.styleDefault') }))}</span> · ` : ''}<span>${esc(t('lf.changesCount', { n: stt.changes }))}</span> · <span>${esc(appliedText)}</span> · <span>${esc(t('lf.localName', { name: S.list.localName }))}</span>${S.sending ? ` · <span>${esc(t('lf.sending'))}</span>` : ''}</p>
      ${err}${banner}${body}${v ? menuHTML(v) : ''}`;
  }

  function navHTML() {
    const v = active() ? view() : null;
    if (!v || !v.groups.length) return '';
    const searching = S.query.trim().length >= MIN_QUERY;
    const item = (id, icon, label, count) => `<button type="button" data-act="nav" data-v="${esc(id)}" aria-pressed="${!searching && S.open === id}">${gi(icon, 16)}<span>${esc(t(label))}</span>${count ? `<small>${count}</small>` : ''}</button>`;
    let last = '';
    const groups = v.groups.map((g) => {
      const head = g.section !== last ? `<p class="lf-sec">${esc(t(g.section))}</p>` : '';
      last = g.section;
      return head + item(g.id, g.icon, g.label, g.tiers.length);
    }).join('');
    return `<nav class="lf-side" aria-label="${esc(t('lf.categories'))}">${item(HELP, 'info', 'lf.howTo')}${item(CHANGES, 'scroll', 'lf.changes', v.intents.length)}${groups}</nav>`;
  }

  function paint() {
    if (!host.isConnected) return;
    const f = document.activeElement;
    const key = f && host.contains(f) && f.dataset.in ? `[data-in="${f.dataset.in}"]${f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ''}` : '';
    const caret = key && f.selectionStart != null ? [f.selectionStart, f.selectionEnd] : null;
    const scroll = host.querySelector('.lf-main')?.scrollTop ?? 0;
    host.innerHTML = `<div class="lf${navHTML() ? ' with-side' : ''}">${navHTML()}<div class="lf-main">${mainHTML()}</div>${S.toast ? `<div class="lf-toast" role="status">${esc(S.toast)}</div>` : ''}</div>`;
    const main = host.querySelector('.lf-main');
    if (main) main.scrollTop = scroll;
    const el = key && host.querySelector(key);
    if (el) { el.focus({ preventScroll: true }); if (caret) try { el.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ } }
  }

  // ------------------------------------------------------------------ events (delegated; the host is new on every Tools paint)
  host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT' || b.disabled) return;
    const act = b.dataset.act;
    const tier = b.dataset.id ? findTier(b.dataset.id) : null;
    if (act === 'nav') { S.open = b.dataset.v; S.query = ''; S.menu = null; paint(); host.querySelector('.lf-main')?.scrollTo(0, 0); }
    else if (act === 'toggle' && tier) { const id = L.tierId(tier); S.opened.has(id) ? S.opened.delete(id) : S.opened.add(id); paint(); }
    else if (act === 'vis' && tier) { e.stopPropagation(); edit({ type: 'set-visibility', target: { type: tier.type, tier: tier.tier }, visibility: b.checked ? 'Show' : 'Hide' }); }
    else if (act === 'on' && tier) edit({ type: 'set-enabled', target: { type: tier.type, tier: tier.tier }, enabled: true });
    else if (act === 'rm' && tier) { e.stopPropagation(); removeBase(tier, b.dataset.base); }
    else if (act === 'add' && tier) addBase(tier, S.adding[L.tierId(tier)] ?? '');
    else if (act === 'undo') { setIntents(intents().filter((_, i) => i !== Number(b.dataset.i))); paint(); }
    else if (act === 'resetAll') { if (confirm(t('lf.resetConfirm'))) { setIntents([]); paint(); } }
    else if (act === 'resetGroup') {
      const g = view()?.groups.find((x) => x.id === b.dataset.g);
      if (g && confirm(t('lf.resetGroupConfirm'))) { setIntents(L.resetIntents(intents(), g.types)); paint(); }
    }
    else if (act === 'lookCopy' && tier) { S.lookClip = { ...(tier.style || {}) }; S.lookOpen = L.tierId(tier); say(t('lf.look.copied')); paint(); }
    else if (act === 'lookPaste' && tier && S.lookClip) { S.lookOpen = L.tierId(tier); editAll(L.pasteIntents(S.lookClip, tier)); }
    else if (act === 'lookReset' && tier) { S.lookOpen = L.tierId(tier); setIntents(L.withoutLook(intents(), { type: tier.type, tier: tier.tier })); paint(); }
    else if (act === 'ovSound' && tier) {
      const to = findTier(b.dataset.to);
      const snd = L.soundOf(tier.style || {});
      if (to && snd) edit({ type: 'set-sound', target: { type: to.type, tier: to.tier }, sound: snd });
    }
    else if (act === 'select') select(b.dataset.file);
    else if (act === 'refresh') refresh();
    else if (act === 'folder') useFolder();
    else if (act === 'apply') apply();
    else if (act === 'fetch') fetchUpdate();
    else if (act === 'menuClose') { S.menu = null; paint(); }
    else if (act === 'menuMove' && S.menu) { const m = S.menu; S.menu = null; const from = findTier(m.id); if (from) moveBase(from, m.base, b.dataset.to); paint(); }
    else if (act === 'menuRemove' && S.menu) { const m = S.menu; S.menu = null; const from = findTier(m.id); if (from) removeBase(from, m.base); paint(); }
  });
  // the look panel stays open across repaints (each edit repaints the tab)
  host.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches?.('.lf-look')) return;
    if (d.open) S.lookOpen = d.dataset.lookPanel;
    else if (S.lookOpen === d.dataset.lookPanel) S.lookOpen = '';
  }, true);
  host.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.look) { lookChange(el); return; }
    if (el.dataset.act === 'selectSel') select(el.value);
    else if (el.dataset.act === 'moveSel' && el.value) { const from = findTier(el.dataset.id); if (from) moveBase(from, el.dataset.base, el.value); }
  });
  host.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.in === 'query') { S.query = el.value; S.menu = null; paint(); }
    else if (el.dataset.in === 'folder') { S.folderDraft = el.value; S.folderBad = false; }
    else if (el.dataset.in === 'add') {
      S.adding[el.dataset.id] = el.value;
      const tier = findTier(el.dataset.id);
      const btn = host.querySelector(`[data-act="add"][data-id="${CSS.escape(el.dataset.id)}"]`);
      if (btn && tier) btn.disabled = !knownBase(tier.type, el.value) || tier.bases.includes(knownBase(tier.type, el.value));
    }
  });
  host.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Escape' && S.menu) { S.menu = null; paint(); return; }
    if (e.key !== 'Enter') return;
    if (el.dataset.in === 'add') { const tier = findTier(el.dataset.id); if (tier) addBase(tier, el.value); }
    else if (el.dataset.in === 'folder') useFolder();
    else if (el.dataset.card && el === e.target) openMenu(el, null);
  });
  function openMenu(card, ev) {
    const tier = findTier(card.dataset.id);
    if (!tier?.editable) return;
    const r = card.getBoundingClientRect();
    const box = host.getBoundingClientRect();
    const x = Math.min((ev ? ev.clientX : r.left) - box.left, box.width - 250);
    const y = (ev ? ev.clientY : r.bottom) - box.top;
    S.menu = { id: card.dataset.id, base: card.dataset.card, x: Math.max(8, x), y: Math.max(8, y) };
    paint();
    host.querySelector('.lf-menu button')?.focus();
  }
  host.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('[data-card]');
    if (!card) return;
    e.preventDefault();
    openMenu(card, e);
  });
  // drag a card to another tier of the same kind (only CSS marks change while dragging)
  host.addEventListener('dragstart', (e) => {
    const card = e.target.closest?.('[data-card]');
    const from = card && findTier(card.dataset.id);
    if (!from) return;
    e.dataTransfer.setData('text/plain', card.dataset.card);
    e.dataTransfer.effectAllowed = 'move';
    S.drag = { base: card.dataset.card, from, ok: new Set(L.moveTargets(view().groups, from).map(L.tierId)) };
    for (const sec of host.querySelectorAll('[data-tier]')) sec.classList.add(S.drag.ok.has(sec.dataset.tier) ? 'drop-can' : 'drop-no');
  });
  const clearDrag = () => { S.drag = null; for (const sec of host.querySelectorAll('[data-tier]')) sec.classList.remove('drop-can', 'drop-no', 'drop-over'); };
  host.addEventListener('dragend', clearDrag);
  host.addEventListener('dragover', (e) => {
    const sec = e.target.closest?.('[data-tier]');
    if (!S.drag || !sec || !S.drag.ok.has(sec.dataset.tier)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    for (const s of host.querySelectorAll('.drop-over')) if (s !== sec) s.classList.remove('drop-over');
    sec.classList.add('drop-over');
  });
  host.addEventListener('drop', (e) => {
    const sec = e.target.closest?.('[data-tier]');
    const d = S.drag;
    clearDrag();
    if (!d || !sec || !d.ok.has(sec.dataset.tier)) return;
    e.preventDefault();
    moveBase(d.from, d.base, sec.dataset.tier);
  });

  paint();
  refresh();
}
