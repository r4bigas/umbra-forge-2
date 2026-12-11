// Campaign logic without DOM, ported from Guia do Exilado (MIT): core/guide-engine.service.ts, timer.service.ts,
// level.service.ts, rewards.service.ts, data.service.ts (actOf, isTown) and pages/campaign (permanent bonuses,
// performance rows). Pure functions and a small engine object with an injectable clock, so
// tools/gde_campaign_check.mjs can replay a session in node.

/** Story acts the app knows (1 to 6); an act with no guide steps is not shown (GdE 0.7.0 campaign-acts.ts). */
export const TIMER_ACTS = 6;
const ENDGAME_ACT = 8;
/** Runs saved before 03/12/2026 had 7 slots: acts 1–4 and the three interludes (removed from the game). */
const LEGACY_SLOTS = 7;
const LEGACY_LAST_ACT = 4;
const MANUAL_GRACE_MS = 2000;
const SYNC_LOOKAHEAD = 8;
const RESPAWN_MS = 5 * 60 * 1000;

export function formatSeconds(total) {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
export const signed = (sec) => (sec < 0 ? '−' : '+') + formatSeconds(Math.abs(sec));

// ---------------------------------------------------------------- data (GdE DataService)

/** guide.json -> steps with their act (and draft flag). */
export const flatten = (guide) => (guide?.acts ?? []).flatMap((a) => a.steps.map((s) => ({ ...s, act: a.act, draft: !!a.draft })));

/** areas.json list -> Map(id -> area). */
export const areaMap = (areas) => new Map((areas ?? []).map((a) => [a.id, a]));

/** Act (1..6) of a log area; 8 = endgame. */
export function actOf(areas, id) {
  if (!id) return null;
  const a = areas.get(id.toLowerCase());
  if (a) return a.act;
  const m = /^c?_?g(\d)_/.exec(id);
  return m ? Number(m[1]) : null;
}
/** Last act of the campaign right now: the last one with guide steps (4 until acts 5 and 6 get theirs). */
export const lastActOf = (steps) => (steps?.length ? Math.min(TIMER_ACTS, Math.max(1, ...steps.map((s) => s.act))) : TIMER_ACTS);
export const isTown = (id) => !!id && (/_town$/.test(id) || /^hideout/.test(id));
export const isHideout = (id) => !!id && /^hideout/i.test(id);
/** The step happens in a town (vendor there). */
export const stepIsTown = (s) => s.kind === 'town' || /town/i.test(s.area ?? '');

/** Steps shown with the current guide settings (league start / optionals / twink). */
export function visibleSteps(all, g) {
  return all.filter((s) => {
    const tags = s.tags ?? [];
    if (tags.includes('optional') && !g.showOptionals) return false;
    if (tags.includes('leaguestart') && !g.leagueStart) return false;
    if (tags.includes('twink') && g.leagueStart) return false;
    return true;
  });
}

// ---------------------------------------------------------------- guide engine (GdE GuideEngine)

/**
 * Pages of the guide, automatic advance by the log's area id, saved progress.
 * opts: { all (flat steps), areas (Map), cfg () => guide settings, stepId, onStep(id), ended, onEnded(bool), now () => ms }
 * GdE 0.6.6: the last step can be completed too (finished(): 32/32), by "next" or by reaching its target.
 */
// Steps removed from the guide, mapped to where a saved run should resume (GdE 0.8.4; 1.0: Una is summoned in The Grim Tangle).
const REMOVED_STEPS = { 'a1-10': 'a1-11' };

export function createEngine(opts) {
  const now = opts.now ?? Date.now;
  const e = {
    currentId: (opts.stepId && REMOVED_STEPS[opts.stepId]) || opts.stepId || null,
    lastManual: 0,
    allowBackward: true, // the app just opened or the player changed character
    respawnPending: 0, // after a death the next area is only the respawn
    lastAreaId: null, // the game regenerates the same area on "Respawn at checkpoint" and reloads
    ended: !!opts.ended, // the last step was completed
  };
  function setEnded(v) { if (e.ended === v) return; e.ended = v; opts.onEnded?.(v); }
  const steps = () => visibleSteps(opts.all, opts.cfg());
  function index() {
    const list = steps();
    if (!list.length) return -1;
    if (!e.currentId) return 0;
    const i = list.findIndex((s) => s.id === e.currentId);
    if (i >= 0) return i;
    // the current step was hidden by a filter: the next visible one in the original order
    const pos = opts.all.findIndex((s) => s.id === e.currentId);
    // a step that no longer exists (guide update): resume at the start of its act, not of the campaign (GdE 0.8.4)
    if (pos < 0) {
      const act = Number(/^a(\d+)-/.exec(e.currentId)?.[1]);
      return Math.max(0, list.findIndex((s) => s.act === act));
    }
    const visible = new Set(list.map((s) => s.id));
    for (let k = pos + 1; k < opts.all.length; k++) if (visible.has(opts.all[k].id)) return list.findIndex((s) => s.id === opts.all[k].id);
    return list.length - 1;
  }
  const current = () => steps()[index()] ?? null;
  function setIndex(i, manual) {
    const step = steps()[i];
    if (!step) return;
    if (manual) e.lastManual = now();
    if (step.id !== current()?.id) setEnded(false);
    e.currentId = step.id;
    opts.onStep?.(step.id);
  }
  const api = {
    steps, index, current,
    currentAct: () => current()?.act ?? 1,
    hasPrev: () => index() > 0,
    hasNext: () => index() < steps().length - 1,
    isLast: () => index() === steps().length - 1,
    finished: () => e.ended && api.isLast(),
    acts: () => [...new Set(opts.all.map((s) => s.act))].sort((a, b) => a - b),
    stepsOfAct: (act) => steps().filter((s) => s.act === act),
    next(manual = true) { if (api.hasNext()) setIndex(index() + 1, manual); else if (current()) setEnded(true); },
    prev() { if (api.hasPrev()) setIndex(index() - 1, true); },
    goTo(id) { const i = steps().findIndex((s) => s.id === id); if (i >= 0) setIndex(i, true); },
    goToAct(act) { const first = steps().find((s) => s.act === act); if (first) api.goTo(first.id); },
    reset() { setEnded(false); setIndex(0, true); },
    /** back at the character screen: the next character may be anywhere in the campaign */
    onLogin() { e.allowBackward = true; e.respawnPending = 0; e.lastAreaId = null; },
    onDeath() { e.respawnPending = now(); },
    /** every area from the log (initial = recovered from the log's end when the app opened) */
    onArea(areaId, initial) {
      const prevArea = e.lastAreaId;
      e.lastAreaId = areaId;
      if (!initial && e.respawnPending && now() - e.respawnPending < RESPAWN_MS) { e.respawnPending = 0; return; }
      e.respawnPending = 0;
      const backward = e.allowBackward || initial;
      e.allowBackward = false;
      if (!initial && prevArea === areaId) return; // same area again: the player went nowhere
      if (!opts.cfg().autoAdvance) return;
      if (!initial && now() - e.lastManual < MANUAL_GRACE_MS) return;
      const cur = current();
      if (!cur) return;
      if (api.isLast() && cur.target === areaId) { setEnded(true); return; }
      // endgame town with the guide in its last act: the rest was done without it; in an earlier act it is likely
      // another character (GdE 0.8.4)
      const reached = actOf(opts.areas, areaId);
      const all = steps();
      if (reached && reached >= ENDGAME_ACT && cur.act === all[all.length - 1].act) { setIndex(all.length - 1, false); setEnded(true); return; }
      if (!initial && cur.target && cur.target === areaId) {
        // optional steps in other areas are passed over: the player went straight on with the main route (GdE 0.8.4)
        let k = index() + 1;
        while (k < all.length - 1 && all[k].tags?.includes('optional') && all[k].area !== areaId) k++;
        if (k < all.length) setIndex(k, false); else setEnded(true);
        return;
      }
      // character in another act (logged a character already in Act 3): jump there. Backwards only right after
      // opening the app or a login, so a waypoint trip to an earlier act never undoes progress.
      const act = actOf(opts.areas, areaId);
      if (act && act <= TIMER_ACTS && act !== cur.act && (act > cur.act || backward)) {
        const list = steps();
        let k = list.findIndex((s) => s.act === act && s.area === areaId);
        if (k < 0) k = list.findIndex((s) => s.act === act);
        if (k >= 0) setIndex(k, false);
        return;
      }
      // another character in the same act: an area unrelated to the current step goes to its own step
      if (act && act === cur.act && backward && !isTown(areaId) && cur.area !== areaId && cur.target !== areaId) {
        const k = steps().findIndex((s) => s.act === act && s.area === areaId);
        if (k >= 0) { setIndex(k, false); return; }
      }
      if (initial) return;
      // skipped steps: look ahead for a step in this area (towns and hideouts are visited all the time)
      if (isTown(areaId) || cur.area === areaId) return;
      const list = steps();
      const start = index();
      for (let k = start + 1; k < Math.min(list.length, start + 1 + SYNC_LOOKAHEAD); k++) {
        if (list[k].area === areaId) { setIndex(k, false); return; }
      }
    },
  };
  return api;
}

// ---------------------------------------------------------------- level indicator (GdE LevelService)

/** Over/under-level of the area from the log only; safe band 3 + level/16 (Exile-UI's PoE2 rule). */
/**
 * Last character level seen in Client.txt (saved as gde.lastLevel, GdE 0.8.0). The log only has "is now level" lines
 * when the character levels up, so a new session starts without a level: the HUD shows the remembered one until the
 * log tells. Returns null for a broken value or another character than the one set in the integration settings.
 */
export function seedLevel(raw, wanted = '') {
  if (!raw || typeof raw !== 'object' || typeof raw.character !== 'string' || !raw.character) return null;
  if (!Number.isInteger(raw.level) || raw.level < 1 || raw.level > 100) return null;
  const want = String(wanted ?? '').trim().toLowerCase();
  if (want && raw.character.toLowerCase() !== want) return null;
  return { character: raw.character, className: typeof raw.className === 'string' ? raw.className : '', level: raw.level };
}

export function levelInfo(charLevel, areaLevel, areaId, areas) {
  const area = isTown(areaId) ? null : areaLevel;
  const diff = charLevel == null || area == null ? null : charLevel - area;
  let state = 'none';
  if (diff != null) {
    if (diff > 0) state = diff === 1 ? 'warn' : 'danger';
    else {
      const gap = 3 + Math.floor(charLevel / 16) - Math.abs(diff);
      state = gap > 0 ? 'ok' : gap === 0 ? 'edge' : gap === -1 ? 'warn' : 'danger';
    }
  }
  const key = state === 'none' ? 'level.none' : state === 'ok' ? 'level.ok' : state === 'edge' ? 'level.edge' : (diff ?? 0) > 0 ? 'level.over' : 'level.under';
  const a = areaId ? areas.get(areaId) : null;
  const recommended = !a || a.levelMin == null ? '' : a.levelMax != null && a.levelMax !== a.levelMin ? `${a.levelMin}–${a.levelMax}` : `${a.levelMin}`;
  return { char: charLevel, area, diff, diffLabel: diff == null ? '' : diff > 0 ? `+${diff}` : String(diff), state, key, recommended };
}

// ---------------------------------------------------------------- rewards (GdE RewardsService)

const REWARD_ICONS = [
  [/support gem/i, 'gem-support'], [/spirit gem/i, 'gem-spirit'], [/skill gem|uncut/i, 'gem-skill'], [/gold/i, 'gold'],
  [/book|tome|scroll/i, 'book'], [/passive/i, 'passive'], [/resistance|maximum (life|mana|spirit)|spirit$|attributes?$/i, 'passive'],
  [/charm/i, 'charm'], [/rune/i, 'rune'], [/^ring$|ring$/i, 'ring'], [/amulet/i, 'amulet'], [/orb/i, 'orb'], [/waystone/i, 'waystone'],
  [/flask/i, 'flask'], [/potion|draught/i, 'potion'], [/tattoo|lesson/i, 'relic'], [/weapon/i, 'tool'], [/spikes|verisium|charter|horn/i, 'tool'],
];
/** What matters in the campaign: gems, passive points/books and permanent bonuses (gold and the rest stay out). */
const IMPORTANT = new Set(['gem-skill', 'gem-support', 'gem-spirit', 'book', 'passive', 'potion', 'relic']);

/** "100 Gold, Uncut Skill Gem Level 5" -> [{ icon, label, title }]. names: { gameName(en, kind), pt: bool } */
export function parseRewards(items, onlyImportant, names) {
  return String(items ?? '').split(',').map((p) => p.trim())
    .filter((p) => p && !/\[(DNT|UNUSED)/i.test(p) && !/respec/i.test(p))
    .map((part) => {
      const qty = /^(\d+)\s+/.exec(part)?.[1] ?? /\bx(\d+)\b/i.exec(part)?.[1];
      const level = /Level (\d+)/i.exec(part)?.[1];
      const tier = /Tier (\d+)/i.exec(part)?.[1];
      const name = part.replace(/\(Level \d+\)|Level \d+|\(Tier \d+\)|\bx\d+\b/gi, '').replace(/^\d+\s+/, '').trim();
      const icon = REWARD_ICONS.find(([re]) => re.test(name))?.[1] ?? 'relic';
      let label = names.gameName(name, 'items');
      if (level) label += names.pt ? ` · nv. ${level}` : ` · lv. ${level}`;
      if (tier) label += ` · T${tier}`;
      if (qty) label = `${qty} ${label}`;
      return { icon, label, title: part };
    })
    .filter((it) => !onlyImportant || IMPORTANT.has(it.icon));
}
export const questReward = (r, names) => ({ from: r.from, items: parseRewards(r.items, true, names) });
/** Optional content: text (GdE's pt-BR, English text when the mode is 'en' and the guide has it) and its items. */
export function optionalOf(o, names) {
  if (typeof o === 'string') return { text: names.localize(o), reward: [] };
  const text = names.en && o.en ? o.en : names.localize(o.text);
  return { text, reward: [...(o.items ? parseRewards(o.items, true, names) : []), ...(o.reward ? parseRewards(o.reward.items, true, names) : [])] };
}

/**
 * League mechanic reward of an area (GdE 0.8.3 league-rewards.json, guaranteed once per character): { text, reward }
 * or undefined. names: as parseRewards plus { label } for the line's text.
 */
export function leagueOf(list, area, names) {
  if (!area || !list?.length) return undefined;
  const r = list.find((x) => x.areas?.includes(area));
  if (!r) return undefined;
  const text = names.label;
  if (r.items) return { text, reward: parseRewards(r.items, false, names) };
  if (!r.generic) return undefined;
  const icon = REWARD_ICONS.find(([re]) => re.test(r.generic.en))?.[1] ?? 'relic';
  return { text, reward: [{ icon, label: names.pt ? r.generic.pt : r.generic.en, title: r.generic.en }] };
}

/** The step's own area plus side areas only reachable through its optionals (Mud Burrow). areaName(id) for the side label. */
export function leagueLinesOf(list, step, names, areaName) {
  const own = leagueOf(list, step.area, names);
  const side = (step.optionals ?? []).flatMap((o) => {
    const area = typeof o === 'string' ? undefined : o.area;
    const info = area && area !== step.area ? leagueOf(list, area, names) : undefined;
    return info ? [{ ...info, text: `${info.text} (${areaName(area)})` }] : [];
  });
  return own ? [own, ...side] : side;
}

// ---------------------------------------------------------------- timer (GdE TimerService)

/**
 * Converts a run saved with the interludes (GdE 0.7.0 migrateRun): only acts 1–4 are kept. A run that was already
 * past act 4 is done.
 */
export function migrateRun(r, currentAct = 1) {
  if (!r || r.lastAct || r.acts?.length !== LEGACY_SLOTS) return { run: r, currentAct };
  const acts = [...r.acts.slice(0, LEGACY_LAST_ACT), ...Array(TIMER_ACTS - LEGACY_LAST_ACT).fill(0)];
  const pastLast = currentAct > LEGACY_LAST_ACT;
  return { run: { ...r, acts, lastAct: LEGACY_LAST_ACT, finished: r.finished || pastLast }, currentAct: Math.min(currentAct, LEGACY_LAST_ACT) };
}
/** Migrates the saved timer and history in place; true when something changed (then save it). */
export function migrateTimer(st) {
  const before = st.timer?.run;
  const cur = before ? migrateRun(before, st.timer.currentAct || 1) : { run: null, currentAct: st.timer?.currentAct || 1 };
  let changed = cur.run !== before;
  const history = (st.history ?? []).map((r) => { const m = migrateRun(r).run; if (m !== r) changed = true; return m; });
  // A run that was in an interlude when the app updated is a finished campaign now: it goes into the records too.
  const ended = cur.run && cur.run.finished && before && !before.finished ? cur.run : null;
  st.history = ended && !history.some((r) => r.id === ended.id) ? [ended, ...history].slice(0, 50) : history;
  st.timer = { ...(st.timer ?? {}), run: cur.run, currentAct: cur.currentAct };
  return changed;
}

export const newRun = () => ({ id: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, startedAt: new Date().toISOString(), acts: Array(TIMER_ACTS).fill(0), finished: false });

/** Why the timer is not counting now ('' = counting). ctx: { manual, atLogin, areaId, env: { available, poeFocused, idleSec } } */
export function pauseReason(t, ctx) {
  if (!t.enabled) return 'off';
  if (ctx.manual) return 'manual';
  if (ctx.atLogin) return 'login';
  if (t.pauseInHideout && isHideout(ctx.areaId)) return 'hideout';
  if (t.pauseOnFocusLoss && ctx.env?.available && !ctx.env.poeFocused) return 'focus';
  if (t.pauseAfk && (ctx.env?.idleSec ?? 0) >= t.afkSeconds) return 'afk';
  return '';
}
export function timerStatus(run, reason) {
  if (!run) return 'idle';
  if (run.finished) return 'finished';
  return reason ? 'paused' : 'running';
}
export const totalSeconds = (run) => (run?.acts ?? []).reduce((a, b) => a + b, 0);
export const actSeconds = (run, act, lastAct = TIMER_ACTS) => (!run ? 0 : run.finished ? run.acts[(run.lastAct ?? lastAct) - 1] ?? 0 : run.acts[act - 1] ?? 0);

/**
 * Timer state after entering an area (GdE 0.7.0 onArea): { start: true } on a fresh run in g1_1, the next act's split,
 * or the end of the campaign past its last act. One act at a time: a bigger jump is most likely another character.
 */
export function timerOnArea(tm, t, areaId, areas, lastAct = TIMER_ACTS) {
  if (t.enabled && t.autoStart && areaId === 'g1_1' && (!tm.run || tm.run.finished)) return { ...tm, start: true };
  if (!tm.run || tm.run.finished) return tm;
  const act = actOf(areas, areaId);
  if (!act) return tm;
  if (act >= ENDGAME_ACT || act > lastAct) {
    // only a run that got to the last act: another character standing there does not finish the campaign
    if (tm.currentAct < lastAct) return tm;
    const done = { ...tm.run, finished: true, lastAct: Math.max(tm.run.lastAct ?? lastAct, tm.currentAct) };
    return { ...tm, run: done, history: [done, ...tm.history.filter((x) => x.id !== done.id)].slice(0, 50), split: true };
  }
  if (act === tm.currentAct + 1) return { ...tm, currentAct: act, split: true };
  return tm;
}

/**
 * A character levelled up (GdE 0.6.6 TimerService.onLevel): the run remembers its character (from level 3, or the
 * level-up that comes first); a different character at level 1–2 in Act 1 means a new run. A young run (under
 * 20 min, under 20 min counted) just takes the new character; an older one goes to the history and a new run starts
 * with the minutes since the character entered the first area (up to 10). Returns { tm, archived } or null (no change).
 */
export function timerOnLevel(tm, character, level, act, nowMs, firstAreaAt, lastAct = TIMER_ACTS) {
  const r = tm.run;
  if (!r || r.finished || !character) return null;
  const startedAtMs = new Date(r.startedAt).getTime();
  const decision = restartDecision({ owner: r.character, character, level, inFirstAct: (act ?? 1) <= 1, startedAtMs, nowMs, totalSeconds: totalSeconds(r), currentAct: tm.currentAct, firstAreaAt });
  if (decision === 'adopt') return { tm: { ...tm, run: { ...r, character } } };
  if (decision === 'restart') {
    const archived = totalSeconds(r) > 0 ? r : null;
    const history = archived ? [r, ...tm.history.filter((x) => x.id !== r.id)].slice(0, 50) : tm.history;
    const run = { ...newRun(), character };
    run.acts[0] = seedSeconds(firstAreaAt, startedAtMs, nowMs);
    return { tm: { ...tm, run, history, currentAct: 1, manualPause: false }, archived };
  }
  if (r.character !== character) return null;
  // the run owner levelling up in a later act confirms a jump that timerOnArea does not accept on its own (GdE 0.7.0)
  return (act ?? 0) <= lastAct && (act ?? 0) > tm.currentAct ? { tm: { ...tm, currentAct: act }, split: true } : null;
}

// When a level-up means a new character, so the campaign run starts over (GdE 0.8.4 timer-reset.ts).
const YOUNG_RUN_MS = 20 * 60_000;
const YOUNG_RUN_S = 1200;
// the first area entered this long after the run began belongs to another character
const REENTRY_MS = 60_000;
// level 2 comes in the first minutes; reaching it again after this much play is a recreated character
export const LEVEL2_LATE_S = 600;
const MAX_SEED_S = 600;

/**
 * 'restart' (a new run for this character), 'adopt' (the run takes this character) or 'keep'. A character recreated
 * with the same name restarts too. firstAreaAt: last time the first area was entered from outside Act 1 (0 = unknown).
 */
export function restartDecision(i) {
  const young = i.nowMs - i.startedAtMs < YOUNG_RUN_MS && i.totalSeconds < YOUNG_RUN_S;
  const restartedArea = i.firstAreaAt > i.startedAtMs + REENTRY_MS;
  if (i.owner === i.character) {
    const late = i.totalSeconds >= LEVEL2_LATE_S;
    return i.level <= 2 && i.inFirstAct && (!young || restartedArea || late || i.currentAct > 1) ? 'restart' : 'keep';
  }
  if (!i.owner && i.level > 2) return 'adopt';
  if (i.level > 2 || !i.inFirstAct) return 'keep';
  return young && !restartedArea ? 'adopt' : 'restart';
}

/** Time already played by the new character, counted only from a first-area entry made after the old run began. */
export function seedSeconds(firstAreaAt, startedAtMs, nowMs) {
  return firstAreaAt > startedAtMs ? Math.min(MAX_SEED_S, Math.max(0, (nowMs - firstAreaAt) / 1000)) : 0;
}

/** One more death in the current run (GdE 0.8.4: deaths of the run in Performance). */
export function timerOnDeath(run) {
  return !run || run.finished ? run : { ...run, deaths: (run.deaths ?? 0) + 1 };
}

// Whose level-up the app follows when no character is set (GdE 0.8.4 character-pick.ts). After the character
// selection screen a party member often levels first; two level-ups in a row of the same name confirm a real switch.
export const SWITCH_AFTER_LOGIN = 2;
/** s: { current, seeded, configured, afterLogin, timesSinceLogin }; ev: { character, level, initial } */
export function acceptLevel(s, ev) {
  if (s.configured || s.seeded || !s.current || ev.initial) return true;
  if (ev.character === s.current) return true;
  return ev.level <= 2 || (s.afterLogin && s.timesSinceLogin >= SWITCH_AFTER_LOGIN);
}

/** CSV with one row per run (the current one included), ';' separated for Excel in pt-BR. */
export function timerCsv(history, run, actLabel, loc, yes, no) {
  const header = ['Data', ...Array.from({ length: TIMER_ACTS }, (_, i) => actLabel(i + 1)), 'Total', 'Concluída'];
  const runs = [...history];
  if (run && !runs.some((r) => r.id === run.id)) runs.unshift(run);
  const rows = runs.map((r) => [new Date(r.startedAt).toLocaleString(loc), ...r.acts.map((s) => (s > 0 ? formatSeconds(s) : '')), formatSeconds(totalSeconds(r)), r.finished ? yes : no]);
  return [header, ...rows].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

/** Best finished run (smallest total). */
export const bestRun = (history) => history.filter((r) => r.finished).reduce((a, b) => (!a || totalSeconds(b) < totalSeconds(a) ? b : a), null);

// ---------------------------------------------------------------- permanent bonuses + performance (pages/campaign)

export const BONUS_CATS = ['passive', 'spirit', 'resist', 'vitals', 'choice', 'other'];

/** Index (in the whole guide) where a bonus is earned: the first step of its area in the act, or the act's end. */
export function bonusPos(all, b) {
  if (b.atEnd) { for (let i = all.length - 1; i >= 0; i--) if (all[i].act === b.act) return i; }
  const i = all.findIndex((s) => s.act === b.act && (s.area === b.area || s.target === b.area));
  if (i >= 0) return i;
  for (let k = all.length - 1; k >= 0; k--) if (all[k].act === b.act) return k;
  return 0;
}
export function permanent(all, bonuses, curId) {
  const curPos = curId ? all.findIndex((s) => s.id === curId) : -1;
  const groups = Object.fromEntries(BONUS_CATS.map((c) => [c, []]));
  for (const b of bonuses) { const p = bonusPos(all, b); groups[b.cat]?.push({ b, done: p < curPos, stepId: all[p]?.id ?? '' }); }
  const total = BONUS_CATS.reduce((n, c) => n + groups[c].length, 0);
  const got = BONUS_CATS.reduce((n, c) => n + groups[c].filter((x) => x.done).length, 0);
  const points = (c) => ({ got: groups[c].filter((x) => x.done).reduce((n, x) => n + (x.b.value ?? 0), 0), total: groups[c].reduce((n, x) => n + (x.b.value ?? 0), 0) });
  return { groups, total, got, passive: points('passive'), spirit: points('spirit') };
}

// ---------------------------------------------------------------- Rewards view (GdE 0.6.6 rewards.service.ts, reward-search.ts,
// campaign-rewards.component.ts): one line per permanent reward in guide order, nothing marked by hand.

/**
 * Step that shows each permanent bonus: the one in its area; otherwise the one that has the area as an optional, or
 * leads to it. Bonuses without any of these (or `atEnd`) stay on the last step of the act. `doneId` is the step that has
 * to be left behind to count it as collected: for optional areas it is the last one of the act (the player may skip them).
 */
export function bonusSteps(all, bonuses) {
  return bonuses.map((b) => {
    const act = all.filter((s) => s.act === b.act);
    const last = act[act.length - 1];
    const own = b.atEnd ? undefined : act.find((s) => s.area === b.area);
    const side = b.atEnd || own ? undefined : act.find((s) => s.optionals?.some((o) => typeof o !== 'string' && o.area === b.area));
    const found = own ?? side ?? (b.atEnd ? undefined : act.find((s) => s.target === b.area));
    const stepId = (found ?? last)?.id ?? '';
    return { b, stepId, doneId: side ? (last?.id ?? '') : stepId };
  });
}

/** Permanent bonuses shown on a step (progress view and HUD). */
export const bonusesOfStep = (steps, stepId) => steps.filter((x) => x.stepId === stepId).map((x) => x.b);

export const kindOf = (b) => (b.cat !== 'vitals' ? b.cat : /mana/i.test(b.title) ? 'mana' : 'life');

/** Reward rows in guide order: `behind` = the guide went past it (the player should have it), `now` = on this step. */
export function rewardRows(all, bonuses, curId, finished) {
  const curPos = curId ? all.findIndex((s) => s.id === curId) : -1;
  return bonusSteps(all, bonuses).map(({ b, stepId, doneId }, key) => {
    const pos = all.findIndex((s) => s.id === stepId);
    const donePos = all.findIndex((s) => s.id === doneId);
    const behind = donePos >= 0 && (donePos < curPos || !!finished);
    return { key, b, kind: kindOf(b), stepId, pos, behind, now: !behind && stepId === curId };
  }).sort((a, b) => a.pos - b.pos || a.key - b.key);
}

/** Totals of the rows: rewards collected, and passive / spirit points. */
export function rewardTotals(rows) {
  const got = rows.filter((r) => r.behind).length;
  const sum = (kind) => {
    const of = rows.filter((r) => r.kind === kind);
    const value = (list) => list.reduce((n, r) => n + (r.b.value ?? 0), 0);
    return { got: value(of.filter((r) => r.behind)), total: value(of) };
  };
  return { got, total: rows.length, pct: rows.length ? Math.round((got / rows.length) * 100) : 0, passive: sum('passive'), spirit: sum('spirit') };
}

const plainText = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Words that find a whole type of reward in either language, whatever the game language (never shown). */
export const KIND_WORDS = {
  passive: 'pontos passivos passive points', spirit: 'espirito spirit', resist: 'resistencia resistance',
  life: 'vida life', mana: 'mana', choice: 'bonus escolha choice', other: 'outros other',
};
/** "act 3", "ato 3": filters by act number, 1 to 6 (a lone digit would also match "+2", "30%"...). */
const ACT_RE = /\b(?:ato|act)\s*([1-6])\b/;

/** Search of the permanent rewards: every word typed must appear, ignoring case and accents. */
export function rewardMatcher(query) {
  let rest = plainText(query);
  const act = ACT_RE.exec(rest);
  const acts = act ? [Number(act[1])] : null;
  rest = rest.replace(act?.[0] ?? '', ' ');
  // a lone "int" is Intelligence: as a loose substring it would also match "points" and "interact"
  const words = rest.split(/\s+/).filter(Boolean).map((w) => (w === 'int' ? 'intelligence' : w));
  return (itemAct, texts) => {
    if (acts && !acts.includes(itemAct)) return false;
    const all = plainText(texts.filter(Boolean).join(' '));
    return words.every((w) => all.includes(w));
  };
}

/** Acts with at least one row that passes the filters (act 0 = all); counters are of the whole act. */
export function rewardGroups(rows, { act = 0, status = 'all', query = '' }, textsOf) {
  const match = query.trim() ? rewardMatcher(query.trim()) : null;
  const shown = rows.filter((r) => {
    if (act && r.b.act !== act) return false;
    if (status !== 'all' && r.behind !== (status === 'behind')) return false;
    return !match || match(r.b.act, textsOf(r));
  });
  return [...new Set(shown.map((r) => r.b.act))].map((a) => {
    const whole = rows.filter((r) => r.b.act === a);
    return { act: a, rows: shown.filter((r) => r.b.act === a), got: whole.filter((r) => r.behind).length, total: whole.length };
  });
}

/** Progress and time per act against the best run. */
/**
 * Markdown summary of the run, ready to paste on Discord (GdE 0.8.4 progress-export.ts). d: { character, className,
 * level, area, finished, totalTime, deaths, stepsDone, stepsTotal, acts: [{ label, done, total, time, recTime, diff }],
 * bonuses: [{ title, where, done }] }; t(key, params) translates.
 */
export function campaignMarkdown(d, t) {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '—';
  const progress = (done, total) => `${done}/${total} (${total > 0 ? Math.round((done / total) * 100) : 0}%)`;
  const row = (...cols) => `| ${cols.map(cell).join(' | ')} |`;
  const info = [
    row(t('timer.md.character'), d.className ? `${d.character || '—'} (${d.className})` : d.character),
    ...(d.level != null ? [row(t('timer.md.level'), d.level)] : []),
    row(t('timer.md.area'), d.area),
    row(t('camp.col.progress'), progress(d.stepsDone, d.stepsTotal)),
    row(t('camp.totalTime'), d.totalTime),
    row(t('timer.md.deaths'), d.deaths),
    row(t('timer.md.status'), t(d.finished ? 'timer.finished' : 'timer.md.ongoing')),
  ];
  const done = d.bonuses.filter((b) => b.done).length;
  return [
    `# ${t('timer.md.title')}`, '',
    row(t('timer.md.field'), t('timer.md.value')), '| --- | --- |', ...info, '',
    `## ${t('timer.md.acts')}`, '',
    row(t('camp.col.act'), t('camp.col.progress'), t('camp.col.current'), t('camp.col.record'), t('camp.col.diff')), '| --- | --- | --- | --- | --- |',
    ...d.acts.map((a) => row(a.label, progress(a.done, a.total), a.time, a.recTime, a.diff)), '',
    `## ${t('timer.md.bonuses', { done, total: d.bonuses.length })}`, '',
    ...(d.bonuses.length ? d.bonuses.map((b) => `- [${b.done ? 'x' : ' '}] ${b.title}${b.where ? ` (${b.where})` : ''}`) : [`_${t('timer.md.noBonuses')}_`]), '',
  ].join('\n');
}

export function perfRows(steps, curIndex, acts, currentAct, run, best) {
  return acts.map((act) => {
    const list = steps.filter((s) => s.act === act);
    const done = list.filter((s) => steps.indexOf(s) < curIndex).length;
    const secs = act <= TIMER_ACTS ? run?.acts[act - 1] ?? 0 : 0;
    const rec = act <= TIMER_ACTS ? best?.acts[act - 1] ?? 0 : 0;
    return {
      act, total: list.length, done, pct: list.length ? (done / list.length) * 100 : 0, current: currentAct === act,
      secs, time: secs > 0 ? formatSeconds(secs) : '—', rec, recTime: rec > 0 ? formatSeconds(rec) : '—',
      diff: secs > 0 && rec > 0 ? signed(secs - rec) : '—', diffNeg: secs > 0 && rec > 0 && secs < rec, diffPos: secs > 0 && rec > 0 && secs > rec,
    };
  });
}

/** HUD title: the boss / target name highlighted, like Exile-UI ("Derrote X", "Atravesse X"...). */
export function titleParts(title) {
  const m = /^(Derrote|Abra o portão e derrote|Complete os rituais e derrote|Atravesse|Viaje para|Navegue para|Siga para|Entre n[oa]s?|Suba até|Conclua)\s+(.+?)(\s+(?:e |em |até ).*)?$/.exec(title);
  return m ? { pre: m[1] + ' ', hl: m[2], post: m[3] ?? '' } : { pre: title, hl: '', post: '' };
}
