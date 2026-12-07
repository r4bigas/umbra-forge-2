// Main-window side of the tree over the game (Alt+T, hotkey passiveTree; GdE 0.8.0). The key toggles the overlay
// window (overlay/tree.js) and sends it the open build's tree specs from the engine (api.tree_specs). Read only.
import { engine } from '../engine.js';
import { native } from '../native.js';
import { cleanSpecs } from './tree-diff-core.js';

let open = false;

async function send() {
  let payload;
  try { payload = { specs: engine ? cleanSpecs(await engine.call('tree_specs')) : [] }; } catch { payload = { specs: [], error: '' }; }
  native.call('overlay_send', { kind: 'tree', payload }).catch(() => {});
}

function sync() {
  native.call('overlay_show', { kind: 'tree', show: open }).catch(() => {});
  if (open) send();
}

export function startTreeOverlay() {
  if (!native.available()) return;
  native.useHotkeys('tree', ['passiveTree']);
  native.on('native:hotkey', (h) => { if (h?.action === 'passiveTree') { open = !open; sync(); } });
  native.on('native:overlay-msg', (m) => {
    if (m.kind !== 'tree') return;
    if (m.payload?.type === 'close') { open = false; sync(); }
  });
}

/** The build changed (tree edited, build opened): an open overlay redraws. */
export function treeOverlayChanged() { if (open) send(); }
