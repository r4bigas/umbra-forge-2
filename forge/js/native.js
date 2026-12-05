// Bridge to the game integration (app/src-tauri/src/native): Client.txt events, PoE2 focus, hotkeys, overlays.
//   native.mode         'app' (Tauri: everything), 'dev' (browser dev server on :8741: Client.txt only) or null
//   native.available()  any integration at all
//   native.full()       hotkeys, overlays and keys (app only); the UI says so when false
//   native.call(cmd, args) -> Promise<result>
//   native.on(event, fn) -> unsubscribe; events: 'native:log', 'native:env', 'native:hotkey', 'native:overlay', 'native:overlay-msg', 'native:trade-auth'
// In the dev server the same watcher runs in serve.rs and its events are polled from /native/poll.
const TAURI = window.__TAURI__;
const DEV = !TAURI && location.port === '8741';

const listeners = new Map(); // event -> Set(fn)
const unlisten = new Map(); // event -> Promise(unlisten fn) (Tauri)
const emit = (name, payload) => { for (const fn of listeners.get(name) ?? []) { try { fn(payload); } catch (e) { console.error(e); } } };

let pollId = 0;
let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  while (listeners.size) {
    try {
      const r = await (await fetch(`/native/poll?since=${pollId}`)).json();
      pollId = r.last;
      for (const ev of r.events) emit(ev.name, ev.payload);
    } catch { /* server restarting: try again */ }
    await new Promise((res) => setTimeout(res, 500));
  }
  polling = false;
}

// hotkey actions each feature handles; the app registers the union (only while PoE2 is in front)
const usedBy = new Map();

export const native = {
  /** A feature declares the hotkey actions it handles now (empty list = none). */
  useHotkeys(feature, actions) {
    usedBy.set(feature, actions);
    if (this.full()) this.call('hotkeys_use', { actions: [...new Set([...usedBy.values()].flat())] }).catch(() => {});
  },
  mode: TAURI ? 'app' : DEV ? 'dev' : null,
  available() { return this.mode !== null; },
  full() { return this.mode === 'app'; },
  async call(cmd, args = {}) {
    if (TAURI) return JSON.parse(await TAURI.core.invoke('native', { cmd, args: JSON.stringify(args) }));
    if (!DEV) throw new Error('native integration unavailable');
    const r = await fetch('/native', { method: 'POST', body: JSON.stringify({ cmd, args: JSON.stringify(args) }) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  },
  on(event, fn) {
    if (!this.mode) return () => {};
    const first = !listeners.has(event);
    if (first) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    if (TAURI && first) unlisten.set(event, TAURI.event.listen(event, (e) => emit(event, e.payload)));
    if (DEV) poll();
    return () => {
      const set = listeners.get(event);
      set?.delete(fn);
      if (set && !set.size) {
        listeners.delete(event);
        unlisten.get(event)?.then((u) => u());
        unlisten.delete(event);
      }
    };
  },
};
