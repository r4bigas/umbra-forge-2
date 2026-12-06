// Planner tabs torn off into their own window, after PoB Redux's tab windows (MIT).
// Every window runs this same page on the one PoB engine; a torn-off window (forge/index.html#tab=<view>) shows only
// its tab. The main window keeps the tree, the saved build, hotkeys and the game integration. After an edit the
// window that made it tells the others, which redraw from the engine: Tauri events in the app, a BroadcastChannel in
// the browser dev server (where a torn-off tab is a browser popup).
import { native } from './native.js';

const TAURI = window.__TAURI__;
/** Tabs that can open in their own window; app/src-tauri/src/native/app.rs TAB_VIEWS has the same list. */
export const TAB_VIEWS = ['skills', 'items', 'calcs', 'optimize', 'config', 'notes', 'party', 'compare'];
const asked = location.hash.match(/^#tab=([a-z]+)$/)?.[1];
/** The tab this window shows on its own, or null in the main window. */
export const popView = TAB_VIEWS.includes(asked) ? asked : null;
const me = popView ? 'tab-' + popView : 'main';

let channel = null;
const bc = () => (channel ||= new BroadcastChannel('umbra-forge-sync'));

/** Tells the other windows: { type: 'edited', kind } after a build change, { type: 'goto', view } from a torn-off tab. */
export function broadcast(msg) {
  const m = { ...msg, from: me };
  if (TAURI?.event) TAURI.event.emit('umbra:sync', m).catch(() => {});
  else bc().postMessage(m);
}

/** fn(msg) for every message another window sends. */
export function onBroadcast(fn) {
  const take = (m) => { if (m && m.from !== me) fn(m); };
  if (TAURI?.event) TAURI.event.listen('umbra:sync', (e) => take(e.payload));
  else bc().addEventListener('message', (e) => take(e.data));
}

/** Opens (or brings forward) the window of one tab. */
export async function openTabWindow(view) {
  if (!TAB_VIEWS.includes(view)) return false;
  if (native.full()) { await native.call('tab_window', { view }); return true; }
  const url = new URL(location.href);
  url.hash = 'tab=' + view;
  return !!window.open(url.href, 'umbra-tab-' + view, 'popup,width=1100,height=760');
}

/** A torn-off tab sends the player to another tab: the main window switches to it and comes forward. */
export function gotoMain(view) {
  broadcast({ type: 'goto', view });
  if (native.full()) native.call('window_focus', {}).catch(() => {});
}
