// Campanha tab, ported from Guia do Exilado (MIT): pages/campaign (Progressão, Recompensas, Desempenho, Ajustes),
// LogWatcherService, GuideEngine, TimerService, LevelService, HudSyncService. Logic in campaign-core.js.
// The runtime starts with the app (startCampaign, from main.js) and follows Client.txt (native.js) whichever tab is
// open: the guide advances by the area id, the timer counts with GdE's pauses, the HUD overlay gets a snapshot.
// Holding ESC in the game opens the app over it (app/src-tauri native/app.rs); ESC in the app goes back to the game.
// Guide text is GdE's pt-BR in every mode (GdE has no English guide); game names follow the language mode.
import * as C from './campaign-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { gameIcon, guideText, rewardLine } from './game-icons.js';
import { copyText } from './clip.js';
import { native } from '../native.js';
import { t, getLang, uiLang, locale, gameName, localize, onLangChange } from '../i18n.js';
import { layoutIndex, layoutsHTML, layoutsClick } from '../overlay/layouts.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CSV_FILE = 'campanhas-poe2.csv';
const DEFAULT_CFG = {
  guide: { leagueStart: true, showOptionals: true, autoAdvance: true },
  timer: { enabled: true, autoStart: true, pauseOnFocusLoss: true, pauseAfk: true, afkSeconds: 10, pauseInHideout: true },
  hud: { enabled: true, onlyWithGame: true, opacity: 0.94, showTimers: true, hideOutsideCampaign: true, layout: 'panel' },
};

// ---------------------------------------------------------------- state
const savedCfg = load('campaign.cfg', {});
const cfg = Object.fromEntries(Object.entries(DEFAULT_CFG).map(([k, v]) => [k, { ...v, ...(savedCfg[k] ?? {}) }]));
const st = load('campaign.v1', { stepId: null, timer: { run: null, currentAct: 1, manualPause: false }, history: [] });
// runs saved with the interludes (7 slots) become acts 1–4 (GdE 0.7.0)
if (C.migrateTimer(st)) save('campaign.v1', st);
const log = { areaId: null, seed: null, areaLevel: null, character: '', className: '', level: null, atLogin: false, status: null };
let env = { available: false, poeFocused: true, idleSec: 0 };
let data = null; // { all, areas, bonuses }
let engine = null;
let ctx = null; // { toast, goto }
let root = null;
let escMenu = true;
let characterSet = false; // a character name is set in the integration settings (the log filters it already)
let seeded = false; // character and level come from the remembered value (gde.lastLevel), not from the log yet
let overGame = false;
const V = { view: 'progress', viewAct: null, legend: false };
// Rewards view filters (GdE RewardsService.list): kept while moving between tabs, not saved
const R = { query: '', act: 0, status: 'all', open: new Set(), closed: new Set() };
const KIND_ICON = { passive: 'branch', spirit: 'spark', resist: 'shield', life: 'heart', mana: 'drop', choice: 'target', other: 'gift' };
const plainArea = (name) => name.replace(/^The /i, '').toLowerCase();
/** Where a bonus is, only when it is not the place already on screen (optional areas, side rooms). */
const bonusPlace = (b, shownArea) => { const where = localize(b.where); return plainArea(where) === plainArea(shownArea) ? '' : where; };
let bonusCache = null; // { all, list } of C.bonusSteps
const bonusStepList = () => (bonusCache?.all === data.all ? bonusCache.list : (bonusCache = { all: data.all, list: C.bonusSteps(data.all, data.bonuses) }).list);

const persist = () => save('campaign.v1', st);
const saveCfg = () => save('campaign.cfg', cfg);
const names = () => ({ gameName, pt: getLang() === 'pt', localize, en: uiLang() === 'en' });
const areaName = (id) => (id ? gameName(data?.areas.get(id)?.name ?? id, 'areas') : '');
// league mechanic reward lines (GdE 0.8.3): the step's area and side areas of its optionals
const leagueNames = () => ({ ...names(), label: t('camp.league') });
const leagueLines = (step) => (step ? C.leagueLinesOf(data?.league, step, leagueNames(), areaName) : []);
export const actLabel = (act) => t('act.short', { n: act });
const shortAct = (act) => ['I', 'II', 'III', 'IV', 'V', 'VI'][act - 1] ?? String(act);
/** Last act with guide steps (4 until acts 5 and 6 get theirs). */
const lastAct = () => C.lastActOf(data?.all);
const favCount = () => load('regex.saved', []).filter((x) => x?.fav && x.variants?.length).length;

// ---------------------------------------------------------------- timer
const reason = () => C.pauseReason(cfg.timer, { manual: st.timer.manualPause, atLogin: log.atLogin, areaId: log.areaId, env });
const status = () => C.timerStatus(st.timer.run, reason());
function startTimer() {
  if (st.timer.run && !st.timer.run.finished) { st.timer.manualPause = false; persist(); return changed(); }
  st.timer = { run: C.newRun(), currentAct: Math.min(lastAct(), Math.max(1, C.actOf(data.areas, log.areaId) ?? 1)), manualPause: false };
  persist(); changed();
}
function togglePause() { if (!st.timer.run) return startTimer(); st.timer.manualPause = !st.timer.manualPause; persist(); changed(); }
function resetTimer() { st.timer = { run: null, currentAct: 1, manualPause: false }; persist(); changed(); }
let lastTick = Date.now();
let lastSave = 0;
function tick() {
  const now = Date.now();
  const delta = Math.min(2, (now - lastTick) / 1000); // the PC slept: do not add that time
  lastTick = now;
  const run = st.timer.run;
  if (!run || run.finished || reason()) return;
  run.acts[st.timer.currentAct - 1] += delta;
  if (now - lastSave > 5000) { lastSave = now; persist(); }
  liveTimer();
}
async function exportCsv(quiet) {
  const csv = C.timerCsv(st.history, st.timer.run, (i) => actLabel(i), locale(), t('cmp.x.yes'), t('cmp.x.no'));
  if (native.full()) {
    const file = await native.call('csv_save', { name: CSV_FILE, content: csv }).catch(() => null);
    if (file && !quiet) ctx?.toast(t('timer.saved', { file }));
    return;
  }
  if (quiet) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = CSV_FILE;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- log events (GdE LogWatcherService)
let firstAreaAt = 0; // when a character last entered the first area (Riverbank) from outside Act 1
let lastArea = '';
// character switch after the selection screen (GdE 0.8.4): level-ups in a row of one name since the last login
const pick = { afterLogin: false, name: '', times: 0 };
// Minha build (gde/follow.js) follows the same character: level and area after each log line that changes them
const progressFns = new Set();
/** The followed character now: { level, areaId, character }. */
export const characterProgress = () => ({ level: log.level, areaId: log.areaId, character: log.character });
/** fn(progress, initial) after a level-up or area change of the followed character. Returns the unsubscribe. */
export function onCharacterProgress(fn) { progressFns.add(fn); return () => progressFns.delete(fn); }
function progressed(initial) { const p = characterProgress(); for (const fn of progressFns) { try { fn(p, !!initial); } catch (e) { console.warn('progress', e); } } }
function onLog(ev) {
  switch (ev.type) {
    case 'status': log.status = ev; break;
    case 'area':
      log.areaId = ev.areaId; log.areaLevel = ev.areaLevel; log.seed = ev.seed ?? null; log.atLogin = false;
      if (layoutsOpen) syncLayouts();
      // a new character's first minutes count; coming back from Act 1 (town, death) or a hideout is the same one (GdE 0.8.4)
      if (!ev.initial && ev.areaId === 'g1_1' && (!data || C.actOf(data.areas, lastArea) !== 1) && !/hideout/i.test(lastArea)) firstAreaAt = Date.now();
      lastArea = ev.areaId;
      progressed(ev.initial);
      engine?.onArea(ev.areaId, !!ev.initial);
      if (!ev.initial && data) {
        const next = C.timerOnArea({ run: st.timer.run, currentAct: st.timer.currentAct, history: st.history }, cfg.timer, ev.areaId, data.areas, lastAct());
        if (next.start) startTimer();
        else {
          st.timer.run = next.run; st.timer.currentAct = next.currentAct; st.history = next.history;
          persist();
          if (next.split) exportCsv(true); // new act or campaign done: the CSV is kept up to date (GdE)
        }
      }
      break;
    case 'level': {
      // no character set: follow the first one seen and ignore party members; a new character (level ≤ 2) takes over
      // a remembered level never blocks a real one, even from another character (GdE 0.8.0)
      // after the character screen, two level-ups in a row of another name are a real switch (GdE 0.8.4)
      if (pick.afterLogin && !ev.initial) { pick.times = pick.name === ev.character ? pick.times + 1 : 1; pick.name = ev.character; }
      if (!C.acceptLevel({ current: log.character, seeded, configured: characterSet, afterLogin: pick.afterLogin, timesSinceLogin: pick.times }, ev)) break;
      if (!ev.initial) pick.afterLogin = false;
      seeded = false;
      log.character = ev.character; log.className = ev.className; log.level = ev.level;
      save('lastLevel', { character: ev.character, className: ev.className, level: ev.level }); // a failed write only forgets it
      progressed(ev.initial);
      if (!ev.initial && data) {
        const r = C.timerOnLevel({ run: st.timer.run, currentAct: st.timer.currentAct, manualPause: st.timer.manualPause, history: st.history },
          ev.character, ev.level, C.actOf(data.areas, log.areaId), Date.now(), firstAreaAt, lastAct());
        if (r) {
          st.timer = { run: r.tm.run, currentAct: r.tm.currentAct, manualPause: r.tm.manualPause };
          st.history = r.tm.history;
          persist();
          if (r.archived || r.split) exportCsv(true);
        }
      }
      break;
    }
    case 'death':
      if (!ev.initial && (seeded || !log.character || ev.character === log.character)) {
        engine?.onDeath();
        const run = C.timerOnDeath(st.timer.run);
        if (run !== st.timer.run) { st.timer.run = run; persist(); }
      }
      break;
    case 'login': log.atLogin = true; pick.afterLogin = true; pick.name = ''; pick.times = 0; engine?.onLogin(); break;
  }
  changed();
}

/** Shows the last known level until the log has one (GdE LogWatcherService.seedLevel). */
function seedLevel(wanted) {
  if (log.level != null) return;
  const s = C.seedLevel(load('lastLevel', null), wanted);
  if (!s) return;
  seeded = true;
  log.character = s.character; log.className = s.className; log.level = s.level;
}

// ---------------------------------------------------------------- HUD (GdE HudSyncService)
function inGame() {
  const camp = !!log.areaId && (C.actOf(data.areas, log.areaId) ?? 99) <= C.TIMER_ACTS && !C.isHideout(log.areaId);
  return !!log.areaId && !log.atLogin && (!cfg.hud.hideOutsideCampaign || camp);
}
function snapshot() {
  const step = engine.current();
  const here = log.areaId;
  const nm = names();
  const focus = cfg.guide.showOptionals && here ? (step?.optionals ?? []).find((o) => typeof o !== 'string' && o.area === here) : undefined;
  const focusInfo = focus ? C.optionalOf(focus, nm) : null;
  const town = !!step && C.stepIsTown(step) && !focus;
  const favs = favCount();
  const lvl = C.levelInfo(log.level, log.areaLevel, log.areaId, data.areas);
  const r = reason();
  // permanent bonuses of the step (GdE 0.6.6 HUD); on an optional area, only the ones of that area
  const bonuses = step ? C.bonusesOfStep(bonusStepList(), step.id).filter((b) => !focus || b.area === here) : [];
  // extra line on top of the usual optionals: the step's area, or the optional side area being played (GdE 0.8.3)
  const leagueInfo = cfg.guide.showOptionals ? C.leagueOf(data.league, focus ? here : step?.area, leagueNames()) : undefined;
  return {
    bonuses: bonuses.map((b) => ({ title: b.title, where: bonusPlace(b, focus && here ? areaName(here) : areaName(step?.area)) })),
    actLabel: step ? actLabel(step.act) : '',
    areaName: focus && here ? areaName(here) : step ? areaName(step.area) : t('cmp.x.hudWaiting'),
    stepTitle: focusInfo ? focusInfo.text : step ? localize(step.title) : '',
    stepKind: focus ? 'optional' : step?.kind ?? 'quest',
    optionals: [...(leagueInfo ? [{ ...leagueInfo, league: true }] : []), ...(focus || !cfg.guide.showOptionals ? [] : (step?.optionals ?? []).map((o) => C.optionalOf(o, nm)))],
    rewards: focusInfo ? (focusInfo.reward.length ? [{ items: focusInfo.reward }] : []) : (step?.rewards ?? []).map((x) => C.questReward(x, nm)).filter((x) => x.items.length),
    destination: !focus && step?.target ? areaName(step.target) : '',
    optionalFocus: !!focus,
    vendorTip: town && favs ? { count: favs, key: '' } : null,
    hasPrev: engine.hasPrev(), hasNext: engine.hasNext(),
    timer: { enabled: cfg.timer.enabled && cfg.hud.showTimers, total: C.formatSeconds(C.totalSeconds(st.timer.run)), act: C.formatSeconds(C.actSeconds(st.timer.run, st.timer.currentAct, lastAct())), state: status(), reason: r ? t('timer.reason.' + r) : '' },
    level: { char: lvl.char, area: lvl.area, diff: lvl.diffLabel, state: lvl.state, recommended: lvl.recommended },
    opacity: cfg.hud.opacity,
    layout: cfg.hud.layout === 'bar' ? 'bar' : 'panel',
  };
}
let hudSent = '';
let hudShown = null;
function syncHud() {
  if (!native.full() || !data) return;
  const want = cfg.hud.enabled && inGame();
  const key = `${want}|${!cfg.hud.onlyWithGame}`;
  if (key !== hudShown) { hudShown = key; native.call('overlay_show', { kind: 'hud', show: want, force: !cfg.hud.onlyWithGame }).catch(() => {}); hudSent = ''; }
  if (!want) return;
  const snap = JSON.stringify(snapshot());
  if (snap === hudSent) return;
  hudSent = snap;
  native.call('overlay_send', { kind: 'hud', payload: JSON.parse(snap) }).catch(() => { hudSent = ''; });
}
// ---------------------------------------------------------------- area layouts over the game (Alt+L, GdE 0.8.0)
let layoutsOpen = false;
function syncLayouts() {
  native.call('overlay_show', { kind: 'layouts', show: layoutsOpen }).catch(() => {});
  if (layoutsOpen) native.call('overlay_send', { kind: 'layouts', payload: { areaId: log.areaId || '', seed: log.seed || '', name: areaName(log.areaId) } }).catch(() => {});
}

function onOverlayMsg(m) {
  if (m.kind === 'layouts') { if (m.payload?.type === 'close') { layoutsOpen = false; syncLayouts(); } return; }
  if (m.kind !== 'hud') return;
  const c = m.payload?.type;
  if (c === 'next') engine.next();
  else if (c === 'prev') engine.prev();
  else if (c === 'pause') togglePause();
  else if (c === 'ready') hudSent = '';
  else if (c === 'close') { cfg.hud.enabled = false; saveCfg(); }
  else if (c === 'openRoute') { native.call('show_over_game').catch(() => {}); overGame = true; V.view = 'progress'; ctx?.goto('campaign'); }
  changed();
}

// ---------------------------------------------------------------- startup
let changeQueued = false;
/** Something changed: repaint the tab when it is open, refresh the HUD. */
function changed() {
  if (changeQueued) return;
  changeQueued = true;
  queueMicrotask(() => { changeQueued = false; syncHud(); if (root && !root.hidden && root.isConnected) paint(); });
}

function useEsc() {
  native.useHotkeys('campaign', [...(escMenu ? ['esc', 'overGame'] : []), 'zoneLayouts']);
}

// GdE 0.6: the guide is written in Portuguese; data/en/guide.json (by step id) and en/campaign-bonuses.json (same
// order) carry the English the English interface shows. Texts are swapped in place so the engine keeps its steps.
let english = null;
function applyGuideLang() {
  if (!english) return;
  const en = uiLang() === 'en';
  data.all.forEach((step, i) => {
    const tr = en ? english.guide[step.id] : null;
    step.title = tr?.title ?? english.pt.steps[i].title;
    step.notes = tr?.notes ?? english.pt.steps[i].notes;
  });
  data.bonuses.forEach((b, i) => Object.assign(b, english.pt.bonuses[i], en && english.bonuses ? english.bonuses[i] : {}));
}

export async function startCampaign(c) {
  ctx = c;
  try {
    const get = (p) => fetch('../assets/gde/' + p).then((r) => r.json());
    const [guide, areas, bonuses, guideEn, bonusesEn, league] = await Promise.all([get('guide.json'), get('areas.json'), get('campaign-bonuses.json').catch(() => ({ bonuses: [] })),
      get('en/guide.json').catch(() => ({})), get('en/campaign-bonuses.json').catch(() => []), get('league-rewards.json').catch(() => ({ rewards: [] }))]);
    data = { all: C.flatten(guide), areas: C.areaMap(areas.areas), bonuses: bonuses.bonuses ?? [], league: league.rewards ?? [] };
    english = { guide: guideEn, bonuses: Array.isArray(bonusesEn) && bonusesEn.length === data.bonuses.length ? bonusesEn : null,
      pt: { steps: data.all.map((x) => ({ title: x.title, notes: x.notes })), bonuses: data.bonuses.map((b) => ({ ...b })) } };
    applyGuideLang();
  } catch (e) { console.error('campaign data', e); return; }
  engine = C.createEngine({ all: data.all, areas: data.areas, cfg: () => cfg.guide, stepId: st.stepId, onStep: (id) => { st.stepId = id; persist(); },
    ended: st.ended, onEnded: (v) => { st.ended = v; persist(); changed(); } });
  onLangChange(() => { hudSent = ''; applyGuideLang(); changed(); });
  setInterval(tick, 1000);
  if (!native.available()) return;
  native.on('native:log', onLog);
  native.on('native:env', (e) => { env = e; changed(); });
  native.on('native:overlay-msg', onOverlayMsg);
  native.on('native:hotkey', (h) => {
    if (h.action === 'escHold') overGame = true;
    else if (h.action === 'zoneLayouts') { layoutsOpen = !layoutsOpen; syncLayouts(); }
  });
  try {
    const n = await native.call('config_get');
    escMenu = n.hotkeys?.escMenu !== false;
    characterSet = !!n.log?.character;
    seedLevel(n.log?.character);
    progressed(true);
    const e = await native.call('env').catch(() => null);
    if (e) env = { available: e.available, poeFocused: e.poeFocused, idleSec: 0 };
    const s = await native.call('log_state');
    if (s.status) onLog(s.status);
    for (const ev of s.state) onLog({ ...ev, initial: true });
  } catch (e) { console.error('campaign native', e); }
  useEsc();
  // ESC in the app opened over the game: back to the game (GdE hideMain + giveBackToGame)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !overGame || e.defaultPrevented || document.querySelector('dialog[open], .ed-modal, #ed-menu, .lang-menu:not([hidden])')) return;
    overGame = false;
    native.call('return_to_game').catch(() => {});
  });
  changed();
}

// ---------------------------------------------------------------- view
function routeIcon(s) {
  return s.kind === 'boss' ? 'sword' : s.kind === 'optional' ? 'skull' : s.kind === 'town' ? 'bag' : s.kind === 'travel' ? 'compass' : C.stepIsTown(s) ? 'bag' : 'chat';
}
const rewardList = (s) => (s.rewards ?? []).map((r) => C.questReward(r, names())).filter((r) => r.items.length);
const G = (text, size) => guideText(localize(text), size);

function header() {
  const lvl = C.levelInfo(log.level, log.areaLevel, log.areaId, data.areas);
  const tab = (v, ic) => `<button type="button" role="tab" aria-selected="${V.view === v}" data-act="view" data-v="${v}">${gi(ic, 17)} ${t('camp.view.' + v)}</button>`;
  const who = lvl.char ? `${log.className ? esc(gameName(log.className, 'classes')) + ' · ' : ''}${t('level.char')} ${lvl.char}${lvl.area != null ? ` <strong>(${lvl.diffLabel})</strong>` : ''}` : t('level.none');
  return `<div class="ev-head"><div><span class="eyebrow">${t('cmp.x.eyebrow')}</span><h2>${t('cmp.x.title')}</h2></div>
    <span class="cp-who lvl-${lvl.state}" title="${esc(t(lvl.key))}">${who}</span>
    <nav class="rx-tabs" role="tablist" aria-label="${esc(t('cmp.x.title'))}">${tab('progress', 'route')}${tab('rewards', 'gift')}${tab('perf', 'timer')}${tab('settings', 'gear')}</nav></div>
    ${uiLang() === 'en' && !english?.bonuses ? `<p class="cp-note">${t('cmp.x.ptOnly')}</p>` : ''}
    ${logBanner()}`;
}

function logBanner() {
  if (!native.available()) return `<p class="cp-note">${t('cmp.x.noNative')}</p>`;
  const s = log.status;
  if (!s) return '';
  if (!s.ok) return `<p class="cp-note warn">${s.error === 'not-found' ? t('cmp.x.logMissing') : esc(s.error)} <button type="button" class="linkish" data-act="settings">${t('nat.title')} →</button></p>`;
  return '';
}

function progressView() {
  const step = engine.current();
  const viewAct = V.viewAct ?? engine.currentAct();
  const acts = engine.acts();
  const steps = engine.steps();
  const cur = engine.index();
  const list = engine.stepsOfAct(viewAct).map((s) => {
    const idx = steps.indexOf(s);
    const state = idx < cur || (idx === cur && engine.finished()) ? 'done' : idx === cur ? 'current' : 'todo';
    return `<li class="${state}${log.areaId === s.area ? ' in-area' : ''}"><button type="button" data-act="goto" data-id="${s.id}" title="${esc(localize(s.title))}">
      ${state === 'done' ? `<span class="q-ic ok">${gi('check', 16, 2.4)}</span>` : `<span class="q-ic">${gi(routeIcon(s), 16, 1.8)}</span>`}
      <span class="q-name">${esc(areaName(s.area))}</span>${rewardList(s).length ? `<span class="q-gift">${gi('gift', 14)}</span>` : ''}</button></li>`;
  }).join('');
  const legend = V.legend ? `<ul class="cp-legend">
      <li>${gi('sword', 16)} ${t('camp.leg.boss')}</li><li>${gi('skull', 16)} ${t('camp.leg.optional')}</li><li>${gi('gift', 16)} ${t('camp.leg.reward')}</li>
      <li>${gi('bag', 16)} ${t('camp.leg.town')}</li><li>${gi('compass', 16)} ${t('camp.leg.waypoint')}</li><li>${gi('chat', 16)} ${t('camp.leg.npc')}</li>
      <li>${gi('check', 16)} ${t('camp.leg.done')}</li></ul>` : '';
  let detail = '';
  if (step) {
    const rws = rewardList(step);
    detail = `<span class="eyebrow">${t('camp.currentGoal')}</span>
      <h1 class="cp-area">${esc(areaName(step.area))}</h1>
      ${log.areaId === step.area ? `<span class="cp-here">${gi('compass', 14)} ${t('campaign.youAreHere')}</span>` : ''}
      <h3 class="cp-goal">${G(step.title, 24)}</h3>
      ${step.notes?.length ? `<p class="cp-desc">${G(step.notes[0])}</p>` : ''}
      <div class="cp-rule"></div>
      ${stepBonuses(step)}
      ${rws.length ? `<div class="cp-blk"><span class="k">${gi('gift', 15)} ${t('camp.rewardHere')}</span>${rws.map((r) => `<div>${rewardLine(r.from, r.items, 22)}</div>`).join('')}</div>` : ''}
      ${C.stepIsTown(step) ? `<div class="cp-blk"><span class="k">${gi('bag', 15)} ${t('camp.vendor')}</span><span class="v">${t('camp.vendorFavs', { n: favCount() })} · <button type="button" class="linkish" data-act="regex">${t('cmp.x.openRegex')} →</button></span></div>` : ''}
      ${cfg.guide.showOptionals && (step.optionals?.length || leagueLines(step).length) ? `<div class="cp-blk"><span class="k">${gi('plus', 15)} ${t('camp.optionals')}</span><ul class="cp-opts">${[...leagueLines(step), ...(step.optionals ?? []).map((o) => C.optionalOf(o, names()))].map((op) =>
        `<li>${guideText(op.text)}${op.reward.length ? ` <span class="opt-rw">${rewardLine('', op.reward, 20)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
      ${(step.notes?.length ?? 0) > 1 ? `<ul class="cp-notes">${step.notes.slice(1).map((n) => `<li>${G(n)}</li>`).join('')}</ul>` : ''}
      ${layoutsBlock(step)}
      ${step.target ? `<div class="cp-blk next"><span class="k">${t('campaign.nextDestination')}</span><span class="cp-dest">${esc(areaName(step.target))} →</span></div>` : ''}
      <div class="cp-actions">
        <button type="button" class="btn sm" data-act="prev" ${engine.hasPrev() ? '' : 'disabled'}>${gi('arrowLeft', 16)} ${t('campaign.back')}</button>
        <button type="button" class="btn sm ghost" data-act="reset-guide" title="${esc(t('campaign.reset'))}" aria-label="${esc(t('campaign.reset'))}">${gi('reset', 15)}</button>
        <button type="button" class="btn sm primary" data-act="next" ${engine.finished() ? 'disabled' : ''}>${t(engine.hasNext() ? 'campaign.next' : engine.finished() ? 'campaign.end' : 'camp.x.finish')} ${gi(engine.hasNext() ? 'arrowRight' : 'check', 16)}</button>
      </div>`;
  }
  const strip = acts.map((act) => {
    const ls = steps.filter((s) => s.act === act);
    const done = ls.filter((s) => steps.indexOf(s) < cur || (steps.indexOf(s) === cur && engine.finished())).length;
    return `<button type="button" class="cp-seg${engine.currentAct() === act ? ' current' : ''}${act === viewAct ? ' viewing' : ''}" data-act="act" data-v="${act}" title="${esc(actLabel(act))}">
      <span class="n">${shortAct(act)}</span><span class="bar"><span style="width:${ls.length ? (done / ls.length) * 100 : 0}%"></span></span></button>`;
  }).join('');
  const s = status();
  return `<div class="cp-main">
      <aside class="panel cp-route">
        <div class="cp-acth">
          <button type="button" class="icon-btn sm" data-act="act-step" data-v="-1" ${viewAct === acts[0] ? 'disabled' : ''} aria-label="${esc(t('cmp.x.prevAct'))}">${gi('chevronLeft', 18, 2)}</button>
          <h3>${esc(actLabel(viewAct))}</h3>
          <button type="button" class="icon-btn sm" data-act="act-step" data-v="1" ${viewAct === acts[acts.length - 1] ? 'disabled' : ''} aria-label="${esc(t('cmp.x.nextAct'))}">${gi('chevronRight', 18, 2)}</button>
          <button type="button" class="icon-btn sm" data-act="legend" aria-expanded="${V.legend}" title="${esc(t('camp.legend'))}" aria-label="${esc(t('camp.legend'))}">${gi('info', 17)}</button>
        </div>
        ${legend}
        <ol class="cp-qlist">${list}</ol>
      </aside>
      <section class="panel cp-detail">
        <div class="cp-art"><img src="../assets/gde/art/${(step?.act ?? 1) >= 8 ? "endgame" : "ato-" + Math.min(step?.act ?? 1, 4)}.webp" alt="" draggable="false"></div>
        <div class="cp-in">${detail}</div>
      </section>
    </div>
    <footer class="cp-strip">
      <div class="cp-acts">${strip}</div>
      <div class="cp-clock">
        <button type="button" class="icon-btn" data-act="${s === 'idle' || s === 'finished' ? 'timer-start' : 'timer-pause'}" title="${esc(t(s === 'running' ? 'timer.pause' : 'timer.resume'))}" aria-label="${esc(t(s === 'running' ? 'timer.pause' : 'timer.resume'))}">${gi(s === 'running' ? 'pause' : 'play', 15)}</button>
        <div><span class="cp-total${s === 'paused' ? ' paused' : ''}" data-live="total">${C.formatSeconds(C.totalSeconds(st.timer.run))}</span>
          <span class="cp-sub">${t('camp.actShort')} <span data-live="act">${C.formatSeconds(C.actSeconds(st.timer.run, st.timer.currentAct, lastAct()))}</span> · ${cur + 1} / ${steps.length} ${t('camp.stepsWord')}</span></div>
      </div>
    </footer>`;
}

function stepBonuses(step) {
  const bns = C.bonusesOfStep(bonusStepList(), step.id);
  if (!bns.length) return '';
  return `<div class="cp-blk"><span class="k">${gi('gift', 15)} ${t('camp.permHere')}</span><ul class="cp-sbonus">${bns.map((x) => {
    const place = bonusPlace(x, areaName(step.area));
    return `<li><b>${esc(x.title)}</b>${place ? ` <span class="place">${esc(place)}</span>` : ''}<p>${esc(localize(x.how))}</p>
      ${x.options?.length ? `<ul>${x.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}${x.warn ? `<p class="warn">⚠ ${esc(x.warn)}</p>` : ''}</li>`;
  }).join('')}</ul></div>`;
}

function rewardsView() {
  const rows = C.rewardRows(data.all, data.bonuses, engine.current()?.id, engine.finished());
  const tot = C.rewardTotals(rows);
  // the area is searchable by both names, whatever the game language
  const textsOf = ({ b, kind }) => [C.KIND_WORDS[kind], b.written, b.title, b.where, localize(b.where), data.areas.get(b.area)?.name, areaName(b.area), b.how, ...(b.options ?? []), b.warn];
  const groups = C.rewardGroups(rows, R, textsOf);
  const searching = !!R.query.trim();
  const actName = (a) => (a === 0 ? t('camp.r.allActs') : actLabel(a));
  const stat = (cls, icon, n, label) => `<div class="rw-stat ${cls}"><span class="n">${gi(icon, 18)} ${n}</span><span class="l">${esc(label)}</span></div>`;
  const list = groups.map((g) => {
    const shown = searching || !R.closed.has(g.act);
    const items = shown ? `<ul>${g.rows.map((r) => {
      const open = R.open.has(r.key);
      return `<li class="${r.behind ? 'behind' : ''}${r.now ? ' now' : ''}"><div class="rw-row">
        <button type="button" class="main" data-act="rw-row" data-v="${r.key}" aria-expanded="${open}"><span class="ck">${r.behind ? gi('check', 13, 3) : ''}</span>
          <span class="where">${esc(localize(r.b.where))}</span><span class="what">${gi(KIND_ICON[r.kind], 18).replace('class="ico"', `class="ico kind ${r.kind}"`)}<b>${esc(r.b.title)}</b></span></button>
        <button type="button" class="ic" data-act="goto-progress" data-id="${r.stepId}" title="${esc(t('campaign.goTo'))}" aria-label="${esc(t('campaign.goTo'))}">${gi('pin', 17)}</button>
        <button type="button" class="ic" data-act="rw-row" data-v="${r.key}" title="${esc(t('camp.r.details'))}" aria-label="${esc(t('camp.r.details'))}">${gi(open ? 'chevronDown' : 'chevronRight', 16)}</button></div>
        ${open ? `<div class="rw-detail"><p>${esc(localize(r.b.how))}</p>${r.b.options?.length ? `<ul class="opts">${r.b.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}${r.b.warn ? `<p class="warn">⚠ ${esc(r.b.warn)}</p>` : ''}
          <button type="button" class="linkish" data-act="goto-progress" data-id="${r.stepId}">${t('campaign.goTo')} →</button></div>` : ''}</li>`;
    }).join('')}</ul>` : '';
    return `<section class="rw-act"><button type="button" class="rw-act-h" data-act="rw-act" data-v="${g.act}" aria-expanded="${shown}" ${searching ? 'disabled' : ''}>
      <b>${esc(actLabel(g.act))}</b><span class="rule"></span><span class="count">${g.got}/${g.total}</span>${searching ? '' : gi(shown ? 'chevronDown' : 'chevronRight', 16)}</button>${items}</section>`;
  }).join('');
  return `<section class="rw-stats">${stat('', 'branch', `${tot.passive.got}/${tot.passive.total}`, t('camp.cat.passive'))}${stat('', 'spark', `${tot.spirit.got}/${tot.spirit.total}`, t('camp.cat.spirit'))}
      ${stat('gold', 'gift', `${tot.got}/${tot.total}`, t('camp.r.rewards'))}${stat('good', 'check', `${tot.pct}%`, t('camp.r.done'))}</section>
    <div class="cp-bar"><span style="width:${tot.pct}%"></span></div>
    <div class="rw-search"><input type="text" data-in="rw-query" value="${esc(R.query)}" placeholder="${esc(t('camp.search'))}" aria-label="${esc(t('camp.search'))}" spellcheck="false">
      ${R.query ? `<button type="button" class="linkish" data-act="rw-clear">${t('camp.searchClear')}</button>` : ''}</div>
    <nav class="rw-chips">${[0, ...Array.from({ length: lastAct() }, (_, i) => i + 1)].map((a) => `<button type="button" class="${R.act === a ? 'on' : ''}" aria-pressed="${R.act === a}" data-act="rw-actf" data-v="${a}">${esc(actName(a))}</button>`).join('')}</nav>
    <nav class="rw-chips small">${['all', 'behind', 'ahead'].map((x) => `<button type="button" class="${R.status === x ? 'on' : ''}" aria-pressed="${R.status === x}" data-act="rw-status" data-v="${x}">${t('camp.r.' + x)}</button>`).join('')}</nav>
    ${list || `<p class="muted">${t('camp.searchNone')}</p>`}`;
}

/** Run summary for Discord (GdE 0.8.4): character, progress, time per act, deaths and permanent bonuses. */
function summaryMarkdown() {
  const steps = engine.steps();
  const finished = engine.finished();
  const curIndex = engine.index() + (finished ? 1 : 0);
  const rows = C.perfRows(steps, curIndex, engine.acts(), engine.currentAct(), st.timer.run, C.bestRun(st.history));
  const perm = C.permanent(data.all, data.bonuses, finished ? null : engine.current()?.id);
  const bonuses = C.BONUS_CATS.flatMap((c) => perm.groups[c] ?? []).map((x) => ({ title: x.b.title, where: localize(x.b.where ?? ''), done: finished || x.done }));
  return C.campaignMarkdown({
    character: st.timer.run?.character || log.character || '', className: log.className ? gameName(log.className, 'classes') : '', level: log.level,
    area: areaName(log.areaId), finished: !!st.timer.run?.finished || finished, totalTime: C.formatSeconds(C.totalSeconds(st.timer.run)),
    deaths: st.timer.run?.deaths ?? 0, stepsDone: Math.min(curIndex, steps.length), stepsTotal: steps.length,
    acts: rows.map((a) => ({ ...a, label: actLabel(a.act) })), bonuses,
  }, t);
}

function perfView() {
  const steps = engine.steps();
  const best = C.bestRun(st.history);
  const rows = C.perfRows(steps, engine.index() + (engine.finished() ? 1 : 0), engine.acts(), engine.currentAct(), st.timer.run, best);
  const cmp = rows.filter((a) => a.secs > 0 && a.rec > 0);
  const od = best && st.timer.run && cmp.length ? cmp.reduce((n, a) => n + (a.secs - a.rec), 0) : null;
  const shown = rows.filter((a) => a.secs > 0 || a.rec > 0);
  const max = Math.max(1, ...shown.flatMap((a) => [a.secs, a.rec]));
  const s = status();
  const r = reason();
  const pct = steps.length ? ((engine.index() + 1) / steps.length) * 100 : 0;
  return `<section class="cp-stats">
      <div class="panel"><span>${t('camp.totalTime')}</span><b data-live="total">${C.formatSeconds(C.totalSeconds(st.timer.run))}</b></div>
      <div class="panel"><span>${t('camp.actTime')}</span><b data-live="act">${C.formatSeconds(C.actSeconds(st.timer.run, st.timer.currentAct, lastAct()))}</b></div>
      <div class="panel"><span>${best ? t('camp.bestRun') : t('camp.progress')}</span><b>${best ? C.formatSeconds(C.totalSeconds(best)) : pct.toFixed(0) + '%'}</b></div>
      ${st.timer.run ? `<div class="panel"><span>${t('timer.md.deaths')}</span><b>${st.timer.run.deaths ?? 0}</b></div>` : ''}
      ${od != null ? `<div class="panel"><span>${t('camp.compare')}</span><b class="${od < 0 ? 'good' : 'bad'}">${C.signed(od)}</b></div>` : ''}
    </section>
    <div class="cp-tact">
      <span class="cp-state ${s}">${t('timer.' + s)}${s === 'paused' && r ? ` — ${t('timer.reason.' + r)}` : ''}</span>
      ${s === 'idle' || s === 'finished' ? `<button type="button" class="btn sm" data-act="timer-start">${gi('play', 16)} ${t('timer.start')}</button>`
        : `<button type="button" class="btn sm" data-act="timer-pause">${gi(st.timer.manualPause ? 'play' : 'pause', 16)} ${t(st.timer.manualPause ? 'timer.resume' : 'timer.pause')}</button>`}
      <button type="button" class="btn sm danger-ghost" data-act="timer-reset" ${st.timer.run ? '' : 'disabled'}>${gi('reset', 16)} ${t('timer.reset')}</button>
      <button type="button" class="btn sm" data-act="csv" title="${esc(t('timer.exportCsvHint'))}">${gi('download', 16)} ${t('timer.exportCsv')}</button>
      <button type="button" class="btn sm" data-act="summary" title="${esc(t('timer.copySummaryHint'))}">${gi('copy', 16)} ${t('timer.copySummary')}</button>
      ${native.full() ? `<button type="button" class="btn sm ghost" data-act="folder" title="${esc(t('timer.openFolder'))}" aria-label="${esc(t('timer.openFolder'))}">${gi('folder', 16)}</button>` : ''}
    </div>
    <table class="cp-perf"><thead><tr><th>${t('camp.col.act')}</th><th class="w">${t('camp.col.progress')}</th><th>${t('camp.col.current')}</th><th>${t('camp.col.record')}</th><th>${t('camp.col.diff')}</th></tr></thead>
      <tbody>${rows.map((a) => `<tr class="${a.current ? 'cur' : ''}" data-act="goto-act" data-v="${a.act}">
        <td>${esc(actLabel(a.act))}</td><td class="w"><div class="cp-bar sm"><span style="width:${a.pct}%"></span></div><small>${t('acts.steps', { done: a.done, total: a.total })}</small></td>
        <td>${a.time}</td><td class="muted">${a.recTime}</td><td class="${a.diffNeg ? 'good' : a.diffPos ? 'bad' : ''}">${a.diff}</td></tr>`).join('')}</tbody></table>
    ${shown.length ? `<section class="panel cp-chart"><h4>${t('camp.chart')}</h4><div class="cp-bars">${shown.map((a) => `<div class="grp"><div class="pair">
        <span class="bar cur" style="height:${(a.secs / max) * 100}%"></span><span class="bar rec" style="height:${(a.rec / max) * 100}%"></span></div><span class="lab">${esc(actLabel(a.act, true))}</span></div>`).join('')}</div>
      <div class="cp-leg"><span class="k cur"></span>${t('camp.col.current')} <span class="k rec"></span>${t('camp.col.record')}</div></section>` : ''}`;
}

function settingsView() {
  const ck = (sec, key, label, desc = '') => `<label class="cp-set"><span><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</span><input type="checkbox" data-cfg="${sec}.${key}" ${cfg[sec][key] ? 'checked' : ''}></label>`;
  const full = native.full();
  return `<div class="cp-settings">
    <section class="panel"><h3>${t('settings.guide')}</h3>
      ${ck('guide', 'leagueStart', t('settings.leagueStart'), t('cmp.x.leagueStartD'))}
      ${ck('guide', 'showOptionals', t('cmp.x.showOptionals'))}
      ${ck('guide', 'autoAdvance', t('settings.autoAdvance'), t('cmp.x.autoAdvanceD'))}
    </section>
    <section class="panel"><h3>${t('settings.timer')}</h3>
      ${ck('timer', 'enabled', t('settings.timerEnabled'))}
      ${ck('timer', 'autoStart', t('settings.autoStart'), t('cmp.x.autoStartD'))}
      ${ck('timer', 'pauseOnFocusLoss', t('settings.pauseFocus'), env.available ? '' : t('settings.focusUnavailable'))}
      ${ck('timer', 'pauseAfk', t('settings.pauseAfk'))}
      <label class="cp-set"><span><b>${t('settings.afkSeconds')}</b></span><input type="number" min="5" max="600" data-cfg="timer.afkSeconds" value="${cfg.timer.afkSeconds}"></label>
      ${ck('timer', 'pauseInHideout', t('settings.pauseHideout'))}
    </section>
    <section class="panel"><h3>${t('settings.hud')}</h3>
      ${full ? '' : `<p class="cp-note">${t('cmp.x.hudAppOnly')}</p>`}
      ${ck('hud', 'enabled', t('settings.hudEnabled'), t('fs.hud.d'))}
      ${ck('hud', 'onlyWithGame', t('settings.hudOnlyGame'))}
      ${ck('hud', 'hideOutsideCampaign', t('settings.hudCampaignOnly'), t('fs.hudCampaignOnly.d'))}
      ${ck('hud', 'showTimers', t('settings.hudTimers'))}
      <label class="cp-set"><span><b>${t('settings.hudLayout')}</b><small>${t('settings.hudLayout.d')}</small></span><select data-cfg="hud.layout">${['panel', 'bar'].map((v) => `<option value="${v}" ${(cfg.hud.layout === 'bar' ? 'bar' : 'panel') === v ? 'selected' : ''}>${t('settings.hudLayout.' + v)}</option>`).join('')}</select></label>
      <label class="cp-set"><span><b>${t('settings.hudOpacity')}</b></span><input type="range" min="0.4" max="1" step="0.02" data-cfg="hud.opacity" value="${cfg.hud.opacity}"></label>
      <div class="cp-set"><span><b>${t('fs.hudPos')}</b><small>${t('fs.hudPos.d')}</small></span><button type="button" class="btn sm" data-act="hud-pos" ${full ? '' : 'disabled'}>${t('fs.hudPos.btn')}</button></div>
    </section>
    <section class="panel"><h3>${t('cmp.x.escTitle')}</h3>
      <label class="cp-set"><span><b>${t('cmp.x.escMenu')}</b><small>${t('cmp.x.escMenuD')}</small></span><input type="checkbox" data-esc ${escMenu ? 'checked' : ''} ${full ? '' : 'disabled'}></label>
    </section></div>`;
}

let liveRaf = 0;
/** Timer numbers only (every second), so focus and scroll are never disturbed. */
function liveTimer() {
  if (!root || root.hidden || !root.isConnected) return syncHud();
  cancelAnimationFrame(liveRaf);
  liveRaf = requestAnimationFrame(() => {
    for (const el of root.querySelectorAll('[data-live="total"]')) el.textContent = C.formatSeconds(C.totalSeconds(st.timer.run));
    for (const el of root.querySelectorAll('[data-live="act"]')) el.textContent = C.formatSeconds(C.actSeconds(st.timer.run, st.timer.currentAct, lastAct()));
  });
  syncHud();
}

let zlIndex = null;
let zlOpen = false;
function layoutsBlock(step) {
  if (!zlIndex) { layoutIndex().then((j) => { zlIndex = j; changed(); }); return ''; }
  const area = step.area;
  if (!zlIndex.areas?.[String(area || '').toLowerCase()]) return '';
  return `<details class="cp-blk cp-zl" ${zlOpen ? 'open' : ''}><summary class="k" data-act="zl-toggle">${gi('map', 15)} ${t('zl.title')} <small class="muted">${t('zl.key')}</small></summary>
    ${zlOpen ? layoutsHTML(zlIndex, area, log.areaId === area ? log.seed : '', t, false) : ''}</details>`;
}

function paint() {
  if (!root) return;
  if (!data) { root.innerHTML = `<p class="muted">${t('nat.loading')}</p>`; return; }
  const top = root.scrollTop;
  const body = { progress: progressView, rewards: rewardsView, perf: perfView, settings: settingsView }[V.view]();
  root.innerHTML = `${header()}<div class="cp cp-${V.view}">${body}</div>`;
  root.scrollTop = top;
}

function onClick(e) {
  if (e.target.closest('[data-zl-pick], [data-zl-back]')) { layoutsClick(e).then(() => paint()); return; }
  if (e.target.closest('[data-act="zl-toggle"]')) { e.preventDefault(); zlOpen = !zlOpen; paint(); return; }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, v, id } = b.dataset;
  switch (act) {
    case 'view': V.view = v; break;
    case 'goto': engine.goTo(id); break;
    case 'goto-progress': engine.goTo(id); V.view = 'progress'; V.viewAct = null; break;
    case 'goto-act': engine.goToAct(Number(v)); V.view = 'progress'; V.viewAct = null; break;
    case 'act': V.viewAct = Number(v); break;
    case 'act-step': { const acts = engine.acts(); const i = acts.indexOf(V.viewAct ?? engine.currentAct()); const n = acts[i + Number(v)]; if (n) V.viewAct = n; break; }
    case 'legend': V.legend = !V.legend; break;
    case 'rw-row': { const k = Number(v); if (!R.open.delete(k)) R.open.add(k); break; }
    case 'rw-act': { const k = Number(v); if (!R.closed.delete(k)) R.closed.add(k); break; }
    case 'rw-actf': R.act = Number(v); break;
    case 'rw-status': R.status = v; break;
    case 'rw-clear': R.query = ''; break;
    case 'prev': engine.prev(); V.viewAct = null; break;
    case 'next': engine.next(); V.viewAct = null; break;
    case 'reset-guide': if (confirm(t('campaign.resetConfirm'))) { engine.reset(); V.viewAct = null; } break;
    case 'regex': ctx?.goto('regex'); return;
    case 'settings': document.querySelector('#settings-btn')?.click(); return;
    case 'timer-start': startTimer(); return;
    case 'timer-pause': togglePause(); return;
    case 'timer-reset': if (confirm(t('timer.resetConfirm'))) resetTimer(); return;
    case 'csv': exportCsv(false); return;
    case 'summary': copyText(summaryMarkdown(), ctx?.toast).then((ok) => { if (ok) ctx?.toast(t('timer.summaryCopied')); }); return;
    case 'folder': native.call('open_exports').catch(() => {}); return;
    case 'hud-pos': native.call('overlay_reset').then(() => ctx?.toast(t('nat.saved'))).catch(() => {}); return;
    default: return;
  }
  changed();
}
function onChange(e) {
  const el = e.target;
  if (el.dataset.cfg) {
    const [sec, key] = el.dataset.cfg.split('.');
    cfg[sec][key] = el.type === 'checkbox' ? el.checked : key === 'layout' ? (el.value === 'bar' ? 'bar' : 'panel') : key === 'afkSeconds' ? Math.max(5, Math.min(600, Math.round(Number(el.value) || 10))) : Math.max(0.4, Math.min(1, Number(el.value)));
    saveCfg();
    hudShown = null;
    changed();
  } else if (el.dataset.esc !== undefined) {
    escMenu = el.checked;
    native.call('config_get').then((c) => native.call('config_set', { ...c, hotkeys: { ...c.hotkeys, escMenu } })).catch(() => {});
    useEsc();
  }
}

export function renderCampaign(el, c) {
  root = el;
  ctx = { ...ctx, ...c, goto: ctx?.goto ?? c.goto };
  el.onclick = onClick;
  el.onchange = onChange;
  el.oninput = (e) => {
    if (e.target.dataset?.in !== 'rw-query') return;
    const { selectionStart: a, selectionEnd: b } = e.target;
    R.query = e.target.value;
    paint();
    const inp = root.querySelector('[data-in="rw-query"]');
    inp?.focus();
    try { inp?.setSelectionRange(a, b); } catch { /* */ }
  };
  el.onkeydown = (e) => { if (e.key === 'Escape' && e.target.dataset?.in === 'rw-query' && R.query) { R.query = ''; paint(); } };
  V.viewAct = null;
  paint();
}
