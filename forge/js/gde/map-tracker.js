// Map runs from Client.txt, ported from Guia do Exilado (MIT: core/map-tracker.service.ts). Starts with the app
// (main.js) and keeps the run history of the Mapas tab's Atlas view: each map entered ("Generating level ..."), the
// time spent in that instance (portals back into the same seed continue the run) and the deaths in it. Only the text
// the game writes to its own log; nothing from the screen or the game process. Kept in localStorage
// (gde.maptracker.v1, same key and shape as GdE), on this computer only.
import { native } from '../native.js';
import { load, save } from './store.js';

const KEY = 'maptracker.v1';
const MAX_RUNS = 2000;

let maps = [];
let byId = new Map();
let runs = load(KEY, []).filter((r) => r && typeof r.mapId === 'string' && Number.isFinite(r.secs));
let current = null; // map the player is in now
let open = null; // { run, since }
let character = null;
const subs = new Set();
const notify = () => { for (const fn of subs) { try { fn(); } catch (e) { console.error(e); } } };
const persist = () => save(KEY, runs.slice(-MAX_RUNS));

/** "MapAugury" -> "augury"; the boss-only variant ("_NoBoss") counts as the same map. Hideouts are not maps. */
export function mapKey(areaId) {
  const id = String(areaId || '').toLowerCase();
  if (!id.startsWith('map') || id.startsWith('maphideout')) return null;
  return id.slice(3).replace(/_noboss$/, '');
}

function closeOpen(now) {
  if (!open) return;
  const add = Math.round((now - open.since) / 1000);
  open.run.secs += Math.max(0, add);
  open = null;
}

/** Client.txt area event (live only: the replayed state at start is not a new run). */
export function onArea(areaId, level, seed, now = Date.now()) {
  closeOpen(now);
  const key = mapKey(areaId);
  current = (key && byId.get(key)) || null;
  if (current) {
    const last = runs[runs.length - 1];
    if (last && seed && last.seed === seed && last.mapId === current.id) open = { run: last, since: now };
    else {
      const run = { mapId: current.id, seed: seed || null, level: Number(level) || 0, at: now, secs: 0, deaths: 0 };
      runs.push(run);
      open = { run, since: now };
    }
  }
  persist();
  notify();
}
export function onDeath() {
  if (!open) return;
  open.run.deaths += 1;
  persist();
  notify();
}

/** Stats of one map, only runs at area level >= minLevel (GdE statsOf). The open run counts its time so far. */
export function statsOf(mapId, minLevel = 0, now = Date.now()) {
  const rs = runsOf(mapId, now).filter((r) => r.level >= minLevel && r.secs > 0);
  if (!rs.length) return { runs: 0, avgSecs: 0, bestSecs: 0, deathRuns: 0, deaths: 0 };
  const total = rs.reduce((a, r) => a + r.secs, 0);
  return { runs: rs.length, avgSecs: Math.round(total / rs.length), bestSecs: Math.min(...rs.map((r) => r.secs)),
    deathRuns: rs.filter((r) => r.deaths > 0).length, deaths: rs.reduce((a, r) => a + r.deaths, 0) };
}
export function runsOf(mapId, now = Date.now()) {
  return runs.filter((r) => r.mapId === mapId).map((r) => (open?.run === r ? { ...r, secs: r.secs + Math.round((now - open.since) / 1000) } : r));
}
export const hasRuns = () => runs.length > 0;
export const currentMap = () => current;
export function clear() { runs = []; open = null; persist(); notify(); }
export function onChange(fn) { subs.add(fn); return () => subs.delete(fn); }
export const atlasMaps = () => maps;

/** Atlas map list (assets/gde/atlas-maps.json); also used by the Atlas view. */
export async function loadMaps() {
  if (maps.length) return maps;
  try { maps = (await (await fetch('../assets/gde/atlas-maps.json')).json()).maps ?? []; } catch { maps = []; }
  byId = new Map(maps.map((m) => [m.id, m]));
  return maps;
}

let started = false;
export async function startMapTracker() {
  if (started || !native.available()) return;
  started = true;
  await loadMaps();
  try { character = (await native.call('config_get')).log?.character || null; } catch { /* no config yet */ }
  native.on('native:log', (ev) => {
    if (ev.initial) return;
    if (ev.type === 'area') onArea(ev.areaId, ev.areaLevel, ev.seed);
    else if (ev.type === 'death' && (!character || ev.character === character)) onDeath();
    else if (ev.type === 'status') native.call('config_get').then((c) => { character = c.log?.character || null; }).catch(() => {}); // settings saved
  });
  // the app closing in a map: the time so far is kept
  addEventListener('beforeunload', () => { if (open) { closeOpen(Date.now()); persist(); } });
}

/** For tests: reset the module state with a given atlas list. */
export function _reset(list = []) { maps = list; byId = new Map(list.map((m) => [m.id, m])); runs = []; open = null; current = null; }
