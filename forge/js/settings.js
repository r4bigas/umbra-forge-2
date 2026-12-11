// Configurações → Integração com o jogo (header gear button, reachable from every tab). Client.txt (automatic or
// picked file, character filter, current state), hotkeys (editable, GdE defaults), overlay test and the rules the
// integration follows. Talks to app/src-tauri/src/native through native.js; in the browser dev server only the
// Client.txt part works, in a plain browser nothing does, and the dialog says so.
import { native } from './native.js';
import { t, getLang, onLangChange } from './i18n.js';
import { load, save, OBS_KEYS, obsPush } from './gde/store.js';
import { copyText } from './gde/clip.js';
import { PRICE_DEFAULTS, PRICE_SCALES } from './overlay/price.js';
import { stashData, stashCfg, setStashCfg, tabLabel } from './overlay/stash.js';
import { tabIds, validTab, OFFSET_MAX, MIN_MAX } from './gde/stash-core.js';
import { quickCfg, setQuick } from './gde/macros-core.js';
import { clientLang, clientLangChosen, setClientLang } from './gde/client-lang.js';
import { autoCheck, setAutoCheck, openUpdate, updatesAvailable } from './update.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// hotkey actions in the order shown (app.rs ACTIONS)
const ACTIONS = ['omnikey', 'priceCheck', 'priceLocked', 'compareItem', 'macroMenu', 'hideout', 'regexMenu', 'overGame', 'runeshape', 'zoneLayouts', 'passiveTree', 'stashPrices', 'myBuild', 'liveSearches'];

let ctx = null;
let cfg = null;
let log = { status: null, state: [] };
let env = null;
let cands = [];
let hk = null;
let subs = [];
let leagues = null;
// trade site login (native trade_auth): { loggedIn, account }, null = not asked yet; waiting = login window open
let auth = null;
let authWaiting = false;
let obsSt = null;

// ---------------------------------------------------------------- OBS mirror (GdE Configurações → Transmissão)
// The app's local server (native/obs.rs) mirrors the overlays by data; it needs the saved lists they read.
export function startObs() {
  if (!native.full()) return;
  for (const k of OBS_KEYS) { const v = load(k, null); if (v !== null) obsPush('gde.' + k, v); }
  obsPush('umbra-forge:lang', getLang());
  onLangChange(() => obsPush('umbra-forge:lang', getLang()));
}
const newKey = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, '0')).join('');
const obsUrl = (only) => `http://127.0.0.1:${cfg.obs.port}/?key=${cfg.obs.key}${only ? '&only=' + only : ''}`;
function obsSection() {
  const full = native.full();
  const o = cfg.obs ?? { enabled: false, port: 47631, key: '' };
  const status = !o.enabled ? '' : obsSt?.running ? `<span class="nat-ok">${t('settings.obsRunning')}</span>${obsSt.clients ? ` · ${t('obs.x.clients', { n: obsSt.clients })}` : ''}` : `<span class="bad">${t('settings.obsStopped')}</span>`;
  return `<section class="nat-sec"><h3>${t('settings.obs')}</h3>
    <p class="nat-note">${t('obs.x.hint')}</p>
    <div class="nat-row"><label><input type="checkbox" data-obs="enabled" ${o.enabled ? 'checked' : ''} ${full ? '' : 'disabled'}> ${t('settings.obsEnabled')}</label>
      <label class="muted">${t('obs.x.port')} <input type="number" min="1024" max="65535" data-obs="port" value="${o.port}" style="width:90px" ${full ? '' : 'disabled'}></label></div>
    ${o.enabled ? `<div class="nat-row">${status}</div>
    <div class="nat-row"><button type="button" class="btn sm primary" data-nat="obs-copy">${t('settings.obsCopy')}</button>
      <button type="button" class="btn sm" data-nat="obs-copy" data-only="hud">${t('obs.x.copyHud')}</button>
      <button type="button" class="btn sm ghost" data-nat="obs-regen">${t('settings.obsRegen')}</button></div>
    <p class="nat-note">${t('settings.obsHowTo')}</p>
    <p class="nat-note">${t('obs.x.warn')}</p>` : ''}
  </section>`;
}

// ---------------------------------------------------------------- price check settings (GdE Configurações → Preço)
// Shared with the price window through localStorage ('gde.price.cfg'). The app registers Ctrl+D / Ctrl+Alt+D only
// while the price check is on (and only with PoE2 in front).
const priceCfg = () => ({ ...PRICE_DEFAULTS, ...load('price.cfg', {}) });
/** Declares the price hotkeys at boot and after a change (main.js). */
// item popup (Ctrl+Alt+C / omnikey), macro and quick regex menus (native/popups.rs, overlay/item|macros|regex.js)
const itemCfg = () => ({ info: true, ...load('item.cfg', {}) });
export function startPopups() {
  native.useHotkeys('popups', ['omnikey', 'macroMenu', 'hideout', 'regexMenu']);
  if (native.full()) native.call('item_watch', { on: itemCfg().info }).catch(() => {});
}
function popupSection() {
  const full = native.full();
  const q = quickCfg();
  const chk = (attr, key, on, label, d) => `<label class="nat-opt"><input type="checkbox" ${attr}="${key}" ${on ? 'checked' : ''} ${full ? '' : 'disabled'}> <span>${label}${d ? `<small class="muted">${d}</small>` : ''}</span></label>`;
  return `<section class="nat-sec"><h3>${t('set.pop.title')}</h3>
    <p class="nat-note">${t('set.pop.about')}</p>
    ${chk('data-item', 'info', itemCfg().info, t('set.pop.item'), t('set.pop.item.d', { k: esc(cfg?.hotkeys?.omnikey || 'Ctrl+Alt+C') }))}
    <p class="nat-note">${t('nat.key.macroMenu')} (${esc(cfg?.hotkeys?.macroMenu || '—')}) · ${t('nat.key.hideout')} (${esc(cfg?.hotkeys?.hideout || '—')}) — ${t('macros.safetyShort')} ${t('set.pop.macros')}</p>
    <h4>${t('settings.quick')} (${esc(cfg?.hotkeys?.regexMenu || '—')})</h4>
    <p class="nat-note">${t('settings.quickHint')}</p>
    ${chk('data-quick', 'onlyFavorites', q.onlyFavorites, t('settings.quickFavs'), t('fs.quickFavs.d'))}
    ${chk('data-quick', 'autoPaste', q.autoPaste, t('settings.quickPaste'), t('settings.quickPasteHint'))}
    ${chk('data-quick', 'closeAfter', q.closeAfter, t('settings.quickClose'))}
    ${chk('data-quick', 'remember', q.remember, t('settings.quickRemember'))}
  </section>`;
}

export function startPrice() {
  native.useHotkeys('price', priceCfg().enabled ? ['priceCheck', 'priceLocked'] : []);
  // PoB2 comparison card (no network): always on, the key can be cleared in the hotkey list
  native.useHotkeys('compare', ['compareItem']);
  // GdE 0.8.0: stash prices while F7 is held (native/stash.rs, overlay/stash.js)
  native.useHotkeys('stash', stashCfg().enabled ? ['stashPrices'] : []);
}

let stashTabs = null;
function stashSection() {
  if (!stashTabs) { stashData().then((d) => { stashTabs = d || { tabs: {} }; paint(); }); return ''; }
  const c = stashCfg();
  const cur = validTab(stashTabs, c.tab);
  const unit = load('price.cfg', {}).coreCurrency === 'chaos' ? 'c' : 'ex';
  const num = (k, v, lo, hi, step) => `<input type="number" data-stash="${k}" value="${v}" min="${lo}" max="${hi}" step="${step}">`;
  return `<section class="nat-sec"><h3>${t('stashov.title')}</h3>
    <p class="nat-note">${t('stashov.about', { key: esc(cfg?.hotkeys?.stashPrices || '—') })}</p>
    <div class="nat-row"><label><input type="checkbox" data-stash="enabled" ${c.enabled ? 'checked' : ''} ${native.full() ? '' : 'disabled'}> ${t('stashov.show')}</label></div>
    <div class="nat-keys">
      <span>${t('stashov.tab')}</span><select data-stash="tab">${tabIds(stashTabs).map((id) => `<option value="${esc(id)}" ${id === cur ? 'selected' : ''}>${esc(tabLabel(id))}</option>`).join('')}</select><small class="muted">${t('stashov.tab.d')}</small>
      <span>${t('stashov.folder')}</span><input type="checkbox" data-stash="folder" ${c.folders[cur] ? 'checked' : ''}><small class="muted">${t('stashov.folder.d')}</small>
      <span>${t('stashov.min')}</span>${num('min', c.min, 0, MIN_MAX, 'any')}<small class="muted">${t('stashov.min.d', { unit })}</small>
      <span>${t('stashov.offX')}</span>${num('offsetX', c.offsetX, -OFFSET_MAX, OFFSET_MAX, 1)}<small class="muted">${t('stashov.off.d')}</small>
      <span>${t('stashov.offY')}</span>${num('offsetY', c.offsetY, -OFFSET_MAX, OFFSET_MAX, 1)}<small class="muted"></small>
      <span>${t('stashov.restore')}</span><button type="button" class="btn sm ghost" data-nat="stash-reset">${t('stashov.restore.btn')}</button><small class="muted">${t('stashov.restore.d')}</small>
    </div>
  </section>`;
}
function setStash(key, el) {
  const c = stashCfg();
  if (key === 'enabled') { setStashCfg({ enabled: el.checked }); startPrice(); }
  else if (key === 'tab') setStashCfg({ tab: el.value });
  else if (key === 'folder') setStashCfg({ folders: { ...c.folders, [validTab(stashTabs, c.tab)]: el.checked } });
  else setStashCfg({ [key]: el.value });
  paint();
  ctx.toast(t('nat.saved'));
}

function priceSection() {
  const p = priceCfg();
  const full = native.full();
  const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  return `<section class="nat-sec"><h3>${t('price.x.settings')}</h3>
    <p class="nat-note">${t('set.price.sub')} ${t('price.x.network')}</p>
    <div class="nat-row"><label><input type="checkbox" data-price="enabled" ${p.enabled ? 'checked' : ''} ${full ? '' : 'disabled'}> ${t('set.price.enable')}</label></div>
    <p class="nat-note">${t('set.price.key1')} (${esc(cfg?.hotkeys?.priceCheck || '—')}): ${t('set.price.key1.d')} · ${t('set.price.key2')} (${esc(cfg?.hotkeys?.priceLocked || '—')}): ${t('set.price.key2.d')}</p>
    <div class="nat-keys">
      <span>${t('set.price.league')}</span><select data-price="league">${opt('', p.league, t('set.price.league.auto'))}${(leagues ?? (p.league ? [{ id: p.league, text: p.league }] : [])).map((l) => opt(l.id, p.league, l.text)).join('')}</select><small class="muted">${t('set.price.league.d')}</small>
      <span>${t('set.price.listing')}</span><select data-price="listing">${['securable', 'available', 'online', 'any'].map((l) => opt(l, p.listing, t('price.listing.' + l))).join('')}</select><small class="muted">${t('set.price.listing.d')}</small>
      <span>${t('set.price.private')}</span><input type="text" data-price="league" value="${esc(/\(PL\d+\)$/.test(p.league) ? p.league : '')}" placeholder="My League (PL12345)"><small class="muted">${t('set.price.private.d')}</small>
      <span>${t('set.price.account')}</span><input type="text" data-price="accountName" value="${esc(p.accountName)}" placeholder="${esc(t('set.price.account.ph'))}"><small class="muted">${t('set.price.account.d')}</small>
      <span>${t('set.price.all')}</span><input type="checkbox" data-price="defaultAll" ${p.defaultAll ? 'checked' : ''}><small class="muted">${t('set.price.all.d')}</small>
      <span>${t('set.price.core')}</span><select data-price="coreCurrency">${opt('exalted', p.coreCurrency, 'Exalted Orb')}${opt('chaos', p.coreCurrency, 'Chaos Orb')}</select><small class="muted">${t('set.price.core.d')}</small>
      <span>${t('set.price.scale')}</span><select data-price="scale">${PRICE_SCALES.map((z) => `<option value="${z}" ${Number(p.scale) === z ? 'selected' : ''}>${Math.round(z * 100)}%</option>`).join('')}</select><small class="muted">${t('set.price.scale.d')}</small>
      <span>${t('set.price.seller')}</span><input type="checkbox" data-price="showSeller" ${p.showSeller ? 'checked' : ''}><small class="muted">${t('set.price.seller.d')}</small>
    </div>
    ${full ? `<div class="nat-row nat-login"><b>${t('set.price.login')}</b>
      <span class="muted">${esc(auth?.loggedIn ? (auth.account ? t('set.price.login.onAs', { name: auth.account }) : t('set.price.login.on')) : authWaiting ? t('set.price.login.waiting') : t('set.price.login.d'))}</span>
      <button type="button" class="btn ghost" data-nat="${auth?.loggedIn ? 'trade-logout' : 'trade-login'}">${t(auth?.loggedIn ? 'set.price.login.logout' : 'set.price.login.login')}</button></div>` : ''}
  </section>`;
}
function setPrice(key, value) {
  if (key === 'scale') value = Number(value);
  save('price.cfg', { ...priceCfg(), [key]: value });
  if (key === 'enabled') startPrice();
  ctx.toast(t('nat.saved'));
}

/** Accelerator text of a keydown ("Ctrl+Alt+D", "F6", "CapsLock"); null while only modifiers are down. */
export function accelOf(e) {
  const k = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(k)) return null;
  const name = k === ' ' ? 'Space' : k === 'Escape' ? null : k.length === 1 ? k.toUpperCase()
    : /^F\d{1,2}$/.test(k) || ['CapsLock', 'Tab', 'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', 'Backspace'].includes(k) ? k
    : k.startsWith('Arrow') ? k.slice(5) : null;
  if (!name) return null;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', name].filter(Boolean).join('+');
}

function stateLine() {
  const area = log.state.find((e) => e.type === 'area');
  const level = log.state.find((e) => e.type === 'level');
  const atLogin = log.state.length && log.state[log.state.length - 1].type === 'login';
  const parts = [];
  if (level) parts.push(t('nat.log.level', { name: level.character, cls: level.className, n: level.level }));
  if (area) parts.push(t('nat.log.area', { id: area.areaId, n: area.areaLevel }));
  if (atLogin) parts.push(t('nat.log.atLogin'));
  return parts.join(' · ') || t('nat.log.noState');
}

function logSection() {
  const st = log.status;
  const manual = !!cfg.log.file;
  const status = !st ? `<span class="muted">${t('nat.log.starting')}</span>`
    : st.ok ? `<span class="nat-ok">✓ ${t('nat.log.reading')}</span> <code>${esc(st.file)}</code>`
    : `<span class="nat-bad">✗ ${st.error === 'not-found' ? t('nat.log.notFound') : esc(st.error)}</span>`;
  return `<section class="nat-sec"><h3>Client.txt</h3>
    <p class="nat-note">${t('nat.log.about')}</p>
    <div class="nat-row">${status}</div>
    <div class="nat-row"><span class="muted">${t('nat.log.now')}</span> <b data-nat="state">${esc(stateLine())}</b></div>
    <div class="nat-row"><label><input type="radio" name="nat-mode" value="auto" ${manual ? '' : 'checked'}> ${t('nat.log.auto')}</label>
      <label><input type="radio" name="nat-mode" value="manual" ${manual ? 'checked' : ''}> ${t('nat.log.manual')}</label>
      <button type="button" class="btn sm" data-nat="redetect">${t('nat.log.redetect')}</button></div>
    ${cands.length ? `<ul class="nat-cands">${cands.map((c) => `<li><button type="button" class="btn sm ghost" data-nat="use" data-file="${esc(c.file)}">${t('nat.log.use')}</button><code>${esc(c.file)}</code><small class="muted">${c.mtime ? new Date(c.mtime).toLocaleString() : ''}</small></li>`).join('')}</ul>`
      : `<p class="nat-note">${t('nat.log.noneFound')}</p>`}
    <div class="nat-row"><input type="text" data-nat="file" placeholder="${esc(t('nat.log.filePh'))}" value="${esc(cfg.log.file || '')}" aria-label="${esc(t('nat.log.filePh'))}">
      <button type="button" class="btn sm primary" data-nat="save-file">${t('common.save')}</button></div>
    <div class="nat-row"><label>${t('nat.log.character')} <input type="text" data-nat="character" maxlength="40" value="${esc(cfg.log.character)}" placeholder="${esc(t('nat.log.characterPh'))}"></label>
      <button type="button" class="btn sm" data-nat="save-char">${t('common.save')}</button></div>
  </section>`;
}

function keysSection() {
  const full = native.full();
  const reg = new Map((hk?.registered ?? []).map((r) => [r.action, r.accel]));
  const used = new Set(hk?.used ?? []);
  return `<section class="nat-sec"><h3>${t('nat.keys.title')}</h3>
    ${full ? '' : `<p class="nat-note">${t('nat.keys.appOnly')}</p>`}
    <p class="nat-note">${t('nat.keys.about')}</p>
    <div class="nat-keys">${ACTIONS.map((a) => `<span>${t('nat.key.' + a)}</span>
      <input type="text" readonly data-key="${a}" value="${esc(cfg.hotkeys[a])}" placeholder="${esc(t('nat.keys.off'))}" aria-label="${esc(t('nat.key.' + a))}" ${full ? '' : 'disabled'}>
      <small class="muted">${reg.has(a) ? `<span class="nat-ok">${t('nat.keys.active')}</span>` : used.has(a) ? t('nat.keys.waiting') : t('nat.keys.unused')}</small>`).join('')}</div>
    <div class="nat-row"><label><input type="checkbox" data-nat="omnikey" ${cfg.omnikey ? 'checked' : ''} ${full ? '' : 'disabled'}> ${t('nat.keys.omnikeyOn')}</label>
      <button type="button" class="btn sm ghost" data-nat="keys-default" ${full ? '' : 'disabled'}>${t('nat.keys.defaults')}</button></div>
    <p class="nat-note">${t('nat.keys.capture')}</p>
  </section>`;
}

function updateSection() {
  if (!updatesAvailable()) return '';
  return `<section class="nat-sec"><h3>${t('upd.title')}</h3>
    <p class="nat-note">${t('upd.about', { v: esc(env?.version || '') })}</p>
    <div class="nat-row"><label><input type="checkbox" data-nat="upd-auto" ${autoCheck() ? 'checked' : ''}> ${t('upd.auto')}</label>
      <button type="button" class="btn sm" data-nat="upd-check">${t('upd.checkNow')}</button></div>
  </section>`;
}

function overlaySection() {
  const full = native.full();
  return `<section class="nat-sec"><h3>${t('nat.game.title')}</h3>
    <p class="nat-note">${t('nat.game.about')}</p>
    <div class="nat-row"><input type="text" maxlength="80" data-nat="game-title" value="${esc(cfg.game?.title || '')}" placeholder="${esc(t('nat.game.ph'))}" aria-label="${esc(t('nat.game.title'))}" ${full ? '' : 'disabled'}>
      <button type="button" class="btn sm" data-nat="save-game-title" ${full ? '' : 'disabled'}>${t('common.save')}</button></div>
    <div class="nat-row"><label>${t('regex.x.client')}
      <select data-client>${['', 'en', 'pt'].map((l) => `<option value="${l}" ${(clientLangChosen() ? clientLang() : '') === l ? 'selected' : ''}>${l === '' ? t('nat.client.auto', { lang: clientLang() === 'pt' ? 'Português' : 'English' }) : l === 'en' ? 'English' : 'Português'}</option>`).join('')}</select></label></div>
    <p class="nat-note">${t('regex.x.clientHint')}</p>
  </section>
  <section class="nat-sec"><h3>${t('nat.ov.title')}</h3>
    <p class="nat-note">${t('nat.ov.about')}</p>
    <div class="nat-row"><button type="button" class="btn sm" data-nat="probe" ${full ? '' : 'disabled'}>${t('nat.ov.test')}</button>
      <button type="button" class="btn sm ghost" data-nat="ov-reset" ${full ? '' : 'disabled'}>${t('nat.ov.reset')}</button>
      ${env ? `<span class="muted">${env.available ? (env.poeFocused ? t('nat.env.poe') : t('nat.env.noPoe')) : t('nat.env.noDetect')}</span>` : ''}</div>
  </section>`;
}

function paint() {
  const body = $('#settings-body');
  if (!native.available()) {
    body.innerHTML = `<p class="nat-note">${t('nat.none')}</p>`;
    return;
  }
  if (!cfg) { body.innerHTML = `<p class="muted">${t('nat.loading')}</p>`; return; }
  body.innerHTML = `${native.mode === 'dev' ? `<p class="nat-note">${t('nat.devMode')}</p>` : ''}
    ${logSection()}${keysSection()}${priceSection()}${stashSection()}${popupSection()}${obsSection()}${overlaySection()}${updateSection()}
    <section class="nat-sec"><h3>${t('nat.rules.title')}</h3><p class="nat-note">${t('nat.rules.text')}</p></section>`;
}

async function refresh() {
  try {
    [cfg, log, cands] = await Promise.all([native.call('config_get'), native.call('log_state'), native.call('log_candidates')]);
    if (native.full()) [hk, env, obsSt] = await Promise.all([native.call('hotkeys_state'), native.call('env'), native.call('obs_state')]);
    if (native.full() && !leagues) native.call('price_leagues').then((r) => { leagues = r.list; paint(); }).catch(() => {});
  } catch (e) { ctx.toast(String(e?.message || e), false, true); }
  paint();
}

async function saveCfg(next) {
  try { cfg = await native.call('config_set', next); } catch (e) { ctx.toast(String(e?.message || e), false, true); return; }
  ctx.toast(t('nat.saved'));
  setTimeout(refresh, 700); // the log follower restarts on its next tick
}

function bind(d) {
  d.onclick = async (e) => {
    const b = e.target.closest('[data-nat]');
    if (!b) return;
    const act = b.dataset.nat;
    if (act === 'redetect') { await native.call('log_restart'); setTimeout(refresh, 700); }
    else if (act === 'use') saveCfg({ ...cfg, log: { ...cfg.log, file: b.dataset.file } });
    else if (act === 'save-file') saveCfg({ ...cfg, log: { ...cfg.log, file: $('[data-nat="file"]', d).value.trim() || null } });
    else if (act === 'save-char') saveCfg({ ...cfg, log: { ...cfg.log, character: $('[data-nat="character"]', d).value.trim() } });
    else if (act === 'save-game-title') saveCfg({ ...cfg, game: { ...(cfg.game || {}), title: $('[data-nat="game-title"]', d).value.trim() } });
    else if (act === 'keys-default') { const def = await native.call('config_defaults'); saveCfg({ ...cfg, hotkeys: def.hotkeys, omnikey: def.omnikey }); }
    else if (act === 'probe') {
      // shown even without PoE2 in front, for a few seconds
      await native.call('overlay_show', { kind: 'probe', show: true, force: true });
      setTimeout(() => native.call('overlay_send', { kind: 'probe', payload: { text: t('nat.ov.probe') } }), 400);
      setTimeout(() => native.call('overlay_show', { kind: 'probe', show: false }), 8000);
    } else if (act === 'obs-copy') { if (await copyText(obsUrl(b.dataset.only), ctx.toast)) ctx.toast(t('settings.obsCopied')); }
    else if (act === 'obs-regen') { if (confirm(t('obs.x.regenConfirm'))) saveCfg({ ...cfg, obs: { ...cfg.obs, key: newKey() } }); }
    else if (act === 'upd-check') { d.close(); openUpdate(null); }
    else if (act === 'stash-reset') { setStashCfg({ offsetX: 0, offsetY: 0 }); paint(); ctx.toast(t('nat.saved')); }
    else if (act === 'ov-reset') { await native.call('overlay_reset'); ctx.toast(t('nat.saved')); }
    else if (act === 'trade-login') {
      try { await native.call('trade_login', { title: t('set.price.login') }); authWaiting = true; paint(); } catch (err) { ctx.toast(String(err?.message || err), false, true); }
    } else if (act === 'trade-logout') { auth = await native.call('trade_logout').catch(() => ({ loggedIn: false, account: '' })); authWaiting = false; paint(); }
  };
  d.onchange = (e) => {
    const pk = e.target.dataset.price;
    const ok = e.target.dataset.obs;
    if (e.target.dataset.client !== undefined) { setClientLang(e.target.value); paint(); ctx.toast(t('nat.saved')); return; }
    if (ok === 'enabled') { saveCfg({ ...cfg, obs: { ...cfg.obs, enabled: e.target.checked, key: cfg.obs.key || newKey() } }); return; }
    if (ok === 'port') { const n = Math.round(Number(e.target.value)); if (n >= 1024 && n <= 65535) saveCfg({ ...cfg, obs: { ...cfg.obs, port: n } }); return; }
    if (e.target.dataset.item) { save('item.cfg', { ...itemCfg(), [e.target.dataset.item]: e.target.checked }); startPopups(); ctx.toast(t('nat.saved')); return; }
    if (e.target.dataset.quick) { setQuick({ [e.target.dataset.quick]: e.target.checked }); ctx.toast(t('nat.saved')); return; }
    if (e.target.dataset.stash) { setStash(e.target.dataset.stash, e.target); return; }
    if (pk) { setPrice(pk, e.target.type === 'checkbox' ? e.target.checked : e.target.value.trim()); return; }
    if (e.target.name === 'nat-mode' && e.target.value === 'auto') saveCfg({ ...cfg, log: { ...cfg.log, file: null } });
    if (e.target.dataset.nat === 'upd-auto') { setAutoCheck(e.target.checked); ctx.toast(t('nat.saved')); return; }
    if (e.target.dataset.nat === 'omnikey') saveCfg({ ...cfg, omnikey: e.target.checked });
  };
  // hotkey fields: focus, press the combination; Backspace/Delete clears (off), Esc cancels
  d.onkeydown = (e) => {
    const inp = e.target.closest?.('[data-key]');
    if (!inp) return;
    if (e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { inp.value = cfg.hotkeys[inp.dataset.key]; inp.blur(); return; }
    const accel = e.key === 'Backspace' || e.key === 'Delete' ? '' : accelOf(e);
    if (accel === null) return;
    inp.value = accel;
    saveCfg({ ...cfg, hotkeys: { ...cfg.hotkeys, [inp.dataset.key]: accel } });
  };
}

export async function openSettings(c) {
  ctx = c;
  const d = $('#settings-dialog');
  bind(d);
  paint();
  d.showModal();
  for (const u of subs) u();
  subs = [
    native.on('native:log', (ev) => {
      if (ev.type === 'status') { log.status = ev; paint(); return; }
      if (ev.type === 'death') return;
      log.state = [...log.state.filter((s) => s.type !== ev.type && !(ev.type === 'area' && s.type === 'login')), ev];
      const el = $('[data-nat="state"]', d);
      if (el) el.textContent = stateLine();
    }),
    native.on('native:env', (e) => { env = e; }),
    native.on('native:trade-auth', (st) => { auth = st; authWaiting = false; paint(); }),
  ];
  if (native.full()) native.call('trade_auth').then((st) => { auth = st; paint(); }).catch(() => {});
  d.addEventListener('close', () => { for (const u of subs) u(); subs = []; }, { once: true });
  await refresh();
}
