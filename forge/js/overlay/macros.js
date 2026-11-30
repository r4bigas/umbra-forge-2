// Chat macro menu over the game (overlay.html#macros), ported from Guia do Exilado (MIT: macros/macro-menu.component).
// Opened by the macro hotkey next to the mouse; 1–9 or a click picks, Esc closes (keys come from native/popups.rs).
// One pick = one chat message (native chat_send: Enter, Ctrl+V, Enter).
import { gi } from '../gde/icons.js';
import { getMacros, macroIcon } from '../gde/macros-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function mount(root, { t, native }) {
  document.body.classList.add('menu-mode');
  let items = [];
  let sel = 0;
  const draw = () => {
    root.innerHTML = `<div class="ov-menu" data-hit><div class="om-head">${gi('chat', 17, 2)}<span class="t">${esc(t('macros.menuTitle'))}</span></div>
      <div class="om-rows">${items.map((m, i) => `<button type="button" class="om-row${sel === i ? ' on' : ''}" data-i="${i}"><span class="num">${i + 1}</span>${gi(macroIcon(m), 20, 1.8)}<span class="name">${esc(m.label || m.command)}</span><span class="right">${esc(m.command)}</span></button>`).join('')
        || `<div class="om-empty">${esc(t('macros.empty'))}</div>`}</div>
      <div class="om-foot"><span>${esc(t('macros.hintSelect'))}</span><span>${esc(t('macros.hintClose'))}</span></div></div>`;
  };
  const run = async (i) => {
    const m = items[i];
    if (!m) return;
    await native.call('menu_close').catch(() => {});
    native.call('chat_send', { text: m.command }).catch(() => {});
  };
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) run(Number(b.dataset.i)); });
  root.addEventListener('mouseover', (e) => { const b = e.target.closest('[data-i]'); if (b && Number(b.dataset.i) !== sel) { sel = Number(b.dataset.i); draw(); } });
  draw();
  return {
    update(p) {
      if (p?.type === 'open') { items = getMacros(); sel = 0; draw(); }
      else if (p?.type === 'key' && /^[1-9]$/.test(p.key)) run(Number(p.key) - 1);
    },
  };
}
