// Campaign HUD overlay, ported from Guia do Exilado (MIT: hud/hud.component.*; the horizontal bar from GdE 0.8.0
// leveling/hud-bar.component). Keeps no state: shows the snapshot
// the main window sends (campaign.js snapshot()) and sends back prev / next / openRoute / close. Only the buttons and
// the drag handle take the mouse ([data-hit]); the rest lets clicks through to the game.
import { gi } from '../gde/icons.js';
import { guideText, rewardLine } from '../gde/game-icons.js';
import { titleParts } from '../gde/campaign-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ICONS = '../assets/gde/icons/';
const kindIcon = (k) => (k === 'boss' ? 'skull' : k === 'travel' ? 'route' : k === 'optional' ? 'plus' : 'diamond');
const G = (text, size) => guideText(text, size, ICONS);

export function mount(root, { t, send }) {
  document.body.classList.add('hud-mode');
  let snap = null;
  const grip = () => `<span class="hud-grip" data-drag data-hit title="${esc(t('hud.drag'))}"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">${[2, 6, 10].flatMap((y) => [2, 6, 10].map((x) => `<circle cx="${x}" cy="${y}" r="1.1"/>`)).join('')}</svg></span>
      <button type="button" class="hud-close" data-hit data-cmd="close" title="${esc(t('common.close'))}" aria-label="${esc(t('common.close'))}">×</button>`;
  // one wide, short strip: place | objective and what goes with it | timer, level and navigation
  const bar = (s) => {
    const tp = titleParts(s.stepTitle);
    const paused = s.timer.state !== 'running' ? ' paused' : '';
    return `<div class="hud bar" style="opacity:${s.opacity ?? 0.94}">${grip()}
      <div class="hb-where"><span class="act">${esc(s.actLabel)}</span><span class="area">${esc(s.areaName)}</span></div>
      <div class="hb-body">
        <div class="hb-row main"><span class="hb-it obj">${gi(kindIcon(s.stepKind), 20, 2)}${s.optionalFocus ? `<span class="opt-tag">(${esc(t('hud.optional'))})</span>` : ''}<span class="title">${G(tp.pre, 21)}${tp.hl ? `<em>${G(tp.hl, 21)}</em>` : ''}${G(tp.post, 21)}</span></span>
          ${(s.bonuses ?? []).slice(0, 2).map((b) => `<span class="hb-it bonus">${gi('gift', 18, 2.2)}<span>${esc(b.where ? b.title + ' · ' + b.where : b.title)}</span></span>`).join('')}</div>
        <div class="hb-row sub">${s.rewards.slice(0, 2).map((r) => `<span class="hb-it rw">${rewardLine(r.from, r.items, 17, false, ICONS)}</span>`).join('')}${s.optionals.slice(0, s.optionals[0]?.league ? 4 : 3).map((o) => `<span class="hb-it opt">${gi('plus', 16, 2.2)}<span class="txt">${esc(o.text)}</span>${o.reward.length ? rewardLine('', o.reward, 16, !o.league, ICONS) : ''}</span>`).join('')}${s.destination ? `<span class="hb-it dest">${gi('pin', 17, 2)}<span class="muted">${esc(t('hud.destination'))} ·</span><span class="dest-name">${esc(s.destination)}</span></span>` : ''}${s.vendorTip ? `<span class="hb-it vendor">${gi('bag', 17, 1.8)}<span>${esc(t('hud.vendorTip', { n: s.vendorTip.count }))}</span></span>` : ''}</div>
      </div>
      <div class="hb-side">
        ${s.timer.enabled ? `<div class="hb-timer${paused}" title="${esc(s.timer.reason)}">${gi('timer', 17, 2)}<strong>${esc(s.timer.total)}</strong><span class="muted">· ${esc(t('timer.act'))}</span><strong>${esc(s.timer.act)}</strong></div>` : ''}
        <div class="hb-nav">
          <button type="button" class="hud-chev" data-hit data-cmd="prev" ${s.hasPrev ? '' : 'disabled'} aria-label="${esc(t('campaign.back'))}">${gi('chevronLeft', 18, 2.2)}</button>
          ${s.level.char ? `<span class="lvl-${s.level.state}" title="${s.level.recommended ? esc(t('level.recommended') + ': ' + s.level.recommended) : ''}">${esc(t('level.char'))} ${s.level.char}${s.level.diff ? ` <strong>(${esc(s.level.diff)})</strong>` : ''}</span>` : ''}
          <button type="button" class="hud-chev" data-hit data-cmd="next" ${s.hasNext ? '' : 'disabled'} aria-label="${esc(t('campaign.next'))}">${gi('chevronRight', 18, 2.2)}</button>
          <button type="button" class="f-item route" data-hit data-cmd="openRoute">${gi('map', 17, 2)}<span>${esc(t('hud.viewRoute'))}</span></button>
        </div>
      </div>
    </div>`;
  };
  const draw = () => {
    const s = snap;
    if (s?.layout === 'bar') { root.innerHTML = bar(s); return; }
    const tp = s ? titleParts(s.stepTitle) : null;
    root.innerHTML = `<div class="hud" style="opacity:${s?.opacity ?? 0.94}">
      ${grip()}
      ${s ? `<div class="hud-where">${esc(s.actLabel)} · ${esc(s.areaName)}</div>
      <div class="hud-main">
        <button type="button" class="hud-chev" data-hit data-cmd="prev" ${s.hasPrev ? '' : 'disabled'} aria-label="${esc(t('campaign.back'))}">${gi('chevronLeft', 20, 2.2)}</button>
        <div class="hud-info">
          <div class="hud-line obj">${gi(kindIcon(s.stepKind), 21, 2)}${s.optionalFocus ? `<span class="opt-tag">(${esc(t('hud.optional'))})</span>` : ''}
            <span class="title">${G(tp.pre, 23)}${tp.hl ? `<em>${G(tp.hl, 23)}</em>` : ''}${G(tp.post, 23)}</span></div>
          ${(s.bonuses ?? []).slice(0, 2).map((b) => `<div class="hud-line bonus">${gi('gift', 19, 2.2)}<span class="bonus-text">${esc(b.where ? b.title + ' · ' + b.where : b.title)}</span></div>`).join('')}
          ${s.rewards.slice(0, 2).map((r) => `<div class="hud-line rw">${rewardLine(r.from, r.items, 20, false, ICONS)}</div>`).join('')}
          ${s.optionals.slice(0, s.optionals[0]?.league ? 3 : 2).map((o) => `<div class="hud-line opt">${gi('plus', 19, 2.2)}<span class="opt-tag">(${esc(t('hud.optional'))})</span><span class="opt-text">${esc(o.text)}</span>${o.reward.length ? rewardLine('', o.reward, 19, true, ICONS) : ''}</div>`).join('')}
          ${s.destination ? `<div class="hud-line dest">${gi('pin', 21, 2)}<span class="muted">${esc(t('hud.destination'))} ·</span><span class="dest-name">${esc(s.destination)}</span></div>` : ''}
        </div>
        <button type="button" class="hud-chev" data-hit data-cmd="next" ${s.hasNext ? '' : 'disabled'} aria-label="${esc(t('campaign.next'))}">${gi('chevronRight', 20, 2.2)}</button>
      </div>
      ${s.vendorTip ? `<div class="hud-vendor">${gi('bag', 22, 1.8)}<div><strong>${esc(t('campaign.vendorTitle'))}</strong><span>${esc(t('hud.vendorTip', { n: s.vendorTip.count }))}</span></div></div>` : ''}
      <div class="hud-foot">
        ${s.timer.enabled ? `<span class="f-item${s.timer.state !== 'running' ? ' paused' : ''}" title="${esc(s.timer.reason)}">${gi('timer', 19, 2)}<strong>${esc(s.timer.total)}</strong></span><span class="vsep"></span>
          <span class="f-item${s.timer.state !== 'running' ? ' paused' : ''}"><span class="muted">${esc(t('timer.act'))}</span><strong>${esc(s.timer.act)}</strong></span><span class="vsep"></span>` : ''}
        ${s.level.char ? `<span class="f-item lvl-${s.level.state}" title="${s.level.recommended ? esc(t('level.recommended') + ': ' + s.level.recommended) : ''}">${esc(t('level.char'))} ${s.level.char}${s.level.diff ? ` <strong>(${esc(s.level.diff)})</strong>` : ''}</span><span class="vsep"></span>` : ''}
        <button type="button" class="f-item route" data-hit data-cmd="openRoute">${gi('map', 19, 2)}<span>${esc(t('hud.viewRoute'))}</span></button>
      </div>` : `<div class="hud-waiting">${esc(t('cmp.x.hudWaiting'))}</div>`}
    </div>`;
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b && !b.disabled) send({ type: b.dataset.cmd });
  });
  draw();
  send({ type: 'ready' });
  return { update(p) { snap = p; draw(); } };
}
