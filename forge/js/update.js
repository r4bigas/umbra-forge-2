// App updates (native/update.rs): the app asks GitHub for the latest release at most once a day (the player can turn
// it off in Configurações), shows a small notice when there is a newer version, and installs it on the player's click:
// the installer is downloaded, checked against GitHub's SHA-256 and run, and the app closes so it can replace the files.
// App only: the browser dev server has no updates.
import { native } from './native.js';
import { t } from './i18n.js';

const KEY = 'umbra:update';
const DAY = 86400000;
let ctx = { toast: () => {}, flush: async () => {} };
let last = null; // last check result
let busy = false;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const keep = (patch) => localStorage.setItem(KEY, JSON.stringify({ ...store(), ...patch }));
const mb = (n) => (n / 1048576).toFixed(0);
/** Release notes (the CHANGELOG's Markdown) as simple HTML: headings, list items and bold; everything else as text. */
export function notesHTML(md) {
  return String(md ?? '').replace(/\r/g, '').split('\n').map((line) => {
    const h = line.match(/^#{1,6}\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(.*)$/);
    const inline = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    if (h) return `<h4>${inline(h[1])}</h4>`;
    if (li) return `<li>${inline(li[1])}</li>`;
    return line.trim() ? `<p>${inline(line)}</p>` : '';
  }).join('').replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
}

/** The words for a failure: the engine's UPD:<code> errors have their own text. */
const failText = (err) => {
  const m = String(err?.message || err);
  const code = m.match(/UPD:(RATE|SUM|NET)/)?.[1];
  return t('upd.fail', { e: code === 'NET' ? t('upd.err.NET') + ' (' + m.replace(/^.*UPD:NET\s*/, '') + ')' : code ? t('upd.err.' + code) : m });
};

/** Whether the app checks by itself (on by default). */
export const autoCheck = () => store().auto !== false;
export function setAutoCheck(on) { keep({ auto: !!on }); }
export const updatesAvailable = () => native.full();

/** Asks GitHub now; returns the result ({ current, latest, newer, notes, page, asset }) or throws. */
export async function checkNow() {
  last = await native.call('update_check');
  keep({ at: Date.now() });
  return last;
}

/** Starts the daily check (main window, app only). c: { toast, flush } (flush saves the open build). */
export function startUpdates(c) {
  ctx = { ...ctx, ...c };
  if (!native.full()) return;
  native.on('native:update', onEvent);
  const s = store();
  if (!autoCheck() || (s.at && Date.now() - s.at < DAY)) return;
  setTimeout(() => checkNow().then((r) => { if (r.newer && r.latest !== store().hidden) notice(r); }).catch(() => {}), 8000);
}

function notice(r) {
  let el = document.querySelector('#upd-banner');
  if (!el) { el = document.createElement('div'); el.id = 'upd-banner'; el.className = 'upd-banner'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.innerHTML = `<span>${esc(t('upd.available', { v: r.latest }))}</span>
    <button type="button" class="btn sm primary" data-upd="open">${t('upd.see')}</button>
    <button type="button" class="btn sm ghost" data-upd="later" aria-label="${esc(t('upd.later'))}" title="${esc(t('upd.later'))}">×</button>`;
  el.onclick = (e) => {
    const b = e.target.closest('[data-upd]');
    if (!b) return;
    if (b.dataset.upd === 'later') keep({ hidden: r.latest });
    el.remove();
    if (b.dataset.upd === 'open') openUpdate(r);
  };
}

function dialog() {
  let d = document.querySelector('#update-dialog');
  if (d) return d;
  d = document.createElement('dialog');
  d.id = 'update-dialog';
  d.className = 'dialog wide';
  d.setAttribute('aria-labelledby', 'update-title');
  document.body.append(d);
  d.onclick = async (e) => {
    const b = e.target.closest('[data-upd]');
    if (!b) return;
    if (b.dataset.upd === 'close') d.close();
    else if (b.dataset.upd === 'page' && last?.page) native.call('open_url', { url: last.page }).catch(() => {});
    else if (b.dataset.upd === 'check') { paint(null, t('upd.checking')); try { paint(await checkNow()); } catch (err) { paint(null, failText(err)); } }
    else if (b.dataset.upd === 'install') install();
  };
  d.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
  return d;
}

function paint(r = last, msg = '') {
  const d = dialog();
  const body = !r ? `<p class="nat-note">${esc(msg)}</p>`
    : `<p class="upd-ver">${t('upd.versions', { cur: esc(r.current), latest: esc(r.latest) })}</p>
      ${r.newer ? `${r.notes ? `<h3>${t('upd.notes')}</h3><div class="upd-notes">${notesHTML(r.notes)}</div>` : ''}
        ${r.asset ? `<p class="nat-note">${t('upd.how', { mb: mb(r.asset.size) })}</p>` : `<p class="nat-note">${t('upd.noAsset')}</p>`}`
        : `<p class="nat-note">${t('upd.upToDate')}</p>`}
      <div class="upd-progress" hidden><progress max="1" value="0"></progress><span></span></div>`;
  const canInstall = r?.newer && r.asset;
  d.innerHTML = `<h2 id="update-title">${t('upd.title')}</h2>${body}
    <div class="dialog-actions">
      ${r?.page ? `<button type="button" class="btn ghost" data-upd="page">${t('upd.page')}</button>` : ''}
      ${r && !r.newer ? `<button type="button" class="btn" data-upd="check">${t('upd.checkAgain')}</button>` : ''}
      <button type="button" class="btn ghost" data-upd="close">${t('common.close')}</button>
      ${canInstall ? `<button type="button" class="btn primary" data-upd="install">${t('upd.install')}</button>` : ''}
    </div>`;
}

/** The update window: the result of the last check, or a check now. */
export async function openUpdate(r = last) {
  const d = dialog();
  paint(r, t('upd.checking'));
  if (!d.open) d.showModal();
  if (!r) { try { paint(await checkNow()); } catch (err) { paint(null, failText(err)); } }
}

async function install() {
  if (busy || !confirm(t('upd.confirm'))) return;
  busy = true;
  const d = dialog();
  for (const b of d.querySelectorAll('[data-upd="install"], [data-upd="close"], [data-upd="check"]')) b.disabled = true;
  d.querySelector('.upd-progress').hidden = false;
  try { await ctx.flush(); } catch { /* the autosave keeps the last state anyway */ }
  native.call('update_install').catch((err) => onEvent({ type: 'error', message: String(err?.message || err) }));
}

function onEvent(ev) {
  const d = document.querySelector('#update-dialog');
  const bar = d?.querySelector('.upd-progress progress'), label = d?.querySelector('.upd-progress span');
  if (ev.type === 'progress' && bar) {
    bar.value = ev.total ? ev.done / ev.total : 0;
    label.textContent = t('upd.progress', { done: mb(ev.done), total: mb(ev.total) });
  } else if (ev.type === 'run' && label) {
    label.textContent = t('upd.running');
  } else if (ev.type === 'error') {
    busy = false;
    if (d) { paint(); d.querySelector('.dialog-actions')?.insertAdjacentHTML('beforebegin', `<p class="nat-note err">${esc(failText(ev.message))}</p>`); }
    ctx.toast(failText(ev.message), false, true);
  }
}
