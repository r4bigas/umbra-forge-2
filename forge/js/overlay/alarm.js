// Alarm window over the game (overlay.html#alarm), ported from Guia do Exilado (MIT: widgets/alarm-widget). The main
// window owns the alarms (gde/tools.js) and sends the list; this page counts down on its own clock and sends the
// player's clicks back (pause, resume, stop, dismiss, repeat, close).
import { gi } from '../gde/icons.js';
import * as T from '../gde/tools-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function mount(root, { t, send }) {
  let alarms = [];
  const btn = (act, id, ic, title) => `<button type="button" class="ow-ic" data-act="${act}" data-id="${id}" title="${esc(title)}" aria-label="${esc(title)}">${ic}</button>`;
  const draw = () => {
    const now = Date.now();
    root.innerHTML = alarms.length ? `<div class="ov-card ow-card" data-hit>
      <div class="ow-head" data-drag title="${esc(t('widget.drag'))}">${gi('timer', 16, 1.8)}<span>${esc(t('widget.alarms'))}</span>${btn('close', '', '×', t('widget.close'))}</div>
      ${alarms.slice(0, 4).map((a) => {
        const ring = a.state === 'ringing';
        return `<div class="ow-alarm ${a.state}"><div class="ow-row"><span class="ow-name">${esc(a.label || T.clock(a.total))}</span>
          <b data-left="${a.id}">${ring ? esc(t('widget.finished')) : T.clock(T.leftOf(a, now))}</b>
          ${ring ? `${btn('repeat', a.id, gi('reset', 15), t('widget.repeat'))}${btn('dismiss', a.id, gi('check', 15, 2.2), t('widget.dismiss'))}`
            : `${a.state === 'running' ? btn('pause', a.id, gi('pause', 15), t('tools.pause')) : btn('resume', a.id, gi('play', 15), t('tools.resume'))}${btn('stop', a.id, gi('trash', 14), t('widget.stop'))}`}</div>
          <div class="ow-bar"><i data-bar="${a.id}" style="width:${T.pctOf(a, now)}%"></i></div></div>`;
      }).join('')}</div>` : '';
  };
  setInterval(() => {
    const now = Date.now();
    for (const a of alarms) {
      if (a.state !== 'running') continue;
      const l = root.querySelector(`[data-left="${a.id}"]`);
      if (l) l.textContent = T.clock(T.leftOf(a, now));
      const b = root.querySelector(`[data-bar="${a.id}"]`);
      if (b) b.style.width = `${T.pctOf(a, now)}%`;
    }
  }, 250);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b) send({ act: b.dataset.act, id: b.dataset.id || null });
  });
  return { update(p) { if (Array.isArray(p?.alarms)) { alarms = p.alarms; draw(); } } };
}
