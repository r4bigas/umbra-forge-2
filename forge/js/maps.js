// Mapas tab: paste a waystone's mods to see how dangerous it is for the open build, and build stash-search regexes
// that skip the mods this build can't run. Parsing and danger come from the engine (api.map_eval / api.map_rank: the
// affixes in PoB2's Data/ModMap.lua, applied to the build, plus rules for what PoB doesn't model).
import { engine } from './engine.js';
import { buildTokens, regexFor } from './mapregex.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SEV = [
  { key: 'ok', label: 'Tranquilo', hint: 'Quase não muda nada para esta build.' },
  { key: 'warn', label: 'Atenção', hint: 'Perde um pouco de defesa ou dano.' },
  { key: 'risk', label: 'Perigoso', hint: 'Perda grande: jogue com cuidado.' },
  { key: 'deadly', label: 'Impossível', hint: 'A build não faz este waystone.' },
];
const TIER_PT = { HIGH: 'Waystone T11–16', MED: 'Waystone T6–10', LOW: 'Waystone T1–5' };
const NF = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const pct = (v) => `${v > 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(0)}%`;

let mods = null; // [{ name, kind, lines, calc, token }]
const st = { text: '', tier: 'HIGH', rank: null, result: null };
let ctx;

async function loadMods() {
  if (mods) return mods;
  mods = await engine.call('map_mods');
  buildTokens(mods);
  return mods;
}

const chip = (sev) => `<span class="sev ${SEV[sev].key}">${SEV[sev].label}</span>`;
// open by default: these lines are not in the verdict, so the player must see them
const unknownList = (u) => (u.length ? `<details class="map-unknown" open><summary>${u.length} linha(s) não reconhecida(s)</summary><ul>${u.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p class="muted">O PoB2 não modela esses mods; confira na mão.</p></details>` : '');

// A partial verdict (lines PoB2 can't rate) never reassures: no "Tranquilo", and the gap is said up front.
function verdict(r, overall) {
  const eyebrow = `<span class="eyebrow">Para esta build · ${esc(TIER_PT[r.tier])}</span>`;
  if (!r.partial) return `<div class="map-verdict ${SEV[overall].key}">${eyebrow}<b>${SEV[overall].label}</b><p>${SEV[overall].hint}</p></div>`;
  const gap = `Parcial: ${r.unknownCount} linha(s) não avaliada(s)`;
  if (overall === 0) return `<div class="map-verdict warn">${eyebrow}<b>${gap}</b><p>Os mods que o PoB2 conhece não pesam para esta build, mas o resto não foi calculado. Confira as linhas abaixo na mão.</p></div>`;
  return `<div class="map-verdict ${SEV[overall].key}">${eyebrow}<b>${SEV[overall].label}</b><p><strong>${gap}</strong>: o risco real pode ser maior. ${SEV[overall].hint}</p></div>`;
}

function renderResult(root) {
  const box = $('#map-result', root);
  const r = st.result;
  if (!r) { box.innerHTML = '<h3>Resultado</h3><p class="muted">Cole o texto de um waystone (Ctrl+C no jogo) e clique em Analisar.</p>'; return; }
  const unknown = Array.isArray(r.unknown) ? r.unknown : [];
  if (!r.rows.length) { box.innerHTML = `<h3>Resultado</h3><p class="muted">Nenhum mod de waystone reconhecido.</p>${unknownList(unknown)}`; return; }
  const { base, all, overall } = r;
  const minEle = (o) => Math.min(o.maxHit.Fire, o.maxHit.Cold, o.maxHit.Lightning);
  const delta = (a, b) => (b > 0 && Math.abs(1 - a / b) >= 0.005 ? ` <small class="${a < b ? 'down' : 'up'}">${pct(1 - a / b)}</small>` : '');
  box.innerHTML = `
    ${verdict(r, overall)}
    <div class="map-nums">
      <div><span>Effective Hit Pool</span><b>${NF.format(all.ehp)}</b>${delta(all.ehp, base.ehp)}</div>
      <div><span>Maior hit físico</span><b>${NF.format(all.maxHit.Physical)}</b>${delta(all.maxHit.Physical, base.maxHit.Physical)}</div>
      <div><span>Maior hit elemental</span><b>${NF.format(minEle(all))}</b>${delta(minEle(all), minEle(base))}</div>
      <div><span>Maior hit de caos</span><b>${NF.format(all.maxHit.Chaos)}</b>${delta(all.maxHit.Chaos, base.maxHit.Chaos)}</div>
      <div><span>DPS</span><b>${NF.format(all.dps)}</b>${delta(all.dps, base.dps)}</div>
    </div>
    <ul class="map-mods">${[...r.rows].sort((a, b) => b.sev - a.sev).map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(x.line)}<small>${esc(x.why.join(' · ') || 'sem efeito relevante nos números do PoB')}</small></span></li>`).join('')}</ul>
    ${unknownList(unknown)}`;
}

async function analyze(root) {
  st.text = $('#map-text', root).value;
  const ev = await engine.call('map_eval', { text: st.text, tier: st.tier });
  st.tier = ev.tier; $('#map-tier', root).value = ev.tier;
  st.result = ev;
  renderResult(root);
}

function renderRank(root) {
  const box = $('#map-rank', root);
  const R = st.rank;
  if (!R) { box.innerHTML = ''; return; }
  if (R.loading) { box.innerHTML = `<div class="pw-progress"><i style="width:${R.progress}%"></i></div><p class="muted">Calculando cada mod com o PoB2…</p>`; return; }
  const ranked = mods.map((m) => ({ m, ...(R.each[m.name] || { sev: 0, why: [] }) })).sort((a, b) => b.sev - a.sev || a.m.name.localeCompare(b.m.name));
  const tiers = [
    { max: 0, title: 'Sem mods que pesam', sub: 'Exclui todo mod reconhecido que pesa para esta build' },
    { max: 1, title: 'Até "Atenção"', sub: 'Exclui os perigosos e os impossíveis' },
    { max: 2, title: 'Até "Perigoso"', sub: 'Exclui só o que a build não faz' },
  ].map((t) => ({ ...t, excl: ranked.filter((x) => x.sev > t.max).map((x) => x.m) }));
  box.innerHTML = `
    <div class="map-regex">${tiers.map((t, i) => {
      const r = regexFor(t.excl);
      return `<section class="rx">
        <header><h4>${esc(t.title)}</h4><small>${esc(t.sub)} · ${t.excl.length} de ${mods.length} mods do PoB2</small></header>
        ${t.excl.length ? `<div class="rx-row"><code id="rx-${i}">${esc(r.text)}</code><button type="button" class="btn sm" data-copy="rx-${i}">Copiar</button></div>
        ${r.over ? '<p class="warn-note">Passou de 250 caracteres (limite da busca do jogo): os últimos mods ficaram de fora.</p>' : ''}` : '<p class="muted">Nenhum mod para excluir: qualquer waystone serve.</p>'}
      </section>`;
    }).join('')}</div>
    <details class="map-all"><summary>Ver todos os mods (${ranked.length})</summary>
      <ul class="map-mods">${ranked.map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(x.m.lines[0].replace(/\^\d/g, '').replace(/\+?\(%d to %d\)%%|\+?%d%%/g, 'X%').replace(/%d/g, 'X'))}<small>${esc(x.why.join(' · ') || 'sem efeito relevante')} · busca: “${esc(x.m.token)}”</small></span></li>`).join('')}</ul>
    </details>`;
}

async function rank(root) {
  await loadMods();
  st.rank = { loading: true, progress: 0, each: {} };
  renderRank(root);
  let from = 1;
  while (from) {
    const r = await engine.call('map_rank', { from, count: 15, tier: st.tier });
    Object.assign(st.rank.each, r.each);
    st.rank.progress = Math.round(((r.next || r.total + 1) - 1) / r.total * 100);
    renderRank(root);
    from = r.next;
  }
  st.rank.loading = false;
  renderRank(root);
}

export async function renderMaps(root, c) {
  ctx = c;
  root.innerHTML = `
    <div class="ev-head"><div><span class="eyebrow">Mods de waystone contra a sua build</span><h2>Mapas</h2></div>
      <label class="row">Tier <select id="map-tier">${Object.entries(TIER_PT).map(([k, v]) => `<option value="${k}" ${k === st.tier ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <div class="maps-layout">
      <section class="panel">
        <h3>Analisar um waystone</h3>
        <textarea id="map-text" rows="12" placeholder="Passe o mouse no waystone no jogo, aperte Ctrl+C e cole aqui">${esc(st.text)}</textarea>
        <div class="row"><button type="button" class="btn primary sm" data-map="analyze">Analisar</button><button type="button" class="btn sm" data-map="clear">Limpar</button></div>
      </section>
      <section class="panel" id="map-result" aria-live="polite"></section>
    </div>
    <section class="panel map-rank-panel">
      <div class="row spread"><div><h3>Regex por dificuldade</h3><p class="muted">Classifica para esta build os mods de waystone que o PoB2 conhece e gera buscas para o stash (Ctrl+F). Só aparecem waystones sem os mods excluídos. Mods que o PoB2 não modela não entram nas buscas.</p></div>
        <button type="button" class="btn primary sm" data-map="rank">${st.rank ? 'Recalcular' : 'Gerar regex'}</button></div>
      <div id="map-rank"></div>
    </section>`;
  renderResult(root);
  renderRank(root);
  root.onclick = async (e) => {
    const b = e.target.closest('[data-map], [data-copy]');
    if (!b) return;
    try {
      if (b.dataset.map === 'analyze') await analyze(root);
      if (b.dataset.map === 'clear') { st.text = ''; st.result = null; $('#map-text', root).value = ''; renderResult(root); }
      if (b.dataset.map === 'rank') await rank(root);
      if (b.dataset.copy) {
        const el = $('#' + b.dataset.copy, root);
        try { await navigator.clipboard.writeText(el.textContent); ctx.toast('Regex copiado'); } catch { getSelection().selectAllChildren(el); ctx.toast('Selecionado: aperte Ctrl+C para copiar'); }
      }
    } catch (er) { ctx.toast(String(er?.message || er).split('\n')[0], false, true); }
  };
  $('#map-tier', root).onchange = (e) => { st.tier = e.target.value; st.rank = null; renderRank(root); if (st.result) analyze(root); };
}

// the build changed: rankings and results computed for the old one no longer apply
export function mapsBuildChanged() { st.rank = null; st.result = null; }
