// Exilado → Minha build: follow the build open in the planner stage by stage while leveling (Guia do Exilado 0.8.4
// "Minha build", MIT). The build's skill sets, trees and item sets (engine api.follow_build) are paired into stages
// and a copy is kept (gde.follow.v1), so another build can be opened in the planner meanwhile. The stage comes from
// the character's level and area in Client.txt (campaign.js). Alt+B (hotkey myBuild, only with PoE2 in front) shows
// the stage over the game (overlay/follow.js); a level-up into a new stage shows a short notice there. Read only.
import * as F from './follow-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { t, gameName } from '../i18n.js';
import { native } from '../native.js';
import { characterProgress, onCharacterProgress } from './campaign.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STORE = 'follow.v1';
const NOTICE_MS = 12000;
const SLOT_KEY = (slot) => 'follow.slot.' + slot.replace(/\d$/, '');
/** "1 ponto" / "3 pontos": the ".one" text when n is 1. */
const tn = (k, n, vars) => t(n === 1 ? k + '.one' : k, { n, ...vars });

let st = clean(load(STORE, {}));
let acts = new Map();
let root = null;
let ctx = null;
let shown = -1; // stage open on the page (-1: the current one)
let busy = false;
let cardOpen = false;
let noticeTimer = null;
let last = null; // progress seen before the latest log line (for the notice)
let hotkey = 'Alt+B';

function clean(v) {
  const b = v?.build;
  const ok = b && Array.isArray(b.stages) && b.stages.every((s) => s && Array.isArray(s.groups) && Array.isArray(s.items));
  return { build: ok ? b : null, notice: v?.notice !== false };
}
const persist = () => save(STORE, st);

function progress() {
  const p = characterProgress();
  return { level: p.level ?? null, act: F.areaAct(p.areaId) };
}

// ---------------------------------------------------------------- over the game
function payload(extra = {}) {
  return { ...F.cardPayload(st.build, progress(), acts), key: hotkey, ...extra };
}
function showCard(open) {
  cardOpen = open;
  clearTimeout(noticeTimer);
  native.call('overlay_show', { kind: 'follow', show: open }).catch(() => {});
  if (open) native.call('overlay_send', { kind: 'follow', payload: payload({ mode: 'card', reset: true }) }).catch(() => {});
}
function showNotice(index) {
  if (cardOpen) { native.call('overlay_send', { kind: 'follow', payload: payload({ mode: 'card', reset: true }) }).catch(() => {}); return; }
  native.call('overlay_send', { kind: 'follow', payload: payload({ mode: 'notice', notice: index }) }).catch(() => {});
  native.call('overlay_show', { kind: 'follow', show: true }).catch(() => {});
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { if (!cardOpen) native.call('overlay_show', { kind: 'follow', show: false }).catch(() => {}); }, NOTICE_MS);
}

function onProgress(p, initial) {
  const now = { level: p.level ?? null, act: F.areaAct(p.areaId) };
  const before = last;
  last = now;
  if (root?.isConnected && !root.hidden) paint();
  if (!st.build) return;
  if (cardOpen) { native.call('overlay_send', { kind: 'follow', payload: payload({ mode: 'card' }) }).catch(() => {}); return; }
  if (initial || !before || !st.notice) return;
  const idx = F.enteredStage(st.build.stages, before, now, acts);
  if (idx != null) showNotice(idx);
}

export async function startFollow(c) {
  ctx = c;
  try { const a = await fetch('../assets/gde/areas.json').then((r) => r.json()); acts = F.actStarts(a.areas ?? []); } catch { /* acts unknown: titles with levels still work */ }
  last = progress();
  onCharacterProgress(onProgress);
  if (!native.available()) return;
  native.useHotkeys('follow', ['myBuild']);
  native.on('native:hotkey', (h) => { if (h?.action === 'myBuild') showCard(!cardOpen); });
  native.on('native:overlay-msg', (m) => { if (m.kind === 'follow' && m.payload?.type === 'close') showCard(false); });
  native.call('config_get').then((n) => { if (n?.hotkeys?.myBuild) hotkey = n.hotkeys.myBuild; }).catch(() => {});
}

// ---------------------------------------------------------------- page
async function follow() {
  const engine = ctx?.engine ?? null;
  if (!engine || busy) return;
  busy = true; paint();
  try {
    const next = F.buildFromSets(await engine.call('follow_build'));
    if (!next.stages.length) { ctx?.toast?.(t('follow.noStages')); return; }
    st = { ...st, build: F.keepChoices(st.build, next) };
    persist(); shown = -1;
    ctx?.toast?.(t('follow.taken', { n: next.stages.length }));
    if (cardOpen) showCard(true);
  } catch (e) { console.warn('follow', e); ctx?.toast?.(t('follow.err.engine')); } finally { busy = false; paint(); }
}

function setStage(i, patch) {
  const stages = st.build.stages.map((s, j) => (j === i ? { ...s, ...patch } : s));
  st = { ...st, build: { ...st.build, stages } };
  persist(); paint();
}

function howHTML() {
  const steps = [['follow.how.s1', 'follow.how.s1.d'], ['follow.how.s2', 'follow.how.s2.d'], ['follow.how.s3', 'follow.how.s3.d'], ['follow.how.s4', 'follow.how.s4.d']];
  return `<ol class="fl-how">${steps.map(([a, b]) => `<li><strong>${esc(t(a))}</strong><span>${esc(t(b, { key: hotkey }))}</span></li>`).join('')}</ol>`;
}

function stageDetail(stages, i) {
  const s = stages[i];
  const prev = F.previousStage(stages, i);
  const d = F.diffStages(prev, s);
  const added = new Set(d.addedGems);
  const changed = F.changedSlots(prev, s);
  const gem = (x) => `<span class="fl-gem c-${F.gemColor(x.color)}${x.support ? ' sup' : ''}${added.has(x.name) ? ' new' : ''}" ${added.has(x.name) ? `title="${esc(t('follow.gems.newHint'))}"` : ''}>${esc(gameName(x.name) || x.name)}${x.level && !x.support ? ` <small>${esc(t('follow.gems.level', { n: x.level }))}</small>` : ''}</span>`;
  const groups = s.groups.map((g) => `<li class="${g.enabled ? '' : 'off'}" ${g.enabled ? '' : `title="${esc(t('follow.gems.off'))}"`}>${g.label ? `<em>${esc(g.label)}</em>` : ''}${g.gems.filter((x) => !x.support).map(gem).join(' ')}<span class="fl-sups">${g.gems.filter((x) => x.support).map(gem).join('')}</span></li>`).join('');
  const items = s.items.map((it) => `<li class="r-${esc(it.rarity.toLowerCase())}${changed.has(it.slot) ? ' new' : ''}"><small>${esc(t(SLOT_KEY(it.slot)))}</small>
    <strong>${esc(it.name || it.base)}</strong>${it.name && it.base && it.base !== it.name ? `<span class="muted small">${esc(it.base)}</span>` : ''}
    ${it.mods.length ? `<ul>${it.mods.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}</li>`).join('');
  const tree = s.tree ? `<p>${esc(tn('follow.tree.total', s.tree.nodes.length))}${d.addedNodes ? ` · <b class="fl-new">+${d.addedNodes}</b> ${esc(tn('follow.tree.added', d.addedNodes))}` : ''}${s.tree.asc ? ` · ${esc(tn('follow.tree.asc', s.tree.asc))}` : ''}</p>` : '';
  return `<div class="fl-detail">
    <section><h3>${gi('gem', 16)} ${esc(t('follow.gems.title', { stage: s.title }))}</h3>${groups ? `<ul class="fl-groups">${groups}</ul>` : `<p class="muted">—</p>`}
      ${d.removedGems.length ? `<p class="muted small">${esc(t('follow.gems.out'))} ${d.removedGems.map((n) => esc(gameName(n) || n)).join(', ')}</p>` : ''}</section>
    <section><h3>${gi('shirt', 16)} ${esc(t('follow.items.title', { stage: s.title }))}</h3>${items ? `<ul class="fl-items">${items}</ul>` : `<p class="muted">—</p>`}</section>
    <section><h3>${gi('branch', 16)} ${esc(t('follow.tree.title', { stage: s.title }))}</h3>${tree || `<p class="muted">—</p>`}
      <p class="muted small">${esc(t('follow.tree.altT'))}</p></section>
  </div>`;
}

function paint() {
  if (!root) return;
  const engineOk = !!ctx?.engine;
  const b = st.build;
  const head = `<div class="ev-head"><div><span class="eyebrow">${esc(t('follow.eyebrow', { key: hotkey }))}</span><h2>${esc(t('nav.mybuild'))}</h2></div>
    <div class="fl-actions">${engineOk ? `<button type="button" class="btn ${b ? 'ghost' : 'primary'}" data-act="follow" ${busy ? 'disabled' : ''} title="${esc(t('follow.takeTip'))}">${gi('download', 16)} ${esc(t(b ? 'follow.retake' : 'follow.take'))}</button>` : ''}
      ${b ? `<button type="button" class="btn ghost" data-act="stop">${esc(t('follow.head.stop'))}</button>` : ''}</div></div>`;
  if (!b) {
    root.innerHTML = `${head}<div class="fl">${engineOk ? '' : `<p class="lf-warn">${esc(t('follow.noEngine'))}</p>`}<h3>${esc(t('follow.how.title'))}</h3>${howHTML()}</div>`;
    return;
  }
  const stages = b.stages;
  const p = progress();
  const cur = F.currentStageIndex(stages, p, acts);
  const next = F.nextStageStart(stages, p.level, acts);
  const open = shown >= 0 && shown < stages.length ? shown : Math.max(0, cur);
  const list = stages.map((s, i) => {
    const start = F.stageStart(s, acts);
    const d = F.diffStages(F.previousStage(stages, i), s);
    const sum = [d.addedGems.length ? tn('follow.sum.newGems', d.addedGems.length) : '', d.removedGems.length ? tn('follow.sum.out', d.removedGems.length) : '', d.addedNodes ? tn('follow.sum.points', d.addedNodes) : ''].filter(Boolean).join(' · ');
    return `<li class="${i === open ? 'on' : ''}${s.skipped ? ' skipped' : ''}">
      <button type="button" class="fl-stage" data-act="show" data-i="${i}" aria-pressed="${i === open}"><span class="fl-n">${i + 1}</span>
        <span><strong>${esc(s.title || t('follow.stage.n', { n: i + 1 }))}</strong><small>${esc(sum || t('follow.sum.same'))}</small></span>
        ${i === cur ? `<span class="pill">${esc(t('follow.stage.you'))}</span>` : ''}</button>
      <label class="fl-lv" title="${esc(t('follow.stage.levelTip'))}"><span>${esc(t('follow.stage.from'))}</span>
        <input type="number" min="1" max="100" data-in="level" data-i="${i}" value="${s.userLevel ?? ''}" placeholder="${start ?? esc(t('follow.stage.levelPh'))}"></label>
      <button type="button" class="btn sm ghost" data-act="skip" data-i="${i}" title="${esc(t(s.skipped ? 'follow.stage.unskipTip' : 'follow.stage.skipTip', { key: hotkey }))}">${esc(t(s.skipped ? 'follow.stage.unskip' : 'follow.stage.skip'))}</button></li>`;
  }).join('');
  const who = [b.ascendancy || b.className, b.name].filter(Boolean).map(esc).join(' · ');
  root.innerHTML = `${head}<div class="fl">
    <div class="fl-sum">
      <div><small>${esc(t('follow.head.build'))}</small><strong>${who || esc(t('follow.head.noName'))}</strong></div>
      <div><small>${esc(t('follow.head.level'))}</small><strong>${p.level ?? '—'}</strong></div>
      <div><small>${esc(t('follow.head.current'))}</small><strong>${esc(stages[cur]?.title ?? '—')}</strong></div>
      <div><small>${esc(t('follow.head.next'))}</small><strong>${next ?? '—'}</strong></div>
      <label class="fl-ck"><input type="checkbox" data-act="notice" ${st.notice ? 'checked' : ''}> ${esc(t('follow.notice.toggle'))}</label>
    </div>
    <div class="fl-body"><ol class="fl-stages" aria-label="${esc(t('follow.stages'))}">${list}</ol>${stageDetail(stages, open)}</div>
    <p class="muted small">${esc(t('follow.head.taken', { date: new Date(b.followedAt).toLocaleString() }))}</p></div>`;
}

export function renderMyBuild(el, c) {
  root = el;
  ctx = { ...ctx, ...c };
  el.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !el.contains(b)) return;
    const i = Number(b.dataset.i);
    switch (b.dataset.act) {
      case 'follow': follow(); break;
      case 'stop':
        if (b.dataset.sure) { st = { ...st, build: null }; persist(); shown = -1; if (cardOpen) showCard(false); paint(); }
        else { b.dataset.sure = '1'; b.textContent = t('follow.head.stopSure'); }
        break;
      case 'show': shown = i; paint(); break;
      case 'skip': setStage(i, { skipped: !st.build.stages[i].skipped }); break;
      case 'notice': st = { ...st, notice: b.checked }; persist(); break;
      default:
    }
  };
  el.onchange = (e) => {
    const x = e.target;
    if (x.dataset?.in !== 'level') return;
    const n = Number(x.value);
    setStage(Number(x.dataset.i), { userLevel: x.value === '' ? null : Number.isInteger(n) && n >= 1 && n <= 100 ? n : null });
  };
  paint();
}
