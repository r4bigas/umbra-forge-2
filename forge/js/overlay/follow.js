// Minha build over the game (overlay.html#follow): the Alt+B card with the stage the character is in, and the short
// notice when a level-up enters a new stage. Ported from Guia do Exilado 0.8.4 (MIT: renderer/src/web/builds/follow/
// card and notice). The main window (gde/follow.js) sends the stages (follow-core.js cardPayload); this window only
// draws them and lets the player look at the other stages. Nothing is read from the game.
import { gemColor, stageProgress, noticeGroups } from '../gde/follow-core.js';
import { gameName } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SLOT_KEY = (slot) => 'follow.slot.' + slot.replace(/\d$/, '');
const MAX_ITEMS = 11;
const tnOf = (t) => (k, n) => t(n === 1 ? k + '.one' : k, { n });

export function mount(root, { t, send }) {
  let p = null;
  let index = -1;
  const tn = tnOf(t);

  const gem = (x, added) => `<span class="fw-gem c-${gemColor(x.color)}${x.support ? ' sup' : ''}${added.has(x.name) ? ' new' : ''}">${esc(gameName(x.name) || x.name)}</span>`;
  const nextStart = (i) => {
    const own = p.stages[i]?.start;
    if (own == null) return null;
    let next = null;
    for (const s of p.stages) if (!s.skipped && s.start != null && s.start > own && (next == null || s.start < next)) next = s.start;
    return next;
  };

  function cardHTML() {
    const s = p.stages[index];
    const added = new Set(s.added);
    const changed = new Set(s.changed);
    const next = nextStart(index);
    const prog = index === p.current ? stageProgress(s.start, next, p.level) : null;
    const groups = s.groups.map((g) => `<li class="${g.enabled ? '' : 'off'}">${g.gems.filter((x) => !x.support).map((x) => gem(x, added)).join(' ')}
      ${g.gems.some((x) => x.support) ? `<span class="fw-sups">${g.gems.filter((x) => x.support).map((x) => gem(x, added)).join('')}</span>` : ''}</li>`).join('');
    const items = s.items.slice(0, MAX_ITEMS).map((i) => `<li class="r-${esc(i.rarity.toLowerCase())}${changed.has(i.slot) ? ' new' : ''}" title="${esc([i.base, ...i.mods].filter(Boolean).join('\n'))}">
      <small>${esc(t(SLOT_KEY(i.slot)))}</small><span>${esc(i.name || i.base)}</span></li>`).join('');
    const pts = s.points != null ? `${esc(tn('follow.tree.total', s.points))}${s.addedNodes ? ` · <b class="fw-new">+${s.addedNodes}</b> ${esc(tn('follow.tree.added', s.addedNodes))}` : ''}${s.asc ? ` · ${esc(tn('follow.tree.asc', s.asc))}` : ''}` : '';
    const where = [p.level != null ? t('follow.card.level', { n: p.level }) : '', index === p.current && next != null ? t('follow.card.next', { n: next }) : '',
      s.skipped ? t('follow.stage.skippedNote') : ''].filter(Boolean).join(' · ');
    return `<div class="ov-card fw-card" data-hit>
      <div class="ow-head" data-drag title="${esc(t('widget.drag'))}"><span>${esc(t('follow.card.title'))}${p.build.name ? ` · ${esc(p.build.name)}` : ''}</span>
        <button type="button" class="ow-ic" data-act="close" title="${esc(t('follow.close'))}" aria-label="${esc(t('follow.close'))}">×</button></div>
      <div class="fw-nav">
        <button type="button" class="ow-ic" data-act="prev" ${index > 0 ? '' : 'disabled'} aria-label="${esc(t('follow.card.prev'))}">‹</button>
        <div><strong>${esc(s.title || t('follow.stage.n', { n: index + 1 }))}</strong>
          <small>${esc(t('follow.card.of', { n: index + 1, total: p.stages.length }))}${index === p.current ? ` · ${esc(t('follow.stage.you'))}` : ''}${s.start != null ? ` · ${esc(t('follow.stage.level', { n: s.start }))}` : ''}</small></div>
        <button type="button" class="ow-ic" data-act="next" ${index < p.stages.length - 1 ? '' : 'disabled'} aria-label="${esc(t('follow.card.nextStage'))}">›</button>
      </div>
      ${where ? `<p class="fw-where">${esc(where)}</p>` : ''}
      ${prog != null ? `<div class="fw-bar"><i style="width:${Math.round(prog * 100)}%"></i></div>` : ''}
      ${groups ? `<ul class="fw-groups">${groups}</ul>` : ''}
      ${s.removed.length ? `<p class="fw-out">${esc(t('follow.gems.out'))} ${s.removed.map((n) => esc(gameName(n) || n)).join(', ')}</p>` : ''}
      ${items ? `<ul class="fw-items">${items}</ul>` : ''}
      ${pts ? `<p class="fw-tree">${pts}</p>` : ''}
    </div>`;
  }

  function noticeHTML() {
    const s = p.stages[p.notice];
    const prev = p.stages.slice(0, p.notice).reverse().find((x) => !x.skipped) ?? null;
    const list = noticeGroups(prev, s).slice(0, 5);
    return `<div class="ov-card fw-card fw-notice" data-hit>
      <div class="ow-head" data-drag><span>${esc(t('follow.notice.title'))}</span>
        <button type="button" class="ow-ic" data-act="close" aria-label="${esc(t('follow.close'))}">×</button></div>
      <strong>${esc(s.title)}</strong>
      ${list.length ? `<ul class="fw-groups">${list.map((g) => `<li><span class="fw-gem${g.isNew ? ' new' : ''}">${esc(gameName(g.skill) || g.skill)}</span>${g.isNew ? ` <small>${esc(t('follow.gems.new'))}</small>` : ''}
        ${g.supports.length ? `<span class="fw-sups">${g.supports.map((n) => `<span class="fw-gem sup new">${esc(gameName(n) || n)}</span>`).join('')}</span>` : ''}</li>`).join('')}</ul>` : ''}
      <p class="fw-where">${esc(t('follow.notice.more', { key: p.key || 'Alt+B' }))}</p></div>`;
  }

  function draw() {
    if (!p || p.show === false || !p.build) { root.innerHTML = ''; return; }
    if (p.mode === 'notice' && p.stages[p.notice]) { root.innerHTML = noticeHTML(); return; }
    if (index < 0 || index >= p.stages.length) index = Math.max(0, p.current);
    root.innerHTML = cardHTML();
  }

  root.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'close') send({ type: 'close' });
    else if (a === 'prev' && index > 0) { index--; draw(); }
    else if (a === 'next' && p && index < p.stages.length - 1) { index++; draw(); }
  });
  return {
    update(next) {
      if (!next || typeof next !== 'object') return;
      // a new opening (or another stage reached) starts on the current stage
      if (next.reset || !p || next.current !== p.current) index = next.current ?? 0;
      p = next;
      draw();
    },
  };
}
