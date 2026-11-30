// Pinned notes over the game (overlay.html#note), ported from Guia do Exilado (MIT: widgets/note-widget). The main
// window owns the notes (gde/tools.js Diário) and sends the pinned ones; a click on an objective or on "Soltar do
// jogo" goes back to it.
import { gi } from '../gde/icons.js';
import * as T from '../gde/tools-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function mount(root, { t, send }) {
  let notes = [];
  const draw = () => {
    root.innerHTML = notes.length ? `<div class="ov-card ow-card ow-notes" data-hit>
      <div class="ow-head" data-drag title="${esc(t('widget.drag'))}">${gi('book', 16, 1.8)}<span>${esc(t('widget.notes'))}</span></div>
      ${notes.slice(0, 3).map((n) => `<section class="ow-note">
        <div class="ow-row">${gi(n.icon || 'edit', 16, 1.6)}<span class="ow-name">${esc(T.noteTitle(n) || t('tools.untitled'))}</span>
          ${(n.tasks ?? []).length ? `<small>${T.doneOf(n)}/${n.tasks.length}</small>` : ''}
          <button type="button" class="ow-ic" data-act="unpin" data-note="${n.id}" title="${esc(t('widget.unpin'))}" aria-label="${esc(t('widget.unpin'))}">${gi('pin', 14)}</button></div>
        ${n.text.trim() && !(n.tasks ?? []).length ? `<p class="ow-text">${esc(n.text.trim().slice(0, 240))}</p>` : ''}
        <ul class="ow-tasks">${(n.tasks ?? []).slice(0, 8).map((k) => `<li><button type="button" class="${k.done ? 'done' : ''}" data-act="task" data-note="${n.id}" data-task="${k.id}">
          <span class="chk">${k.done ? gi('check', 12, 2.6) : ''}</span><span>${esc(k.text)}</span></button></li>`).join('')}</ul></section>`).join('')}</div>` : '';
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b) send({ act: b.dataset.act, note: b.dataset.note, task: b.dataset.task || null });
  });
  return { update(p) { if (Array.isArray(p?.notes)) { notes = p.notes; draw(); } } };
}
