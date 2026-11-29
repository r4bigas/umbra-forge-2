// Pure logic of the Ferramentas tab (ported from Guia do Exilado: src/app/core/tools.service.ts and
// pages/tools/{alarms,notes,trades}.component.ts, MIT). No DOM, no timers: every function takes `now` (epoch ms)
// and returns new values, so tools/gde_tools_check.mjs can test it in node.
import { t } from '../i18n.js';

export const uid = () => Math.random().toString(36).slice(2, 10);

/** mm:ss or h:mm:ss (rounds up by default, so a countdown shows 00:01 until it ends). */
export function clock(ms, floor = false) {
  const s = Math.max(0, floor ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
}

/** Short duration: "45 s", "5 min", "1 h", "1 h 30". */
export function short(secs) {
  if (secs < 60) return `${secs} s`;
  const m = Math.round(secs / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r}` : `${h} h`;
}

// ---------------------------------------------------------------- persisted data (localStorage gde.tools.v1)
export const PRESET_ICONS = ['coffee', 'bag', 'swords', 'moon', 'flame', 'timer', 'gem', 'heart', 'star', 'map'];
export const NOTE_ICONS = ['target', 'shield', 'map', 'hammer', 'edit', 'gem', 'skull', 'swords', 'flame', 'star', 'book', 'bag'];

// labels in the UI language at first run (they become the player's own editable data)
const DEFAULT_PRESETS = () => [
  { id: 'p1', label: t('tools.x.quickBreak'), secs: 300, icon: 'coffee' },
  { id: 'p2', label: t('tools.x.checkTrade'), secs: 900, icon: 'bag' },
  { id: 'p3', label: t('tools.x.farmingSession'), secs: 3600, icon: 'swords' },
  { id: 'p4', label: t('tools.x.timeToRest'), secs: 7200, icon: 'moon' },
];

/** Note templates made for PoE. Text is read in the UI language when a note is created from it. */
const tpl = (id, icon, title, text, tasks) => ({
  id, icon,
  get title() { return title ? t(title) : ''; },
  get text() { return text ? t(text) : ''; },
  get tasks() { return tasks.map((k) => t(k)); },
});
export const NOTE_TEMPLATES = [
  tpl('league', 'target', 'tools.x.leagueGoals', '', ['tools.x.finishTheCampaign', 'tools.x.buyABetterWeapon', 'tools.x.clearTier15Maps', 'tools.x.saveUp50Divine']),
  tpl('build', 'shield', 'tools.x.buildUpgrades', '', ['tools.x.cappedResistances', 'tools.x.moreLife', 'tools.x.upgradeTheWeapon']),
  tpl('farm', 'map', 'tools.x.farmingStrategy', 'tools.x.mapMechanicAndWhat', []),
  tpl('craft', 'hammer', 'tools.x.craftingSteps', '', ['tools.x.buyTheBase', 'tools.x.firstStep', 'tools.x.secondStep']),
  tpl('blank', 'edit', '', '', []),
];

/** GdE defaults. `overlay` (alarm window over the game) and notes' `pinned` are kept for phase 2; nothing reads them yet. */
export function defaults() {
  return { alarms: [], notes: [], sound: true, volume: 0.6, overlay: true, presets: DEFAULT_PRESETS(), sw: { acc: 0, since: null } };
}

/** Saved data merged over the defaults; anything malformed falls back. */
export function restore(raw) {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;
  const arr = (v, ok) => (Array.isArray(v) ? v.filter(ok) : null);
  return {
    alarms: arr(raw.alarms, (a) => a && typeof a.id === 'string' && a.total > 0) ?? d.alarms,
    notes: (arr(raw.notes, (n) => n && typeof n.id === 'string') ?? d.notes).map((n) => ({ title: '', text: '', ...n })),
    sound: typeof raw.sound === 'boolean' ? raw.sound : d.sound,
    volume: Number.isFinite(raw.volume) ? Math.min(1, Math.max(0, raw.volume)) : d.volume,
    overlay: typeof raw.overlay === 'boolean' ? raw.overlay : d.overlay,
    presets: arr(raw.presets, (p) => p && typeof p.id === 'string' && p.secs >= 1) ?? d.presets,
    sw: raw.sw && Number.isFinite(raw.sw.acc) ? { acc: raw.sw.acc, since: Number.isFinite(raw.sw.since) ? raw.sw.since : null } : d.sw,
  };
}

// ---------------------------------------------------------------- alarms
export function addAlarm(list, totalMs, label, now) {
  if (!(totalMs >= 1000)) return list;
  return [...list, { id: uid(), label: String(label ?? '').trim(), total: totalMs, endsAt: now + totalMs, left: totalMs, state: 'running' }];
}

export const leftOf = (a, now) => (a.state === 'running' && a.endsAt !== null ? Math.max(0, a.endsAt - now) : a.left);

/** Progress bar, 0..100. */
export const pctOf = (a, now) => (a.state === 'ringing' ? 100 : a.total ? 100 - (leftOf(a, now) / a.total) * 100 : 0);

export const pauseAlarm = (list, id, now) =>
  list.map((a) => (a.id === id && a.state === 'running' && a.endsAt !== null ? { ...a, state: 'paused', left: Math.max(0, a.endsAt - now), endsAt: null } : a));

export const resumeAlarm = (list, id, now) => list.map((a) => (a.id === id && a.state === 'paused' ? { ...a, state: 'running', endsAt: now + a.left } : a));

/** Restart with the original duration. */
export const restartAlarm = (list, id, now) => list.map((a) => (a.id === id ? { ...a, state: 'running', endsAt: now + a.total, left: a.total } : a));

export const removeAlarm = (list, id) => list.filter((a) => a.id !== id);

/** Silence (and remove) the alarms that rang. */
export const dismissRinging = (list) => list.filter((a) => a.state !== 'ringing');

/** Running alarms whose time is up become ringing. Returns { list, due } (due = the alarms that just rang). */
export function tick(list, now) {
  const due = list.filter((a) => a.state === 'running' && a.endsAt !== null && a.endsAt <= now);
  if (!due.length) return { list, due };
  const ids = new Set(due.map((a) => a.id));
  return { list: list.map((a) => (ids.has(a.id) ? { ...a, state: 'ringing', endsAt: null, left: 0 } : a)), due };
}

// ---------------------------------------------------------------- time picker (minutes 0..999, seconds 0..59)
export const MAX_MIN = 999;
export const clampMin = (v) => Math.min(MAX_MIN, Math.max(0, Math.floor(Number(v) || 0)));
export const clampSec = (v) => Math.min(59, Math.max(0, Math.floor(Number(v) || 0)));

/** Seconds stepper that carries into minutes. */
export function stepSec(min, sec, d) {
  let s = sec + d;
  let m = min;
  if (s >= 60) { s -= 60; m += 1; } else if (s < 0) {
    if (m > 0) { s += 60; m -= 1; } else s = 0;
  }
  return { min: Math.min(MAX_MIN, m), sec: s };
}

/** Dial arc: the chosen time against one hour (full circle), as an SVG stroke-dasharray. */
export function dash(totalSecs, r = 82) {
  const full = 2 * Math.PI * r;
  return `${(full * Math.min(1, totalSecs / 3600)).toFixed(1)} ${full.toFixed(1)}`;
}

// ---------------------------------------------------------------- saved alarms
export function savePreset(list, p) {
  if (!(p.secs >= 1)) return list;
  const label = String(p.label ?? '').trim() || clock(p.secs * 1000);
  if (p.id) return list.map((x) => (x.id === p.id ? { ...x, label, secs: p.secs, icon: p.icon } : x));
  return [...list, { id: uid(), label, secs: p.secs, icon: p.icon }];
}

// ---------------------------------------------------------------- stopwatch { acc, since }
export const swElapsed = (sw, now) => sw.acc + (sw.since !== null ? now - sw.since : 0);
export const swToggle = (sw, now) => (sw.since === null ? { acc: sw.acc, since: now } : { acc: sw.acc + (now - sw.since), since: null });

// ---------------------------------------------------------------- notes (Diário)
export function newNote(tpl, now) {
  return { id: uid(), title: tpl?.title ?? '', text: tpl?.text ?? '', icon: tpl?.icon ?? 'edit', tasks: (tpl?.tasks ?? []).map((t) => ({ id: uid(), text: t, done: false })), updated: now };
}
const patchNote = (list, id, fn, now) => list.map((n) => (n.id === id ? { ...fn(n), updated: now } : n));
export const updateNote = (list, id, patch, now) => patchNote(list, id, (n) => ({ ...n, ...patch }), now);
export function addTask(list, id, text, now) {
  const t = String(text ?? '').trim();
  return t ? patchNote(list, id, (n) => ({ ...n, tasks: [...(n.tasks ?? []), { id: uid(), text: t, done: false }] }), now) : list;
}
export const toggleTask = (list, id, taskId, now) => patchNote(list, id, (n) => ({ ...n, tasks: (n.tasks ?? []).map((t) => (t.id === taskId ? { ...t, done: !t.done } : t)) }), now);
export const removeTask = (list, id, taskId, now) => patchNote(list, id, (n) => ({ ...n, tasks: (n.tasks ?? []).filter((t) => t.id !== taskId) }), now);

export const noteTitle = (n) => n.title.trim() || n.text.trim().split('\n')[0].slice(0, 40);
export const doneOf = (n) => (n.tasks ?? []).filter((t) => t.done).length;
export const notePct = (n) => (n.tasks?.length ? Math.round((doneOf(n) / n.tasks.length) * 100) : 0);
export function searchNotes(list, q) {
  const s = String(q ?? '').trim().toLowerCase();
  return s ? list.filter((n) => noteTitle(n).toLowerCase().includes(s) || n.text.toLowerCase().includes(s)) : list;
}

// ---------------------------------------------------------------- trades (localStorage gde.trades.v1)
export const CURRENCIES = ['Divine', 'Exalted', 'Chaos', 'Mirror'];
export const CURRENCY_NAME = { Divine: 'Divine Orb', Exalted: 'Exalted Orb', Chaos: 'Chaos Orb', Mirror: 'Mirror of Kalandra' };

/** Ratio calculator: what I get per 1 I give, and the inverse ('—' until both sides are set). */
export function ratio(give, get) {
  const ok = give > 0 && get > 0;
  return { perOne: ok ? (get / give).toFixed(2) : '—', inverse: ok ? (give / get).toFixed(2) : '—' };
}

/** How much better (+) or worse (−) my offer is than the reference, in % per unit received (one decimal); null if incomplete. */
export function diff(give, get, mGive, mGet) {
  if (!(give > 0 && get > 0 && mGive > 0 && mGet > 0)) return null;
  const mine = get / give;
  const market = mGet / mGive;
  return Math.round(((mine - market) / market) * 1000) / 10;
}

export function addTrade(list, t, now) {
  if (!(t.qty > 0)) return list;
  return [{ id: uid(), at: now, kind: t.kind === 'buy' ? 'buy' : 'sell', what: String(t.what ?? '').trim(), qty: t.qty, currency: t.currency }, ...list];
}

/** Balance per currency: sales (+) minus purchases (−), two decimals, in first-seen order. */
export function balance(list) {
  const m = new Map();
  for (const t of list) m.set(t.currency, (m.get(t.currency) ?? 0) + (t.kind === 'sell' ? t.qty : -t.qty));
  return [...m.entries()].map(([c, v]) => ({ c, v: Math.round(v * 100) / 100 }));
}

export const restoreTrades = (raw) => (Array.isArray(raw) ? raw.filter((t) => t && typeof t.id === 'string' && t.qty > 0 && typeof t.currency === 'string') : []);
