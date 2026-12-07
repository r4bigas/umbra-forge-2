// Overlay window page (overlay.html#<kind>). The app creates one window per kind (native/app.rs OVERLAYS); this page
// loads js/overlay/<kind>.js and hands it the payloads the main window sends (native.call('overlay_send')).
// Clicks pass through the window except over [data-hit] elements: their rects are reported to the app, which frees
// the mouse only over them (GdE HUD hit test). A [data-drag] element moves the window; the app saves the position.
// Renderer module API: export function mount(root, { send, t }) -> { update(payload) }.
// OBS mirror (overlay.html?obs=<key>#<kind>, loaded by the OBS page from native/obs.rs): no window, no clicks; the
// payloads and the few saved lists the renderers read come from the local OBS stream instead of the app.
import { native } from './native.js';
import { t, setLang, getLang, LANGS, applyI18n } from './i18n.js';

const kind = location.hash.slice(1) || 'probe';
const root = document.getElementById('ov');
document.body.dataset.kind = kind;
const OBS = new URLSearchParams(location.search).get('obs');
if (OBS) document.body.classList.add('obs');

// the language follows the main window (same localStorage); a change there fires 'storage' here
addEventListener('storage', (e) => { if (e.key === 'umbra-forge:lang' && LANGS.includes(e.newValue) && e.newValue !== getLang()) setLang(e.newValue); });

// kinds whose window the app sizes itself (stash: the game window's inside area, native/stash.rs)
const NATIVE_SIZE = ['stash'];
let last = '';
function reportRects() {
  if (OBS) return;
  const rects = [...root.querySelectorAll('[data-hit]')].map((el) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }).filter((r) => r[2] > 0 && r[3] > 0);
  const key = JSON.stringify(rects);
  if (key === last) return;
  last = key;
  native.call('overlay_rects', { kind, rects }).catch(() => {});
}
const ro = new ResizeObserver(() => {
  reportRects();
  if (OBS || NATIVE_SIZE.includes(kind)) return;
  // the window follows the card's height (the width is the kind's default, or the card's own fixed width)
  const card = root.firstElementChild;
  if (!card) return;
  const r = card.getBoundingClientRect();
  native.call('overlay_size', { kind, w: Math.ceil(r.width) + 12, h: Math.ceil(r.height) + 12 }).catch(() => {});
});
ro.observe(root);
new MutationObserver(() => { if (root.firstElementChild) ro.observe(root.firstElementChild); }).observe(root, { childList: true });
new MutationObserver(reportRects).observe(root, { subtree: true, childList: true, attributes: true });

root.addEventListener('mousedown', (e) => {
  if (e.button === 0 && e.target.closest('[data-drag]')) window.__TAURI__?.window.getCurrentWindow().startDragging();
});

// overlay -> main window ('native:overlay-msg' { kind, payload })
const send = (payload) => native.call('overlay_reply', { kind, payload }).catch(() => {});

let view = null;
// OBS: the OBS page holds the one stream (browsers allow few connections per host) and posts what this kind needs
const pending = [];
if (OBS) {
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== parent) return;
    const m = e.data || {};
    if (m.t === 'store') {
      for (const [k, v] of Object.entries(m.d || {})) {
        if (k === 'umbra-forge:lang') { if (LANGS.includes(v) && v !== getLang()) setLang(v); continue; }
        try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ }
      }
    } else if (m.t === 'ov' && m.kind === kind) { if (view) view.update(m.payload); else pending.push(m.payload); }
  });
}
const mod = await import(`./overlay/${kind}.js`).catch((e) => { console.error('overlay', kind, e); return null; });
if (mod) view = mod.mount(root, { send, t, kind, native });
applyI18n();
if (OBS) { for (const p of pending.splice(0)) view?.update(p); parent.postMessage({ t: 'ready', kind }, location.origin); }
else {
  native.on('native:overlay', (p) => view?.update(p));
  // a payload sent while this page was still loading: ask for the last one
  native.call('overlay_last', { kind }).then((p) => { if (p) view?.update(p); }).catch(() => {});
  reportRects();
}
