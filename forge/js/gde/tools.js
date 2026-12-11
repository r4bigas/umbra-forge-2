// Ferramentas tab, ported from Guia do Exilado (src/app/pages/tools + core/tools.service.ts, MIT): side menu with
// Craft (GdE 0.6.6's craft simulator, craft.js) and Profit Calculator ("em breve", as in GdE), Alarmes (time picker, active alarms, stopwatch, saved alarms,
// sound), Diário (GdE's Notas: notes from templates with objectives and progress; named Diário so it is not mistaken
// for the build's Notas tab) and Trocas (ratio calculator + buy/sell journal with balance). Logic in tools-core.js.
// Alarms live at module level: the 250 ms ticker starts with the app (startAlarms, from main.js), keeps running while
// other tabs are open, and a finished alarm plays GdE's WebAudio chime and shows an Umbra toast wherever the user is.
// Macros: GdE's chat macro list (macros-core.js), sent in the game from the macro menu overlay (overlay/macros.js).
// "Mostrar no jogo": the alarm window (D.overlay) and pinned notes are overlays (overlay/alarm.js, overlay/note.js)
// fed from here; their clicks come back as 'native:overlay-msg'.
import * as T from './tools-core.js';
import * as MC from './macros-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { t, locale } from '../i18n.js';
import { native } from '../native.js';
import { mountCraft } from './craft.js';
import { mountComparePanel, queueComparePanel } from './compare-view.js';
import { mountUpgrade } from './upgrade.js';
import { mountAnoints } from './anoints.js';
import { mountRunes } from './runes.js';
import { mountLootfilter } from './lootfilter.js';
import { mountLive } from './live.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RING_MS = 12000;
const QUICK = [1, 5, 10, 15, 30];
// labels are i18n keys
const TABS = [
  ['craft', 'sliders', 'nav.craft'],
  ['compare', 'swords', 'compare.tool.title'],
  ['upgrade', 'target', 'pob.up.title'],
  ['anoints', 'drop', 'anoints.title'],
  ['runes', 'coins', 'runesov.title'],
  ['lootfilter', 'layers', 'lf.title'],
  ['live', 'broadcast', 'live.title'],
  ['profit', 'spark', 'nav.profit'],
  ['alarm', 'timer', 'widget.alarms'],
  ['notes', 'book', 'tools.x.diary'],
  ['trades', 'swap', 'tools.trades'],
  ['macros', 'chat', 'macros.title'],
];
const SOON = {
  profit: ['nav.profit', 'soon.profit.desc'],
};
/** The tools the command palette lists: [key, icon, i18n key], without the ones still to come. */
export const TOOL_TABS = TABS.filter(([k]) => !SOON[k]);
/** Picks the tool the Ferramentas tab shows next time it renders (the palette then opens the tab). */
export function selectTool(k) { if (TOOL_TABS.some(([x]) => x === k)) { S.tab = k; S.noteMenu = S.iconMenu = false; } }

// Saved data (same keys as GdE: gde.tools.v1, gde.trades.v1) and view state survive tab switches.
const D = T.restore(load('tools.v1', null));
let trades = T.restoreTrades(load('trades.v1', []));
const S = {
  tab: 'alarm', min: 5, sec: 0, label: '', editing: null, draft: { label: '', min: 5, icon: 'timer' },
  noteSel: null, noteMenu: false, iconMenu: false, newTask: '', search: '',
  give: 0, get: 0, mGive: 0, mGet: 0, kind: 'sell', what: '', qty: 1, currency: 'Divine',
};
let root = null;
let toast = null;
let timer = null;
let ringTimer = null;
let audio = null;
let saveWarned = false;

function persist() {
  syncWidgets();
  if (save('tools.v1', D) || saveWarned) return;
  saveWarned = true;
  toast?.(t('tools.x.couldNotSaveBrowser'), false, true);
}
function persistTrades() {
  if (!save('trades.v1', trades) && !saveWarned) { saveWarned = true; toast?.(t('tools.x.couldNotSaveBrowser'), false, true); }
}

// ---------------------------------------------------------------- sound (GdE beep: three short rising tones)
function beep() {
  if (!D.sound) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    const vol = Math.min(1, Math.max(0, D.volume));
    const start = audio.currentTime + 0.02;
    [659.25, 783.99, 987.77].forEach((f, i) => { // E5, G5, B5
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t0 = start + i * 0.18;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.35 * vol, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + 0.35);
    });
  } catch { /* no audio available */ }
}

const ringing = () => D.alarms.some((a) => a.state === 'ringing');
function startRinging() {
  beep();
  if (ringTimer) return;
  const began = Date.now();
  // repeats every 2 s for up to 12 s; then the alarm stays marked "Acabou!" until dismissed
  ringTimer = setInterval(() => {
    if (!ringing() || Date.now() - began > RING_MS) return stopRinging();
    beep();
  }, 2000);
}
function stopRinging() { clearInterval(ringTimer); ringTimer = null; }
const stopRingingIfNone = () => { if (!ringing()) stopRinging(); };

// ---------------------------------------------------------------- ticker (module level, independent of the view)
const visible = () => root?.isConnected && !root.hidden;

function loop() {
  const now = Date.now();
  if (!D.alarms.some((a) => a.state === 'running') && D.sw.since === null) return;
  const r = T.tick(D.alarms, now);
  if (r.due.length) {
    D.alarms = r.list;
    persist();
    startRinging();
    const names = r.due.map((a) => `“${a.label || T.clock(a.total)}”`).join(', ');
    toast?.(r.due.length > 1 ? t('tools.x.alarmsFinished', { names }) : t('tools.x.alarmFinished', { names }));
    if (visible()) paint();
  } else if (visible() && S.tab === 'alarm') live(now);
}

// ---------------------------------------------------------------- widgets over the game (GdE alarm / note widgets)
let ovClosed = null; // alarm ids present when the player closed the alarm window: it comes back with the next alarm
const ovKey = { alarm: null, note: null };
function syncWidgets() {
  if (!native.full()) return;
  if (ovClosed && D.alarms.some((a) => !ovClosed.has(a.id))) ovClosed = null;
  const alarms = D.overlay && !ovClosed ? D.alarms : [];
  const notes = D.notes.filter((n) => n.pinned);
  for (const [kind, payload, on] of [['alarm', { alarms }, alarms.length > 0], ['note', { notes }, notes.length > 0]]) {
    const key = JSON.stringify(payload);
    if (key === ovKey[kind]) continue;
    ovKey[kind] = key;
    native.call('overlay_show', { kind, show: on }).catch(() => {});
    native.call('overlay_send', { kind, payload }).catch(() => {});
  }
}
function onWidget({ kind, payload: p }) {
  const now = Date.now();
  if (kind === 'alarm') {
    switch (p?.act) {
      case 'pause': D.alarms = T.pauseAlarm(D.alarms, p.id, now); break;
      case 'resume': D.alarms = T.resumeAlarm(D.alarms, p.id, now); break;
      case 'repeat': D.alarms = T.restartAlarm(D.alarms, p.id, now); break;
      case 'stop': case 'dismiss': D.alarms = T.removeAlarm(D.alarms, p.id); break;
      case 'close': ovClosed = new Set(D.alarms.map((a) => a.id)); break;
      default: return;
    }
    stopRingingIfNone();
  } else if (kind === 'note') {
    if (p?.act === 'task') D.notes = T.toggleTask(D.notes, p.note, p.task, now);
    else if (p?.act === 'unpin') D.notes = T.updateNote(D.notes, p.note, { pinned: false }, now);
    else return;
  } else return;
  persist();
  if (visible()) paint();
}

/** Starts the alarm clock once; alarms that ended while the app was closed ring now (as in GdE). */
export function startAlarms(toastFn) {
  toast ??= toastFn;
  if (timer) return;
  timer = setInterval(loop, 250);
  native.on('native:overlay-msg', onWidget);
  syncWidgets();
  loop();
}

/** Updates only the running numbers, so typing and focus are never disturbed by the clock. */
function live(now) {
  for (const a of D.alarms) {
    const t = root.querySelector(`[data-left="${a.id}"]`);
    if (t && a.state === 'running') t.textContent = T.clock(T.leftOf(a, now));
    const b = root.querySelector(`[data-bar="${a.id}"]`);
    if (b) b.style.width = `${T.pctOf(a, now)}%`;
  }
  const sw = root.querySelector('[data-sw]');
  if (sw) sw.textContent = T.clock(T.swElapsed(D.sw, now), true);
}

// ---------------------------------------------------------------- Alarmes
const total = () => S.min * 60 + S.sec;
const face = () => `${String(S.min).padStart(2, '0')}:${String(S.sec).padStart(2, '0')}`;

function dialLive() {
  root.querySelector('[data-face]').textContent = face();
  root.querySelector('.tl-arc').setAttribute('stroke-dasharray', T.dash(total()));
  for (const c of root.querySelectorAll('[data-act="quick"]')) c.setAttribute('aria-pressed', String(total() === Number(c.dataset.v) * 60));
  for (const b of root.querySelectorAll('[data-act="start"], [data-act="save-cur"]')) b.disabled = total() < 1;
}

function alarmRow(a, now) {
  const ring = a.state === 'ringing';
  const btn = (act, ic, title) => `<button type="button" class="tl-ic" data-act="${act}" data-id="${a.id}" title="${title}" aria-label="${title}">${ic}</button>`;
  return `<div class="tl-alarm ${a.state}">
    <span class="tl-alabel">${esc(a.label || T.clock(a.total))}${a.state === 'paused' ? ` <small>· ${t('tools.x.paused')}</small>` : ''}</span>
    <div class="tl-amain"><strong data-left="${a.id}">${ring ? t('tools.done') : T.clock(T.leftOf(a, now))}</strong>
      <div class="tl-aact">
        ${a.state === 'running' ? btn('pause', gi('pause', 18), t('tools.pause')) : a.state === 'paused' ? btn('resume', gi('play', 18), t('tools.resume')) : ''}
        ${btn('restart', gi('reset', 18), t('tools.restart'))}${btn('remove', gi('trash', 17), t('mp.remove'))}
      </div></div>
    <div class="tl-bar"><i data-bar="${a.id}" style="width:${T.pctOf(a, now)}%"></i></div></div>`;
}

function alarmView() {
  const now = Date.now();
  const tt = total();
  const ticks = Array.from({ length: 12 }, (_, i) => `<line x1="100" y1="10" x2="100" y2="17" transform="rotate(${i * 30} 100 100)"/>`).join('');
  const d = S.draft;
  const editor = S.editing ? `<div class="tl-editor">
      <input type="text" maxlength="40" placeholder="${t('tools.presetName')}" aria-label="${t('tools.x.savedAlarmName')}" data-in="d.label" value="${esc(d.label)}">
      <div class="tl-edrow"><label class="tl-mins"><input type="number" min="1" max="999" data-in="d.min" value="${d.min}" aria-label="${t('tools.x.minutes')}"> <span>min</span></label>
        <div class="tl-icons" role="group" aria-label="${t('macros.iconLabel')}">${T.PRESET_ICONS.map((i) => `<button type="button" class="tl-ic" data-act="d-icon" data-v="${i}" aria-pressed="${d.icon === i}" aria-label="${i}">${gi(i, 18)}</button>`).join('')}</div></div>
      <div class="tl-actions"><button type="button" class="btn sm primary" data-act="preset-save">${t('common.save')}</button><button type="button" class="btn sm ghost" data-act="preset-cancel">${t('common.cancel')}</button></div>
    </div>` : '';
  return `<div class="tl-al">
    <section class="tl-card tl-new">
      <h3>${gi('bell', 20, 1.8)} ${t('tools.newAlarm')}</h3>
      <div class="tl-newbody">
        <div class="tl-dial" data-wheel title="${t('tools.wheelHint')}">
          <svg viewBox="0 0 200 200" aria-hidden="true"><circle class="tl-track" cx="100" cy="100" r="82"/>
            <circle class="tl-arc" cx="100" cy="100" r="82" stroke-dasharray="${T.dash(tt)}" transform="rotate(-90 100 100)"/><g class="tl-ticks">${ticks}</g></svg>
          <div class="tl-face"><b data-face>${face()}</b><span>${t('tools.countdown')}</span></div>
        </div>
        <div class="tl-ctl">
          <div class="chips" role="group" aria-label="${t('tools.x.quickTimes')}">${QUICK.map((q) => `<button type="button" class="chip" data-act="quick" data-v="${q}" aria-pressed="${tt === q * 60}">${q}m</button>`).join('')}</div>
          <div class="tl-steppers">
            <div class="tl-stepper"><button type="button" data-act="min" data-v="-1" aria-label="${t('tools.x.1MinuteLess')}">${gi('chevronLeft', 16)}</button>
              <input type="number" min="0" max="999" data-in="min" value="${S.min}" aria-label="${t('tools.x.minutes')}"><button type="button" data-act="min" data-v="1" aria-label="${t('tools.x.1MinuteMore')}">${gi('chevronRight', 16)}</button><span>min</span></div>
            <div class="tl-stepper"><button type="button" data-act="sec" data-v="-5" aria-label="${t('tools.x.5SecondsLess')}">${gi('chevronLeft', 16)}</button>
              <input type="number" min="0" max="59" data-in="sec" value="${S.sec}" aria-label="${t('tools.x.seconds')}"><button type="button" data-act="sec" data-v="5" aria-label="${t('tools.x.5SecondsMore')}">${gi('chevronRight', 16)}</button><span>${t('tools.x.sec')}</span></div>
          </div>
          <input type="text" maxlength="40" placeholder="${t('tools.labelPh')}" aria-label="${t('tools.x.alarmName')}" data-in="label" value="${esc(S.label)}">
          <div class="tl-actions">
            <button type="button" class="btn primary" data-act="start" ${tt < 1 ? 'disabled' : ''}>${gi('play', 17)} ${t('tools.start')}</button>
            <button type="button" class="btn" data-act="save-cur" title="${t('tools.saveHint')}" ${tt < 1 ? 'disabled' : ''}>${t('common.save')}</button>
          </div>
        </div>
      </div>
    </section>

    <section class="tl-card tl-active">
      <header class="tl-head"><h3>${gi('hourglass', 20, 1.8)} ${t('tools.active')}</h3>
        ${ringing() ? `<button type="button" class="btn sm primary" data-act="silence">${t('tools.silence')}</button>` : `<span class="tl-count">${D.alarms.length}</span>`}</header>
      ${D.alarms.length ? D.alarms.map((a) => alarmRow(a, now)).join('') : `<p class="tl-muted">${t('tools.noAlarms')}</p>`}
      <div class="tl-sw">${gi('timer', 18, 1.8)}<span>${t('tools.stopwatch')}</span><strong data-sw>${T.clock(T.swElapsed(D.sw, now), true)}</strong>
        <button type="button" class="btn sm primary" data-act="sw">${D.sw.since !== null ? `${gi('pause', 14)} ${t('tools.pause')}` : `${gi('play', 14)} ${t('tools.startShort')}`}</button>
        <button type="button" class="btn sm" data-act="sw-reset">${gi('reset', 14)} ${t('tools.reset')}</button></div>
    </section>

    <section class="tl-card tl-presets">
      <header class="tl-head"><h3>${gi('bookmark', 20, 1.8)} ${t('tools.myAlarms')}</h3><button type="button" class="tl-link" data-act="preset-new">+ ${t('tools.newShort')}</button></header>
      ${editor}
      <div class="tl-pgrid">${D.presets.length ? D.presets.map((p) => `<div class="tl-preset">
          <span class="tl-pic">${gi(p.icon, 22, 1.6)}</span><span class="tl-pname">${esc(p.label)}</span><span class="tl-ptime">${T.short(p.secs)}</span>
          <button type="button" class="tl-ic" data-act="preset-edit" data-id="${p.id}" title="${t('tools.edit')}" aria-label="${esc(t('tools.x.edit', { name: p.label }))}">${gi('edit', 16)}</button>
          <button type="button" class="tl-ic" data-act="preset-del" data-id="${p.id}" title="${t('mp.remove')}" aria-label="${esc(t('tools.x.remove', { name: p.label }))}">${gi('trash', 16)}</button>
          <button type="button" class="tl-play" data-act="preset-start" data-id="${p.id}" title="${t('tools.start')}" aria-label="${esc(t('tools.x.start', { name: p.label }))}">${gi('play', 15, 2.2)}</button>
        </div>`).join('') : `<p class="tl-muted">${t('tools.noPresets')}</p>`}</div>
    </section>
  </div>
  <footer class="tl-bottom">
    <label class="tl-check"><input type="checkbox" data-in="sound" ${D.sound ? 'checked' : ''}> ${t('tools.sound')}</label>
    <input type="range" min="0.1" max="1" step="0.05" data-in="volume" value="${D.volume}" aria-label="Volume" ${D.sound ? '' : 'disabled'}>
    <span class="tl-pct" data-vol>${(D.volume * 100).toFixed(0)}%</span>
    <button type="button" class="btn sm" data-act="test" ${D.sound ? '' : 'disabled'}>${t('tools.test')}</button>
    ${native.full() ? `<label class="tl-check" title="${esc(t('tools.overlayHint'))}"><input type="checkbox" data-in="overlay" ${D.overlay ? 'checked' : ''}> ${t('tools.overlay')}</label>` : ''}
  </footer>`;
}

// ---------------------------------------------------------------- Diário (GdE Notas)
const note = () => D.notes.find((n) => n.id === S.noteSel) ?? D.notes[0] ?? null;
const tplButtons = (cls, size) => T.NOTE_TEMPLATES.map((x) => `<button type="button" class="${cls}" data-act="note-new" data-v="${x.id}">${gi(x.icon, size, 1.6)}<span>${esc(x.title || t('notes.blank'))}</span></button>`).join('');

function notesView() {
  const n = note();
  const list = T.searchNotes(D.notes, S.search);
  const side = `<aside class="tl-nside">
      <div class="tl-newnote"><button type="button" class="btn" data-act="note-menu" aria-expanded="${S.noteMenu}">${gi('plus', 17)} ${t('tools.newNote')}</button>
        ${S.noteMenu ? `<div class="tl-menu">${tplButtons('', 20)}</div>` : ''}</div>
      <input type="search" placeholder="${t('notes.search')}" aria-label="${t('tools.x.searchNotes')}" data-in="search" value="${esc(S.search)}">
      ${list.length ? `<span class="tl-sec">${t('notes.mine')}</span>${list.map((x) => `<button type="button" class="tl-nrow" data-act="note-sel" data-id="${x.id}" aria-pressed="${n?.id === x.id}">${gi(x.icon || 'edit', 19, 1.6)}<span data-ntitle="${x.id}">${esc(T.noteTitle(x) || t('tools.untitled'))}</span></button>`).join('')}` : ''}
      ${D.notes.length ? '' : `<p class="tl-muted">${t('tools.noNotes')}</p>`}
    </aside>`;
  if (!n) {
    return `<div class="tl-diary">${side}<section class="tl-nedit tl-nempty"><h3>${t('notes.start')}</h3><p class="tl-muted">${t('tools.pickNote')}</p>
      <div class="tl-tpls">${tplButtons('tl-tpl', 24)}</div></section></div>`;
  }
  const tasks = n.tasks ?? [];
  return `<div class="tl-diary">${side}<section class="tl-nedit">
    <div class="tl-etop"><div class="tl-ipick"><button type="button" class="tl-bigic" data-act="icon-menu" aria-expanded="${S.iconMenu}" title="${t('notes.icon')}" aria-label="${t('notes.icon')}">${gi(n.icon || 'edit', 26, 1.6)}</button>
        ${S.iconMenu ? `<div class="tl-imenu">${T.NOTE_ICONS.map((i) => `<button type="button" class="tl-ic" data-act="note-icon" data-v="${i}" aria-pressed="${(n.icon || 'edit') === i}" aria-label="${i}">${gi(i, 19)}</button>`).join('')}</div>` : ''}</div>
      ${native.full() ? `<button type="button" class="btn sm${n.pinned ? ' primary' : ''}" data-act="note-pin" aria-pressed="${!!n.pinned}" title="${esc(t('tools.pinHint'))}">${gi('pin', 15)} ${t(n.pinned ? 'widget.unpin' : 'widget.show')}</button>` : ''}
      <button type="button" class="tl-ic tl-del" data-act="note-del" title="${t('tools.x.deleteNote')}" aria-label="${t('tools.x.deleteNote')}">${gi('trash', 18)}</button></div>
    <input class="tl-title" type="text" maxlength="60" placeholder="${t('tools.titlePh')}" aria-label="${t('tools.titlePh')}" data-note="title" value="${esc(n.title)}">
    <textarea class="tl-area" rows="3" placeholder="${t('tools.textPh')}" aria-label="${t('tools.x.description')}" data-note="text">${esc(n.text)}</textarea>
    <div class="tl-ghead"><b>${t('notes.goals')}</b><span>${T.doneOf(n)}/${tasks.length}</span></div>
    <div class="tl-bar"><i style="width:${T.notePct(n)}%"></i></div>
    <ul class="tl-tasks">${tasks.map((k) => `<li class="${k.done ? 'done' : ''}">
        <button type="button" class="tl-chk" data-act="task-toggle" data-id="${k.id}" aria-pressed="${k.done}" aria-label="${esc(k.text)}">${k.done ? gi('check', 15, 2.6) : ''}</button>
        <span>${esc(k.text)}</span><button type="button" class="tl-x" data-act="task-del" data-id="${k.id}" title="${t('mp.remove')}" aria-label="${esc(t('tools.x.remove', { name: k.text }))}">×</button></li>`).join('')}</ul>
    <div class="tl-add"><input type="text" maxlength="120" placeholder="${t('notes.addTask')}" aria-label="${t('tools.x.newTask')}" data-in="newTask" value="${esc(S.newTask)}">
      <button type="button" class="tl-ic" data-act="task-add" aria-label="${t('tools.x.addTask')}">${gi('plus', 18)}</button></div>
    <footer class="tl-foot">${gi('check', 15, 2.2)} ${t('notes.local')}</footer>
  </section></div>`;
}

// ---------------------------------------------------------------- Trocas
function calcOut() {
  const r = T.ratio(S.give, S.get);
  const d = T.diff(S.give, S.get, S.mGive, S.mGet);
  return `<div class="tl-out"><div><b>${r.perOne}</b><span>${t('trades.perOne')}</span></div><div><b>${r.inverse}</b><span>${t('trades.inverse')}</span></div></div>
    ${d === null ? '' : `<p class="tl-diff ${d >= 0 ? 'good' : 'bad'}">${d >= 0 ? t('tools.x.yourOfferBeatsThe', { n: Math.abs(d) }) : t('tools.x.yourOfferIsWorse', { n: Math.abs(d) })}</p>`}`;
}

function tradesView() {
  const num = (k, label) => `<label>${label}<input type="number" min="0" step="any" data-in="${k}" value="${S[k] || ''}" placeholder="0"></label>`;
  const bal = T.balance(trades);
  const date = (ts) => new Date(ts).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' });
  return `<div class="tl-trades">
    <section class="tl-card"><h3>${t('trades.ratio')}</h3>
      <p class="tl-muted">${t('trades.ratioHint')}</p>
      <div class="tl-rgrid">
        <div class="tl-pair">${num('give', t('trades.give'))}<span aria-hidden="true">→</span>${num('get', t('trades.get'))}</div>
        <div class="tl-pair">${num('mGive', t('trades.marketGive'))}<span aria-hidden="true">→</span>${num('mGet', t('trades.marketGet'))}</div>
        <div class="tl-calc" data-calc aria-live="polite">${calcOut()}</div>
      </div>
    </section>
    <section class="tl-card">
      <header class="tl-head"><h3>${t('trades.log')}</h3>${trades.length ? `<button type="button" class="tl-link" data-act="trades-clear">${t('trades.clear')}</button>` : ''}</header>
      <div class="tl-form">
        <select data-in="kind" aria-label="${t('tools.x.type')}">${[['sell', 'trades.sold'], ['buy', 'trades.bought']].map(([v, l]) => `<option value="${v}" ${S.kind === v ? 'selected' : ''}>${t(l)}</option>`).join('')}</select>
        <input type="text" maxlength="60" placeholder="${t('trades.what')}" aria-label="${t('tools.x.what')}" data-in="what" value="${esc(S.what)}">
        <input type="number" min="0" step="any" aria-label="${t('tools.x.amount')}" data-in="qty" value="${S.qty}">
        <select data-in="currency" aria-label="${t('tools.x.currency')}">${T.CURRENCIES.map((c) => `<option value="${c}" ${S.currency === c ? 'selected' : ''}>${T.CURRENCY_NAME[c]}</option>`).join('')}</select>
        <button type="button" class="btn sm primary" data-act="trade-add">${gi('plus', 16)} ${t('trades.add')}</button>
      </div>
      ${bal.length ? `<div class="tl-balance"><span class="tl-muted">${t('trades.balance')}</span>${bal.map((b) => `<b class="${b.v >= 0 ? 'good' : 'bad'}">${b.v > 0 ? '+' : ''}${b.v} ${esc(b.c)}</b>`).join('')}</div>` : ''}
      ${trades.length ? trades.map((x) => `<div class="tl-trade ${x.kind}"><span class="tl-muted">${date(x.at)}</span><span class="tl-k">${x.kind === 'sell' ? t('trades.sold') : t('trades.bought')}</span>
          <span class="tl-w">${esc(x.what || '—')}</span><b>${x.qty} ${esc(x.currency)}</b>
          <button type="button" class="tl-ic" data-act="trade-del" data-id="${x.id}" title="${t('mp.remove')}" aria-label="${t('tools.x.removeTrade')}">${gi('trash', 16)}</button></div>`).join('')
        : `<p class="tl-muted">${t('trades.empty')}</p>`}
    </section></div>`;
}

// ---------------------------------------------------------------- Macros (GdE macros page)
function macrosView() {
  S.macros ??= MC.getMacros().map((m) => ({ ...m }));
  const list = S.macros;
  const ok = native.full();
  const row = (m, i) => `<div class="tl-macro">
      <span class="num">${i + 1}</span>
      <div class="tl-ipick"><button type="button" class="tl-ic" data-act="mac-icon-menu" data-id="${m.id}" aria-expanded="${S.macIcon === m.id}" title="${t('macros.iconLabel')}" aria-label="${t('macros.iconLabel')}">${gi(MC.macroIcon(m), 19, 1.7)}</button>
        ${S.macIcon === m.id ? `<div class="tl-imenu"><button type="button" class="tl-ic" data-act="mac-icon" data-id="${m.id}" data-v="" aria-pressed="${!m.icon}">${t('macros.iconAuto')}</button>${MC.MACRO_ICONS.map((ic) => `<button type="button" class="tl-ic" data-act="mac-icon" data-id="${m.id}" data-v="${ic}" aria-pressed="${m.icon === ic}" aria-label="${ic}">${gi(ic, 18)}</button>`).join('')}</div>` : ''}</div>
      <input type="text" maxlength="30" placeholder="${t('macros.label')}" aria-label="${t('macros.label')}" data-mac="label" data-id="${m.id}" value="${esc(m.label)}">
      <input type="text" maxlength="120" class="code" placeholder="/hideout" aria-label="${t('macros.command')}" data-mac="command" data-id="${m.id}" value="${esc(m.command)}">
      <input type="text" maxlength="60" placeholder="${esc(MC.macroDesc({ ...m, desc: '' }) || t('macros.descLabel'))}" aria-label="${t('macros.descLabel')}" data-mac="desc" data-id="${m.id}" value="${esc(m.desc ?? '')}">
      <button type="button" class="tl-ic" data-act="mac-up" data-id="${m.id}" title="${t('macros.up')}" aria-label="${t('macros.up')}" ${i ? '' : 'disabled'}>${gi('chevronLeft', 16)}</button>
      <button type="button" class="tl-ic" data-act="mac-down" data-id="${m.id}" title="${t('macros.down')}" aria-label="${t('macros.down')}" ${i < list.length - 1 ? '' : 'disabled'}>${gi('chevronRight', 16)}</button>
      <button type="button" class="tl-ic" data-act="mac-del" data-id="${m.id}" title="${t('macros.remove')}" aria-label="${t('macros.remove')}">${gi('trash', 16)}</button></div>`;
  return `<div class="tl-macros">
    <section class="tl-card"><header class="tl-head"><h3>${gi('chat', 20, 1.8)} ${t('macros.myCommands')}</h3>
      <button type="button" class="tl-link" data-act="mac-add" ${list.length >= MC.MAX_MACROS ? 'disabled' : ''}>+ ${t('macros.new')}</button></header>
      <p class="tl-muted">${t('macros.subtitle')}</p>
      ${list.length ? list.map(row).join('') : `<p class="tl-muted">${t('macros.empty')}</p>`}
      <p class="tl-muted">${t('macros.max')}</p></section>
    <section class="tl-card tl-macprev"><h3>${t('macros.preview')}</h3>
      <div class="tl-mmenu">${list.filter((m) => m.command.trim()).map((m, i) => `<div><span class="num">${i + 1}</span>${gi(MC.macroIcon(m), 18, 1.8)}<b>${esc(m.label || m.command)}</b><small>${esc(MC.macroDesc(m) || m.command)}</small></div>`).join('')}</div>
      <p class="tl-muted">${t('macros.menuHint')}</p>
      <p class="tl-note">${gi('shield', 15)} ${t('macros.safety')}</p>
      ${ok ? '' : `<p class="tl-muted">${t('nat.keys.appOnly')}</p>`}</section></div>`;
}
const saveMacros = () => MC.setMacros(S.macros.map((m) => ({ ...m, label: m.label.trim(), command: m.command.trim(), desc: (m.desc ?? '').trim() || undefined })).filter((m) => m.command));

// ---------------------------------------------------------------- Craft / Profit (coming soon in GdE too)
const soonView = (k) => `<div class="tl-soon"><span class="eyebrow">${t('soon.eyebrow')}</span><h3>${t(SOON[k][0])}</h3><p>${t(SOON[k][1])}</p>
  <div class="tl-soonbox">${gi(k === 'craft' ? 'sliders' : 'spark', 40, 1.3)}<b>${t('soon.badge')}</b><span>${t('soon.hint')}</span></div></div>`;

// ---------------------------------------------------------------- shell
function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const key = root.contains(a) ? (a.dataset.in ? `[data-in="${a.dataset.in}"]` : a.dataset.note ? `[data-note="${a.dataset.note}"]`
    : a.dataset.act ? `[data-act="${a.dataset.act}"]${a.dataset.id ? `[data-id="${a.dataset.id}"]` : ''}${a.dataset.v ? `[data-v="${a.dataset.v}"]` : ''}` : null) : null;
  let caret = null;
  try { caret = key && a.selectionStart !== null ? [a.selectionStart, a.selectionEnd] : null; } catch { /* number inputs have no caret */ }
  const top = root.scrollTop;
  const nAct = D.alarms.length;
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${t('tools.x.alarmsDiaryAndTrades')}</span><h2>${t('nav.tools')}</h2></div></div>
    <div class="tl">
      <nav class="tl-side" aria-label="${t('nav.tools')}">${TABS.map(([k, ic, label]) => `<button type="button" data-act="tab" data-v="${k}" aria-pressed="${S.tab === k}">${gi(ic, 18)}<span>${t(label)}</span>${k === 'alarm' && nAct ? `<small>${nAct}</small>` : SOON[k] ? `<small>${t('tools.x.soon')}</small>` : k === 'craft' ? '<small>BETA</small>' : ''}</button>`).join('')}</nav>
      <div class="tl-body">${S.tab === 'alarm' ? alarmView() : S.tab === 'notes' ? notesView() : S.tab === 'trades' ? tradesView() : S.tab === 'macros' ? macrosView() : S.tab === 'craft' ? '<div class="cr-host"></div>' : S.tab === 'compare' ? '<div class="cmp-host"></div>' : S.tab === 'upgrade' ? '<div class="cmp-host up-host"></div>' : S.tab === 'anoints' ? '<div class="cmp-host an-host"></div>' : S.tab === 'runes' ? '<div class="cmp-host rn-host"></div>' : S.tab === 'lootfilter' ? '<div class="cmp-host lf-host"></div>' : S.tab === 'live' ? '<div class="cmp-host lv-host"></div>' : soonView(S.tab)}</div>
    </div>`;
  const host = root.querySelector('.cr-host');
  if (host) mountCraft(host);
  const cmpHost = root.querySelector('.cmp-host');
  if (cmpHost?.classList.contains('an-host')) mountAnoints(cmpHost, { t, native, toast });
  else if (cmpHost?.classList.contains('rn-host')) mountRunes(cmpHost, { t, locale });
  else if (cmpHost?.classList.contains('lf-host')) mountLootfilter(cmpHost, { t, native, locale });
  else if (cmpHost?.classList.contains('lv-host')) mountLive(cmpHost);
  else if (cmpHost?.classList.contains('up-host')) mountUpgrade(cmpHost, { t, locale, native, onTest: (raw) => { queueComparePanel(raw); S.tab = 'compare'; paint(); } });
  else if (cmpHost) mountComparePanel(cmpHost, { t, locale, native });
  root.scrollTop = top;
  const f = key && root.querySelector(key);
  if (f) {
    f.focus({ preventScroll: true });
    if (caret) try { f.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ }
  }
}

function addTask() {
  const n = note();
  if (!n || !S.newTask.trim()) return;
  D.notes = T.addTask(D.notes, n.id, S.newTask, Date.now());
  S.newTask = '';
  persist();
  paint();
}

function addTrade() {
  if (!(S.qty > 0)) return;
  trades = T.addTrade(trades, S, Date.now());
  S.what = '';
  persistTrades();
  paint();
}

function onClick(e) {
  if (e.target.closest?.('.cr-host, .cmp-host')) return; // the Craft workbench handles its own events (craft.js)
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || !root.contains(b)) return;
  const { act, id, v } = b.dataset;
  const now = Date.now();
  const n = note();
  let dirty = true; // tools.v1 changed
  switch (act) {
    case 'tab': S.tab = v; S.noteMenu = S.iconMenu = false; dirty = false; break;
    case 'quick': S.min = Number(v); S.sec = 0; dirty = false; break;
    case 'min': S.min = T.clampMin(S.min + Number(v)); dirty = false; break;
    case 'sec': ({ min: S.min, sec: S.sec } = T.stepSec(S.min, S.sec, Number(v))); dirty = false; break;
    case 'start': D.alarms = T.addAlarm(D.alarms, total() * 1000, S.label, now); S.label = ''; break;
    case 'save-cur': D.presets = T.savePreset(D.presets, { label: S.label, secs: total(), icon: 'timer' }); break;
    case 'pause': D.alarms = T.pauseAlarm(D.alarms, id, now); break;
    case 'resume': D.alarms = T.resumeAlarm(D.alarms, id, now); break;
    case 'restart': D.alarms = T.restartAlarm(D.alarms, id, now); stopRingingIfNone(); break;
    case 'remove': D.alarms = T.removeAlarm(D.alarms, id); stopRingingIfNone(); break;
    case 'silence': D.alarms = T.dismissRinging(D.alarms); stopRingingIfNone(); break;
    case 'sw': D.sw = T.swToggle(D.sw, now); break;
    case 'sw-reset': D.sw = { acc: 0, since: null }; break;
    case 'preset-new': S.draft = { label: '', min: 5, icon: 'timer' }; S.editing = 'new'; dirty = false; break;
    case 'preset-edit': { const p = D.presets.find((x) => x.id === id); if (p) { S.draft = { label: p.label, min: Math.max(1, Math.round(p.secs / 60)), icon: p.icon }; S.editing = id; } dirty = false; break; }
    case 'preset-cancel': S.editing = null; dirty = false; break;
    case 'preset-save': D.presets = T.savePreset(D.presets, { id: S.editing !== 'new' ? S.editing : undefined, label: S.draft.label, secs: Math.max(1, S.draft.min) * 60, icon: S.draft.icon }); S.editing = null; break;
    case 'preset-del': D.presets = D.presets.filter((p) => p.id !== id); break;
    case 'preset-start': { const p = D.presets.find((x) => x.id === id); if (p) D.alarms = T.addAlarm(D.alarms, p.secs * 1000, p.label, now); break; }
    case 'd-icon': S.draft = { ...S.draft, icon: v }; dirty = false; break;
    case 'test': beep(); return;
    case 'note-menu': S.noteMenu = !S.noteMenu; dirty = false; break;
    case 'note-new': { const x = T.newNote(T.NOTE_TEMPLATES.find((t) => t.id === v), now); D.notes = [x, ...D.notes]; S.noteSel = x.id; S.noteMenu = false; S.search = ''; break; }
    case 'note-sel': S.noteSel = id; S.iconMenu = false; dirty = false; break;
    case 'icon-menu': S.iconMenu = !S.iconMenu; dirty = false; break;
    case 'note-icon': if (n) D.notes = T.updateNote(D.notes, n.id, { icon: v }, now); S.iconMenu = false; break;
    case 'note-del': if (n) { D.notes = D.notes.filter((x) => x.id !== n.id); if (S.noteSel === n.id) S.noteSel = null; } break;
    case 'task-toggle': if (n) D.notes = T.toggleTask(D.notes, n.id, id, now); break;
    case 'task-del': if (n) D.notes = T.removeTask(D.notes, n.id, id, now); break;
    case 'task-add': return addTask();
    case 'trade-add': return addTrade();
    case 'trade-del': trades = trades.filter((t) => t.id !== id); persistTrades(); dirty = false; break;
    case 'note-pin': if (n) D.notes = T.updateNote(D.notes, n.id, { pinned: !n.pinned }, now); break;
    case 'mac-add': { const m = { id: 'm-' + T.uid(), label: '', command: '/' }; S.macros = [...S.macros, m].slice(0, MC.MAX_MACROS); dirty = false; paint(); root.querySelector(`[data-mac="label"][data-id="${m.id}"]`)?.focus(); return; }
    case 'mac-del': S.macros = S.macros.filter((m) => m.id !== id); saveMacros(); dirty = false; break;
    case 'mac-up': case 'mac-down': {
      const i = S.macros.findIndex((m) => m.id === id), j = i + (act === 'mac-up' ? -1 : 1);
      if (i < 0 || j < 0 || j >= S.macros.length) return;
      const l = [...S.macros]; [l[i], l[j]] = [l[j], l[i]]; S.macros = l; saveMacros(); dirty = false; break;
    }
    case 'mac-icon-menu': S.macIcon = S.macIcon === id ? null : id; dirty = false; break;
    case 'mac-icon': S.macros = S.macros.map((m) => (m.id === id ? { ...m, icon: v || undefined } : m)); S.macIcon = null; saveMacros(); dirty = false; break;
    case 'trades-clear': if (!confirm(t('tools.x.clearTheWholeTrade'))) return; trades = []; persistTrades(); dirty = false; break;
    default: return;
  }
  if (dirty) persist();
  paint();
  if (act === 'note-new') root.querySelector('.tl-title')?.focus();
}

function onInput(e) {
  if (e.target.closest?.('.cr-host, .cmp-host')) return; // Craft and the PoB2 comparison handle their own events
  const el = e.target;
  const k = el.dataset?.in;
  const nk = el.dataset?.note;
  const mk = el.dataset?.mac;
  if (mk) { // macro fields: saved as typed, the preview follows on blur/next paint
    S.macros = S.macros.map((m) => (m.id === el.dataset.id ? { ...m, [mk]: el.value } : m));
    saveMacros();
    return;
  }
  if (nk) { // note title/text: saved as typed, only the list label follows (no repaint while writing)
    const n = note();
    if (!n) return;
    D.notes = T.updateNote(D.notes, n.id, { [nk]: el.value }, Date.now());
    persist();
    const row = root.querySelector(`[data-ntitle="${n.id}"]`);
    if (row) row.textContent = T.noteTitle(D.notes.find((x) => x.id === n.id)) || t('tools.untitled');
    return;
  }
  if (!k) return;
  const val = el.value;
  switch (k) {
    case 'min': S.min = T.clampMin(val); return dialLive();
    case 'sec': S.sec = T.clampSec(val); return dialLive();
    case 'd.label': S.draft = { ...S.draft, label: val }; return;
    case 'd.min': S.draft = { ...S.draft, min: Math.max(1, Math.floor(Number(val)) || 1) }; return;
    case 'sound': D.sound = el.checked; persist(); return paint();
    case 'overlay': D.overlay = el.checked; ovClosed = null; persist(); return;
    case 'volume': D.volume = Number(val); persist(); root.querySelector('[data-vol]').textContent = `${(D.volume * 100).toFixed(0)}%`; return;
    case 'search': S.search = val; return paint();
    case 'give': case 'get': case 'mGive': case 'mGet':
      S[k] = Number(val) || 0;
      root.querySelector('[data-calc]').innerHTML = calcOut();
      return;
    case 'qty': S.qty = Number(val) || 0; return;
    default: S[k] = val; // label, newTask, what, kind, currency
  }
}

function onKey(e) {
  if (e.target.closest?.('.cr-host, .cmp-host')) return; // Craft and the PoB2 comparison handle their own events
  if (e.key !== 'Enter') return;
  const k = e.target.dataset?.in;
  if (k === 'label' && total() >= 1) onClick({ target: root.querySelector('[data-act="start"]') });
  else if (k === 'newTask') addTask();
  else if (k === 'what' || k === 'qty') addTrade();
}

function onWheel(e) {
  if (e.target.closest?.('.cr-host, .cmp-host')) return; // Craft and the PoB2 comparison handle their own events
  if (!e.target.closest?.('[data-wheel]')) return;
  e.preventDefault();
  S.min = T.clampMin(S.min + (e.deltaY < 0 ? 1 : -1));
  root.querySelector('[data-in="min"]').value = S.min;
  dialLive();
}

export function renderTools(el, c) {
  root = el;
  startAlarms(c.toast);
  el.onclick = onClick;
  el.oninput = onInput;
  el.onkeydown = onKey;
  el.onwheel = onWheel;
  paint();
}
