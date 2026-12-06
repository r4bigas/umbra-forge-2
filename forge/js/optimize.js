// "Otimizar" tab (engine only), after PoB Redux's Optimise (MIT): what is wrong with the open build, worst first,
// with where to fix each problem (api.build_review), and the passive nodes that add the most per point for a chosen
// stat (PoB's own power report, api.node_power). Every number is PoB2's.
// The support gem optimiser (api.gem_opt) and the rare designer (api.rare_opt: a rare for each slot from the base's
// mod pool) also come from Redux.
import { t, locale } from './i18n.js';
import { engine } from './engine.js';
import { slotPt } from './views.js';
import { copyText } from './gde/clip.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const runsHTML = (runs) => (runs || []).map(([x, c]) => `<span style="color:${c || 'inherit'}">${esc(x)}</span>`).join('');
const fmt = (v, d = 0) => Number(v || 0).toLocaleString(locale(), { maximumFractionDigits: d });
const short = (v) => (Math.abs(v) >= 1e6 ? fmt(v / 1e6, 2) + 'M' : Math.abs(v) >= 1e4 ? fmt(v / 1e3, 1) + 'k' : fmt(v, Math.abs(v) < 10 ? 1 : 0));
const SEV = ['high', 'medium', 'low'];
const TAB_ICON = { tree: 'tree', skills: 'gem', items: 'shield', config: 'sliders' };

// module state survives tab switches; the review is refetched on every render (the build may have changed)
const S = { stats: null, stat: 0, depth: '', power: null, running: false, progress: 0, run: 0, error: '' };
let ctx = null;
// what the last change made from this tab was, so Ctrl+Z here undoes it (a gem swap is PoB's Skills history)
let lastChange = null;
export const optimizeUndoTab = () => (lastChange === 'skills' || lastChange === 'items' ? lastChange : null);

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

// ---- support gem optimiser (api.gem_opt): best swap for each support of the main skill
const G = { metric: 'DPS', res: null, running: false, progress: 0, run: 0, error: '' };
const errText = (e) => {
  const m = String(e?.message || e).replace(/\nstack traceback[\s\S]*/, '');
  const c = m.match(/(GEMOPT|RAREOPT):(\w+)/);
  return c ? t((c[1] === 'GEMOPT' ? 'opt.g.err.' : 'opt.r.err.') + c[2]) : m;
};
const signed = (v, f = short) => (v > 0 ? '+' : v < 0 ? '−' : '') + f(Math.abs(v));

function altHTML(slot, a) {
  const d = [];
  if (G.metric === 'DPS' ? Math.abs(a.ehp) >= 1 : Math.abs(a.dps) >= 1) d.push(G.metric === 'DPS' ? `${t('opt.g.d.ehp')} ${signed(a.ehp)}` : `${t('opt.g.d.dps')} ${signed(a.dps)}`);
  if (Math.abs(a.spirit) >= 1) d.push(`${t('opt.g.d.spirit')} ${signed(a.spirit)}`);
  if (Math.abs(a.mana) >= 1) d.push(`${t('opt.g.d.mana')} ${signed(a.mana)}`);
  return `<li><span class="op-alt-name ${a.lineage ? 'lineage' : ''}">${esc(a.name)}</span><b class="num up">+${fmt(a.pct, 1)}%</b>
    <span class="op-alt-d">${esc(d.join(' · '))}</span>
    <button type="button" class="btn ghost sm" data-op="gapply" data-g="${slot.gem}" data-from="${esc(slot.id)}" data-v="${esc(a.id)}">${esc(t('opt.g.apply'))}</button></li>`;
}

function gemsHTML() {
  const head = `<div class="op-pw-form"><label><span>${esc(t('opt.p.stat'))}</span><select data-op="gmetric">${['DPS', 'TotalEHP'].map((m) => `<option value="${m}" ${m === G.metric ? 'selected' : ''}>${esc(t('opt.g.m.' + m))}</option>`).join('')}</select></label>
    <button type="button" class="btn primary" data-op="gems" ${G.running ? 'disabled' : ''}>${ctx.icon('gem', 15)}${esc(t(G.res ? 'opt.p.again' : 'opt.p.run'))}</button></div>`;
  if (G.running) return head + `<div class="pw-progress"><i style="width:${G.progress || 0}%"></i></div><p class="muted small">${esc(t('opt.g.running'))}</p>`;
  if (G.error) return head + `<p class="op-err">${esc(G.error)}</p>`;
  if (!G.res) return head + `<p class="muted small">${esc(t('opt.g.hint'))}</p>`;
  const r = G.res;
  const any = r.slots.some((s) => s.top.length);
  return head + `<p class="op-g-skill">${esc(t('opt.g.skill', { skill: r.skill }))}${r.full ? ` <span class="muted small">${esc(t('opt.g.full'))}</span>` : ''}</p>
    ${any ? '' : `<p class="op-ok">${esc(t('opt.g.none'))}</p>`}
    <div class="op-slots">${r.slots.map((s) => `<div class="op-slot"><header><b>${esc(s.name)}</b>${s.level > 1 || s.quality > 0 ? `<span class="muted small">${esc(t('opt.g.lv', { l: s.level, q: s.quality || 0 }))}</span>` : ''}
      ${s.dead ? `<span class="op-dead">${esc(t('opt.g.dead'))}</span>` : ''}
      ${s.worth != null ? `<span class="op-worth ${s.worth < 0.5 ? 'zero' : ''}" title="${esc(t('opt.g.worthTip'))}">${esc(t('opt.g.worth', { v: fmt(s.worth, 1) }))}</span>` : ''}</header>
      ${s.top.length ? `<ol class="op-alts">${s.top.map((a) => altHTML(s, a)).join('')}</ol>` : `<p class="muted small">${esc(t('opt.g.keep'))}</p>`}</div>`).join('')}</div>`;
}

async function runGems() {
  const id = ++G.run;
  G.running = true; G.progress = 0; G.error = ''; G.res = null; paintGems();
  try {
    let r = await engine.call('gem_opt', { start: true, metric: G.metric });
    while (!r.done) {
      if (id !== G.run) return;
      G.progress = r.progress || 0;
      const bar = ctx.root?.querySelector('.op-gems .pw-progress i');
      if (bar) bar.style.width = `${G.progress}%`;
      r = await engine.call('gem_opt', {});
    }
    if (id !== G.run) return;
    G.res = r;
  } catch (e) {
    G.error = errText(e);
  }
  G.running = false;
  paintGems();
}

async function applyGem(b, root, c) {
  b.disabled = true;
  lastChange = 'skills';
  try {
    await engine.call('gem_opt_apply', { group: G.res.group, gem: Number(b.dataset.g), from: b.dataset.from, id: b.dataset.v });
  } catch (e) { G.error = errText(e); }
  // the other suggestions were measured against the old gems
  G.res = null;
  c.afterSkills?.();
  if (ctx.root === root && root.isConnected) renderOptimize(root, c);
}

function paintGems() { const el = ctx.root?.querySelector('.op-gems .op-body'); if (el) el.innerHTML = gemsHTML(); }

// ---- rare designer (api.rare_opt): a rare for each slot, affix by affix from the base's mod pool
const RARE_SLOTS = ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Belt', 'Amulet', 'Ring 1', 'Ring 2'];
const R = { aim: 'balanced', chosen: null, gear: {}, res: null, running: false, progress: 0, slot: '', run: 0, error: '', applied: new Set() };
const pct = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), 1) + '%';

/** The slots as worn now: unique ones are left alone, an empty weapon hand is the skill's call. */
async function loadGear() {
  const r = await engine.call('items');
  const byId = new Map(r.items.map((i) => [i.id, i]));
  R.gear = {};
  for (const s of r.slots) {
    if (!RARE_SLOTS.includes(s.name) || !s.shown) continue;
    const it = byId.get(s.itemId);
    R.gear[s.name] = !it ? 'empty' : it.rarity === 'UNIQUE' || it.rarity === 'RELIC' ? 'unique' : 'rare';
  }
  const ok = (n) => R.gear[n] && R.gear[n] !== 'unique' && !(R.gear[n] === 'empty' && n.startsWith('Weapon'));
  R.chosen = new Set((R.chosen ? [...R.chosen] : RARE_SLOTS).filter(ok));
}

function deltaHTML(d) {
  const out = [];
  const add = (label, v, text, good = v > 0) => out.push(`<span class="${good ? 'up' : 'down'}">${esc(label)} ${text}</span>`);
  if (Math.abs(d.dpsPct || 0) >= 0.05) add(t('opt.s.dps'), d.dpsPct, pct(d.dpsPct));
  if (Math.abs(d.ehpPct || 0) >= 0.05) add(t('opt.s.ehp'), d.ehpPct, pct(d.ehpPct));
  if (Math.abs(d.Life || 0) >= 1) add(t('opt.s.life'), d.Life, signed(d.Life, fmt));
  if (Math.abs(d.EnergyShield || 0) >= 1) add(t('opt.s.es'), d.EnergyShield, signed(d.EnergyShield, fmt));
  for (const el of ['Fire', 'Cold', 'Lightning', 'Chaos']) if (Math.abs(d[el + 'Resist'] || 0) >= 1) add(t('opt.el.' + el), d[el + 'Resist'], signed(d[el + 'Resist'], fmt) + '%');
  if (d.attrShort) add(t('opt.r.attrShort'), -d.attrShort, signed(d.attrShort, fmt));
  if (Math.abs(d.SpiritUnreserved || 0) >= 1) add(t('opt.s.spirit'), d.SpiritUnreserved, signed(d.SpiritUnreserved, fmt));
  if (Math.abs(d.MovementSpeedMod || 0) >= 0.005) add(t('opt.s.move'), d.MovementSpeedMod, signed(d.MovementSpeedMod * 100, fmt) + '%');
  return `<div class="op-delta">${out.join('')}</div>`;
}

function rareCardHTML(p, i) {
  const done = R.applied.has(p.slot);
  return `<div class="op-slot op-rare"><header><b>${esc(slotPt(p.slot))}</b><span class="op-rare-base">${esc(p.base)}</span>
      <span class="muted small">${esc(t('opt.r.level', { n: p.level || 1 }))}</span></header>
    <p class="muted small">${esc(p.picked ? t('opt.r.picked') : t('opt.r.replaces', { name: p.replaces || '?' }))}</p>
    ${deltaHTML(p.delta)}
    ${p.implicits.length ? `<ul class="op-mods impl">${p.implicits.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
    <ul class="op-mods">${p.mods.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>
    <p class="op-look"><span>${esc(t('opt.r.look'))}</span> ${esc(p.lookFor.join(' · '))}</p>
    <div class="op-rare-acts"><button type="button" class="btn ${done ? 'ghost' : 'primary'} sm" data-op="requip" data-i="${i}" ${done ? 'disabled' : ''}>${ctx.icon('shield', 14)}${esc(t(done ? 'opt.r.equipped' : 'opt.r.equip'))}</button>
      <button type="button" class="btn ghost sm" data-op="rcopy" data-i="${i}">${esc(t('opt.r.copy'))}</button></div></div>`;
}

function rareHTML() {
  const chips = RARE_SLOTS.filter((n) => R.gear[n]).map((n) => {
    const st = R.gear[n];
    const off = st === 'unique' || (st === 'empty' && n.startsWith('Weapon'));
    return `<button type="button" class="op-chip ${R.chosen?.has(n) ? 'on' : ''}" data-op="rslot" data-v="${esc(n)}" aria-pressed="${R.chosen?.has(n) ? 'true' : 'false'}" ${off || R.running ? 'disabled' : ''}>${esc(slotPt(n))}${st !== 'rare' ? ` <small>${esc(t('opt.r.' + st))}</small>` : ''}</button>`;
  }).join('');
  const head = `<div class="op-pw-form"><label><span>${esc(t('opt.r.aim'))}</span><select data-op="raim">${['balanced', 'defence', 'damage'].map((a) => `<option value="${a}" ${a === R.aim ? 'selected' : ''}>${esc(t('opt.r.aim.' + a))}</option>`).join('')}</select></label>
    <button type="button" class="btn primary" data-op="rare" ${R.running || !R.chosen?.size ? 'disabled' : ''}>${ctx.icon('shield', 15)}${esc(t(R.res ? 'opt.p.again' : 'opt.p.run'))}</button></div>
    <div class="op-chips" role="group" aria-label="${esc(t('opt.r.slots'))}">${chips}</div>`;
  if (R.running) return head + `<div class="pw-progress"><i style="width:${R.progress || 0}%"></i></div><p class="muted small op-r-status">${esc(t('opt.r.running', { slot: slotPt(R.slot) || '…' }))}</p>`;
  if (R.error) return head + `<p class="op-err">${esc(R.error)}</p>`;
  if (!R.res) return head + `<p class="muted small">${esc(t('opt.r.hint'))}</p>`;
  const r = R.res;
  const kept = r.skipped.length ? `<p class="muted small">${esc(t('opt.r.kept'))} ${esc(r.skipped.map((s) => `${slotPt(s.slot)} (${t('opt.r.why.' + s.reason)})`).join(', '))}</p>` : '';
  if (!r.proposals.length) return head + `<p class="op-ok">${esc(t('opt.r.none'))}</p>` + kept;
  return head + `<div class="op-r-total">${r.proposals.length > 1 && r.total ? `<b>${esc(t('opt.r.total'))}</b>${deltaHTML(r.total)}` : ''}<span class="muted small">${esc(t('opt.r.ilvl', { n: r.itemLevel }))}</span></div>
    <p class="muted small">${esc(t('opt.r.note'))}</p>
    <div class="op-slots">${r.proposals.map(rareCardHTML).join('')}</div>` + kept;
}

async function runRare() {
  const id = ++R.run;
  R.running = true; R.progress = 0; R.slot = ''; R.error = ''; R.res = null; R.applied = new Set(); paintRare();
  try {
    let r = await engine.call('rare_opt', { start: true, aim: R.aim, slots: RARE_SLOTS.filter((n) => R.chosen.has(n)) });
    while (!r.done) {
      if (id !== R.run) return;
      R.progress = r.progress || 0;
      const bar = ctx.root?.querySelector('.op-rares .pw-progress i');
      if (bar) bar.style.width = `${R.progress}%`;
      if (r.slot && r.slot !== R.slot) {
        R.slot = r.slot;
        const st = ctx.root?.querySelector('.op-rares .op-r-status');
        if (st) st.textContent = t('opt.r.running', { slot: slotPt(R.slot) });
      }
      r = await engine.call('rare_opt', {});
    }
    if (id !== R.run) return;
    R.res = r;
  } catch (e) {
    R.error = errText(e);
  }
  R.running = false;
  paintRare();
}

async function equipRare(b, root, c) {
  const p = R.res?.proposals[Number(b.dataset.i)];
  if (!p) return;
  b.disabled = true;
  lastChange = 'items';
  try {
    await engine.call('rare_opt_apply', { raw: p.raw, slot: p.slot });
    // the other designs were scored with this slot's design already worn, so they stay valid
    R.applied.add(p.slot);
  } catch (e) { R.error = errText(e); }
  c.afterItems?.();
  if (ctx.root === root && root.isConnected) renderOptimize(root, c);
}

function paintRare() { const el = ctx.root?.querySelector('.op-rares .op-body'); if (el) el.innerHTML = rareHTML(); }

export async function renderOptimize(root, c) {
  ctx = { ...c, root };
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">${esc(t('opt.eyebrow'))}</span><h2>${esc(t('nav.optimize'))}</h2></div></div>
    <div class="op-grid"><section class="panel op-review"><header><h3>${esc(t('opt.review'))}</h3><span class="op-counts"></span></header><div class="op-body"><p class="muted">${esc(t('opt.loading'))}</p></div></section>
    <section class="panel op-power"><header><h3>${esc(t('opt.power'))}</h3></header><p class="muted small">${esc(t('opt.powerAbout'))}</p><div class="op-body"></div></section>
    <section class="panel op-gems"><header><h3>${esc(t('opt.gems'))}</h3></header><p class="muted small">${esc(t('opt.gemsAbout'))}</p><div class="op-body"></div></section>
    <section class="panel op-rares"><header><h3>${esc(t('opt.rare'))}</h3></header><p class="muted small">${esc(t('opt.rareAbout'))}</p><div class="op-body"></div></section></div>`;
  root.onclick = (e) => {
    const b = e.target.closest('[data-op]');
    if (!b) return;
    const v = b.dataset.v;
    if (b.dataset.op === 'goto') ctx.setView(v);
    else if (b.dataset.op === 'power') runPower();
    else if (b.dataset.op === 'focus') { ctx.setView('tree'); ctx.focusNode(v); }
    else if (b.dataset.op === 'gems') runGems();
    else if (b.dataset.op === 'gapply') applyGem(b, root, c);
    else if (b.dataset.op === 'rare') runRare();
    else if (b.dataset.op === 'requip') equipRare(b, root, c);
    else if (b.dataset.op === 'rcopy') { const p = R.res?.proposals[Number(b.dataset.i)]; if (p) copyText(p.raw, c.toast).then((ok) => ok && c.toast?.(t('opt.r.copied'))); }
    else if (b.dataset.op === 'rslot') { if (R.chosen.has(v)) R.chosen.delete(v); else R.chosen.add(v); R.res = null; paintRare(); }
    else if (b.dataset.op === 'alloc') { S.power = null; lastChange = 'tree'; ctx.allocNode(v).then(() => { if (ctx.root === root && root.isConnected) renderOptimize(root, c); }); }
  };
  root.onchange = (e) => {
    const k = e.target.dataset.op;
    if (k === 'stat') { S.stat = Number(e.target.value); S.power = null; paintPower(); }
    if (k === 'depth') { S.depth = e.target.value; S.power = null; paintPower(); }
    if (k === 'gmetric') { G.metric = e.target.value; G.res = null; paintGems(); }
    if (k === 'raim') { R.aim = e.target.value; R.res = null; paintRare(); }
  };
  try {
    if (!S.stats) {
      S.stats = await engine.call('power_stats');
      // default: the first full DPS stat, so the list ranks damage per point
      S.stat = (S.stats.find((x) => /full dps/i.test(x.label)) || S.stats.find((x) => /dps/i.test(x.label)) || S.stats[0])?.index || 1;
    }
    paintPower();
    paintGems();
    // a run in progress keeps its slots; otherwise the gear may have changed since the last visit
    if (!R.running) await loadGear();
    paintRare();
    const r = await engine.call('build_review');
    root.querySelector('.op-tiles')?.remove();
    root.querySelector('.ev-head').insertAdjacentHTML('afterend', summaryHTML(r.summary));
    root.querySelector('.op-review .op-body').innerHTML = reviewHTML(r);
    root.querySelector('.op-counts').innerHTML = SEV.filter((s) => r[s]).map((s) => `<span class="sev-${s}">${r[s]} ${esc(t('opt.sev.' + s))}</span>`).join('');
  } catch (e) {
    root.querySelector('.op-review .op-body').innerHTML = `<p class="op-err">${esc(String(e?.message || e).replace(/\nstack traceback[\s\S]*/, ''))}</p>`;
  }
}
