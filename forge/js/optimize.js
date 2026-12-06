// "Otimizar" tab (engine only), after PoB Redux's Optimise (MIT): what is wrong with the open build, worst first,
// with where to fix each problem (api.build_review), and the passive nodes that add the most per point for a chosen
// stat (PoB's own power report, api.node_power). Every number is PoB2's.
// Not ported yet: Redux's rare designer (a rare for each slot from the mod pool) and its support gem optimiser.
import { t, locale } from './i18n.js';
import { engine } from './engine.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const runsHTML = (runs) => (runs || []).map(([x, c]) => `<span style="color:${c || 'inherit'}">${esc(x)}</span>`).join('');
const fmt = (v, d = 0) => Number(v || 0).toLocaleString(locale(), { maximumFractionDigits: d });
const short = (v) => (Math.abs(v) >= 1e6 ? fmt(v / 1e6, 2) + 'M' : Math.abs(v) >= 1e4 ? fmt(v / 1e3, 1) + 'k' : fmt(v, Math.abs(v) < 10 ? 1 : 0));
const SEV = ['high', 'medium', 'low'];
const TAB_ICON = { tree: 'tree', skills: 'gem', items: 'shield', config: 'sliders' };

// module state survives tab switches; the review is refetched on every render (the build may have changed)
const S = { stats: null, stat: 0, depth: '', power: null, running: false, progress: 0, run: 0, error: '' };
let ctx = null;

/** Finding text: opt.f.<code> with its numbers; lists are joined here. */
function findingText(f) {
  const v = { ...f.vars };
  if (f.code === 'resUncapped') v.list = (v.list || []).map((r) => `${t('opt.el.' + r.el)} ${fmt(r.v)}%`).join(', ');
  if (f.code === 'deadAffix') v.list = (v.list || []).map((d) => `${d.item} (${d.slot})`).join('; ');
  for (const k of Object.keys(v)) if (typeof v[k] === 'number') v[k] = fmt(v[k]);
  for (const k of Object.keys(v)) if (typeof v[k] === 'string') v[k] = esc(v[k]);
  return { title: t('opt.f.' + f.code, v), fix: f.code === 'pobWarning' ? t('opt.fix.pobWarning') : t('opt.fix.' + f.code) };
}

function summaryHTML(s) {
  const res = [['fire', s.fire], ['cold', s.cold], ['lightning', s.lightning], ['chaos', s.chaos]];
  const tile = (label, value, cls = '') => `<div class="op-tile ${cls}"><span>${esc(label)}</span><b class="num">${value}</b></div>`;
  return `<div class="op-tiles">
    ${tile(t('opt.s.dps'), short(s.dps), 'dps')}
    ${tile(t('opt.s.ehp'), short(s.ehp))}
    ${tile(t('opt.s.life'), fmt(s.life), 'life')}
    ${s.es > 0 ? tile(t('opt.s.es'), fmt(s.es), 'es') : ''}
    ${tile(t('opt.s.spirit'), `${fmt(s.spiritFree)}<small>/${fmt(s.spirit)}</small>`)}
    ${tile(t('opt.s.move'), `${s.move >= 1 ? '+' : ''}${fmt((s.move - 1) * 100)}%`)}
    <div class="op-tile res"><span>${esc(t('opt.s.res'))}</span><div>${res.map(([el, v]) => `<b class="num r-${el} ${v < (el === 'chaos' ? 0 : 75) ? 'low' : ''}">${fmt(v)}%</b>`).join('')}</div></div>
  </div>`;
}

function reviewHTML(r) {
  if (!r.findings.length) return `<p class="op-ok">${esc(t('opt.allGood'))}</p>`;
  return `<ol class="op-findings">${r.findings.map((f) => {
    const { title, fix } = findingText(f);
    return `<li class="op-f sev-${f.severity}"><span class="op-sev">${esc(t('opt.sev.' + f.severity))}</span>
      <div><b>${title}</b><p>${esc(fix)}</p></div>
      ${f.tab ? `<button type="button" class="btn ghost sm" data-op="goto" data-v="${f.tab}">${ctx.icon(TAB_ICON[f.tab] || 'search', 14)}${esc(t('opt.goto.' + f.tab))}</button>` : ''}</li>`;
  }).join('')}</ol>`;
}

function powerHTML() {
  const stats = S.stats || [];
  const head = `<div class="op-pw-form"><label><span>${esc(t('opt.p.stat'))}</span><select data-op="stat">${stats.map((x) => `<option value="${x.index}" ${x.index === S.stat ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
    <label><span>${esc(t('opt.p.depth'))}</span><select data-op="depth">${['', '1', '2', '3', '5', '8'].map((v) => `<option value="${v}" ${v === S.depth ? 'selected' : ''}>${v || t('v.all')}</option>`).join('')}</select></label>
    <button type="button" class="btn primary" data-op="power" ${S.running ? 'disabled' : ''}>${ctx.icon('bolt', 15)}${esc(t(S.power ? 'opt.p.again' : 'opt.p.run'))}</button></div>`;
  if (S.running) return head + `<div class="pw-progress"><i style="width:${S.progress || 0}%"></i></div><p class="muted small">${esc(t('opt.p.running'))}</p>`;
  if (S.error) return head + `<p class="op-err">${esc(S.error)}</p>`;
  if (!S.power) return head + `<p class="muted small">${esc(t('opt.p.hint'))}</p>`;
  const top = (S.power.top || []).slice(0, 25);
  if (!top.length) return head + `<p class="muted">${esc(t('v.pw.none'))}</p>`;
  return head + `<table class="op-nodes"><thead><tr><th>${esc(t('opt.p.node'))}</th><th>${esc(t('opt.p.gain'))}</th><th>${esc(t('opt.p.perPoint'))}</th><th>${esc(t('opt.p.points'))}</th><th></th></tr></thead>
    <tbody>${top.map((e) => `<tr><td><button type="button" class="op-node t-${esc((e.type || '').toLowerCase())}" data-op="focus" data-v="${esc(e.id)}" title="${esc(t('opt.p.show'))}">${esc(e.name)}</button></td>
      <td class="num">${e.power ? runsHTML(e.power) : fmt((e.o || 0) * 100, 1)}</td><td class="num">${e.perPoint ? runsHTML(e.perPoint) : '—'}</td><td class="num">${e.pathDist ?? '—'}</td>
      <td><button type="button" class="btn ghost sm" data-op="alloc" data-v="${esc(e.id)}">${esc(t('opt.p.alloc'))}</button></td></tr>`).join('')}</tbody></table>`;
}

async function runPower() {
  const id = ++S.run;
  S.running = true; S.progress = 0; S.error = ''; paintPower();
  try {
    let r = await engine.call('node_power', { start: true, index: S.stat, maxDepth: S.depth ? Number(S.depth) : undefined });
    while (!r.done) {
      if (id !== S.run) return;
      S.progress = r.progress || 0;
      const bar = ctx.root?.querySelector('.op-power .pw-progress i');
      if (bar) bar.style.width = `${S.progress}%`;
      r = await engine.call('node_power', { index: S.stat });
    }
    if (id !== S.run) return;
    S.power = r;
  } catch (e) {
    S.error = String(e?.message || e).replace(/\nstack traceback[\s\S]*/, '');
  }
  S.running = false;
  paintPower();
}

function paintPower() { const el = ctx.root?.querySelector('.op-power .op-body'); if (el) el.innerHTML = powerHTML(); }

export async function renderOptimize(root, c) {
  ctx = { ...c, root };
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${esc(t('opt.eyebrow'))}</span><h2>${esc(t('nav.optimize'))}</h2></div></div>
    <div class="op-grid"><section class="panel op-review"><header><h3>${esc(t('opt.review'))}</h3><span class="op-counts"></span></header><div class="op-body"><p class="muted">${esc(t('opt.loading'))}</p></div></section>
    <section class="panel op-power"><header><h3>${esc(t('opt.power'))}</h3></header><p class="muted small">${esc(t('opt.powerAbout'))}</p><div class="op-body"></div></section></div>`;
  root.onclick = (e) => {
    const b = e.target.closest('[data-op]');
    if (!b) return;
    const v = b.dataset.v;
    if (b.dataset.op === 'goto') ctx.setView(v);
    else if (b.dataset.op === 'power') runPower();
    else if (b.dataset.op === 'focus') { ctx.setView('tree'); ctx.focusNode(v); }
    else if (b.dataset.op === 'alloc') { S.power = null; ctx.allocNode(v).then(() => { if (ctx.root === root && root.isConnected) renderOptimize(root, c); }); }
  };
  root.onchange = (e) => {
    const k = e.target.dataset.op;
    if (k === 'stat') { S.stat = Number(e.target.value); S.power = null; paintPower(); }
    if (k === 'depth') { S.depth = e.target.value; S.power = null; paintPower(); }
  };
  try {
    if (!S.stats) {
      S.stats = await engine.call('power_stats');
      // default: the first full DPS stat, so the list ranks damage per point
      S.stat = (S.stats.find((x) => /full dps/i.test(x.label)) || S.stats.find((x) => /dps/i.test(x.label)) || S.stats[0])?.index || 1;
    }
    paintPower();
    const r = await engine.call('build_review');
    root.querySelector('.op-tiles')?.remove();
    root.querySelector('.ev-head').insertAdjacentHTML('afterend', summaryHTML(r.summary));
    root.querySelector('.op-review .op-body').innerHTML = reviewHTML(r);
    root.querySelector('.op-counts').innerHTML = SEV.filter((s) => r[s]).map((s) => `<span class="sev-${s}">${r[s]} ${esc(t('opt.sev.' + s))}</span>`).join('');
  } catch (e) {
    root.querySelector('.op-review .op-body').innerHTML = `<p class="op-err">${esc(String(e?.message || e).replace(/\nstack traceback[\s\S]*/, ''))}</p>`;
  }
}
