// Overlay window page (overlay.html#<kind>). The app creates one window per kind (native/app.rs OVERLAYS); this page
// loads js/overlay/<kind>.js and hands it the payloads the main window sends (native.call('overlay_send')).
// Clicks pass through the window except over [data-hit] elements: their rects are reported to the app, which frees
// the mouse only over them (GdE HUD hit test). A [data-drag] element moves the window; the app saves the position.
// Renderer module API: export function mount(root, { send, t }) -> { update(payload) }.
import { native } from './native.js';
import { t, setLang, getLang, LANGS, applyI18n } from './i18n.js';

const kind = location.hash.slice(1) || 'probe';
const root = document.getElementById('ov');
document.body.dataset.kind = kind;

// the language follows the main window (same localStorage); a change there fires 'storage' here
addEventListener('storage', (e) => { if (e.key === 'umbra-forge:lang' && LANGS.includes(e.newValue) && e.newValue !== getLang()) setLang(e.newValue); });

let last = '';
function reportRects() {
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
const mod = await import(`./overlay/${kind}.js`).catch((e) => { console.error('overlay', kind, e); return null; });
if (mod) view = mod.mount(root, { send, t, kind, native });
applyI18n();
native.on('native:overlay', (p) => view?.update(p));
// a payload sent while this page was still loading: ask for the last one
native.call('overlay_last', { kind }).then((p) => { if (p) view?.update(p); }).catch(() => {});
reportRects();
