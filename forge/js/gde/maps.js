// Mapas tab: Guia do Exilado's map tools (src/app/pages/maps, MIT) merged with Umbra's PoB2 waystone evaluation.
// GdE part (works without the engine): Meus critérios (skulls = avoid, stars = farm interest), RegEx (stash search from
// both criteria), Waystone (paste the Ctrl+C text for GdE's verdict, instead of GdE's in-game popup), Perfis (risk and
// farm profiles with new/rename/delete/export/import) and Atlas (map and boss list).
// Umbra part (only with the engine): the pasted waystone rated against the open build by PoB2 (api.map_eval), and each
// PoB2 affix rated alone (api.map_rank), which can fill the skulls of the risk profile.
// Dropped from GdE: map History and Atlas run stats (need Client.txt), overlay settings and the popup hotkey.
import { engine } from '../engine.js';
import * as M from './map-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';
import { copyText } from './clip.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LEVELS = [1, 2, 3];
const SKULL_TITLE = { 1: 'Atenção', 2: 'Perigoso', 3: 'Evitar' };
const STAR_TITLE = { 1: 'Interessante', 2: 'Desejável', 3: 'Prioritário' };
const STATUS = { good: 'Bom', low: 'Risco baixo', mid: 'Risco médio', high: 'Risco alto' };
const DEFAULT_OPTS = { avoid: true, avoidSkulls: 3, find: true, minStars: 1, all: false };

// Umbra's PoB2 severity (api.map_eval / map_rank): 0 Tranquilo .. 3 Impossível
const SEV = [
  { key: 'ok', label: 'Tranquilo', hint: 'Quase não muda nada para esta build.' },
  { key: 'warn', label: 'Atenção', hint: 'Perde um pouco de defesa ou dano.' },
  { key: 'risk', label: 'Perigoso', hint: 'Perda grande: jogue com cuidado.' },
  { key: 'deadly', label: 'Impossível', hint: 'A build não faz este waystone.' },
];
const TIER_PT = { HIGH: 'Waystone T11–16', MED: 'Waystone T6–10', LOW: 'Waystone T1–5' };
const NF = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const pct = (v) => `${v > 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(0)}%`;

// Module state survives tab switches (renderMaps runs on every visit).
const S = {
  view: 'criteria', adding: null, pickQuery: '', catalogOpen: false, filter: '', type: 'all', showLegacy: false,
  opts: { ...DEFAULT_OPTS, ...load('mapsearch.v2', {}) }, regexOpen: false,
  form: null, manage: null, renaming: null,
  way: '', expanded: false,
  tier: 'HIGH', pob: null, rank: null, // PoB2 results for the open build
  atlasQ: '', atlasSel: null,
};
let defs = null; let tokens = null; let atlas = null;
let mi = (() => {
  const def = M.DEFAULT_MAPINFO(), saved = load('mapinfo', {});
  // keep a saved field only when it has the default's shape (null ranks would break rankOf)
  for (const [k, v] of Object.entries(saved)) if (typeof v === typeof def[k] && (v === null) === (def[k] === null)) def[k] = v;
  return def;
})();
let root = null; let ctx = null;

function setMi(next) {
  mi = next;
  if (!save('mapinfo', mi)) ctx?.toast('Não foi possível salvar (armazenamento do navegador indisponível).', false, true);
  paint();
}
const setRank = (id, rank) => setMi({ ...mi, ranks: { ...mi.ranks, [id]: rank } });
const setInterest = (id, v) => setMi({ ...mi, interest: { ...mi.interest, [id]: v } });

/** All mods with the player's skulls and stars (MapsComponent.all). */
function all() {
  return defs.filter((m) => S.showLegacy || !m.legacy).map((m) => ({
    ...m, label: M.labelOf(m.id), example: M.exampleOf(m), skulls: M.skullsOf(M.rankOf(mi, m.id)), interest: M.interestOf(mi, m.id),
  }));
}
const byLabel = (a, b) => a.label.localeCompare(b.label, 'pt-BR');

// ---------------------------------------------------------------- small pieces
const skullBtns = (m, size = 20) => `<span class="mp-rate">${LEVELS.map((n) => `<button type="button" class="mp-sk" aria-pressed="${m.skulls >= n}" data-act="skull" data-id="${m.id}" data-n="${n}" title="${SKULL_TITLE[n]}" aria-label="${n} caveira(s): ${SKULL_TITLE[n]}">${gi('skull', size, 1.7)}</button>`).join('')}</span>`;
const starBtns = (m) => `<span class="mp-rate">${LEVELS.map((n) => `<button type="button" class="mp-st" aria-pressed="${m.interest >= n}" data-act="star" data-id="${m.id}" data-n="${n}" title="${STAR_TITLE[n]}" aria-label="${n} estrela(s): ${STAR_TITLE[n]}">${m.interest >= n ? '★' : '☆'}</button>`).join('')}</span>`;
const minInput = (m) => `<label class="mp-min" title="Valor mínimo da propriedade no waystone. Vazio: qualquer valor acima de zero."><input type="number" min="0" max="199" data-min="${m.prop}" data-id="${m.id}" data-in="min-${m.id}" value="${mi.mins?.[m.prop] || ''}" placeholder="—"><span>mín. %</span></label>`;
const profSelect = (k) => `<select data-prof="${k}" aria-label="${k === 'build' ? 'Perfil de risco' : 'Perfil de farm'}">${M.profileNames(mi, k).map((n) => `<option ${n === M.activeName(mi, k) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;

// ---------------------------------------------------------------- Meus critérios
function picker(kind) {
  const q = S.pickQuery.trim().toLowerCase();
  const list = all().filter((m) => (kind === 'danger' ? !m.prop && m.skulls === 0 : m.interest === 0))
    .filter((m) => !q || m.label.toLowerCase().includes(q) || m.example.toLowerCase().includes(q)).sort(byLabel).slice(0, 80);
  return `<div class="mp-picker"><input type="search" class="rx-search" data-in="pick" placeholder="Buscar modificador..." value="${esc(S.pickQuery)}">
    <div class="mp-pick-list" data-scroll="pick">${list.map((m) => `<button type="button" data-act="add" data-id="${m.id}"><span>${esc(m.label)}</span><small>${esc(M.TYPE_LABELS[m.type])}</small></button>`).join('') || '<p class="muted">Nada encontrado.</p>'}</div></div>`;
}
function critCol(kind) {
  const danger = kind === 'danger';
  const list = danger ? all().filter((m) => !m.prop && m.skulls > 0).sort((a, b) => b.skulls - a.skulls || byLabel(a, b))
    : all().filter((m) => m.interest > 0).sort((a, b) => b.interest - a.interest || byLabel(a, b));
  return `<div class="mp-col">
    <div class="mp-grp-head ${danger ? 'danger' : 'want'}"><h3>${gi(danger ? 'skull' : 'star', 22)} ${danger ? 'Evitar modificadores' : 'Procurar modificadores'}</h3>
      <button type="button" class="btn sm" data-act="pick-open" data-kind="${kind}" aria-expanded="${S.adding === kind}">+ Adicionar</button></div>
    <div class="mp-col-prof"><span class="label">${danger ? 'Perfil de risco' : 'Perfil de farm'}</span>${profSelect(danger ? 'build' : 'farm')}</div>
    ${S.adding === kind ? picker(kind) : ''}
    ${list.map((m) => `<div class="mp-crit"><span class="mp-label">${esc(m.label)}</span>${!danger && m.prop ? minInput(m) : ''}${danger ? skullBtns(m, 22) : starBtns(m)}
      <button type="button" class="rx-x" data-act="${danger ? 'skull' : 'star'}" data-id="${m.id}" data-n="${danger ? m.skulls : m.interest}" title="Remover" aria-label="Remover ${esc(m.label)}">×</button></div>`).join('')
      || `<p class="muted">${danger ? 'Nenhum modificador a evitar. Use Adicionar.' : 'Nenhum modificador procurado. Use Adicionar.'}</p>`}
  </div>`;
}
function catalog() {
  const q = S.filter.trim().toLowerCase();
  const rows = all().filter((m) => (S.type === 'all' || m.type === S.type) && (!q || m.label.toLowerCase().includes(q) || m.example.toLowerCase().includes(q))).sort(byLabel);
  return `<div class="mp-catalog">
    <div class="mp-cat-bar"><input type="search" class="rx-search" data-in="filter" placeholder="Filtrar modificadores…" value="${esc(S.filter)}">
      <label class="mp-check" title="Mods que não rolam mais nos waystones atuais (conferido no poe2db). Ficam fora da busca."><input type="checkbox" data-opt="legacy" ${S.showLegacy ? 'checked' : ''}> Mods de versões antigas</label></div>
    <div class="seg mp-types" role="group" aria-label="Tipo">${['all', ...M.MAP_MOD_TYPES].map((t) => `<button type="button" aria-pressed="${S.type === t}" data-act="type" data-v="${t}">${t === 'all' ? 'Todos' : M.TYPE_LABELS[t]}</button>`).join('')}</div>
    <div class="mp-cat-list" data-scroll="cat">${rows.map((m) => `<div class="mp-crit${M.isHidden(mi, m.id) ? ' off' : ''}">
        <span class="mp-label">${esc(m.label)}${m.example ? `<small>${esc(m.example)}</small>` : ''}</span>
        ${m.prop ? minInput(m) : skullBtns(m)}${starBtns(m)}
        ${m.prop ? '<span class="rx-x"></span>' : `<button type="button" class="rx-x" data-act="hide" data-id="${m.id}" aria-pressed="${M.isHidden(mi, m.id)}" title="${M.isHidden(mi, m.id) ? 'Escondido na avaliação do waystone (clique para mostrar)' : 'Aparece na avaliação do waystone (clique para esconder)'}">${M.isHidden(mi, m.id) ? '◌' : '◉'}</button>`}
      </div>`).join('') || '<p class="muted">Nenhum modificador com esse filtro.</p>'}</div></div>`;
}
const criteriaView = () => `<section class="panel"><p class="muted">Personalize os mapas para sua build e seu farm.</p>
  <div class="mp-cols">${critCol('danger')}${critCol('want')}</div>
  <p class="muted">Todos os demais modificadores continuam neutros automaticamente.</p>
  <button type="button" class="mp-toggle" data-act="catalog" aria-expanded="${S.catalogOpen}">${gi('sliders', 18)} Catálogo completo de modificadores ${gi('chevronDown', 16)}</button>
  ${S.catalogOpen ? catalog() : ''}</section>`;

// ---------------------------------------------------------------- RegEx (Busca rápida)
const search = () => M.searchBy(mi, defs, tokens, S.opts);
const labels = (ids) => ids.map(M.labelOf).join(', ');
function searchView() {
  const o = S.opts;
  const s = search();
  const avoidNames = all().filter((m) => !m.prop && m.skulls >= o.avoidSkulls).map((m) => m.label);
  const wantNames = all().filter((m) => m.interest >= o.minStars).map((m) => m.label);
  const skipped = s.noToken.length || s.cut.length ? `<p class="mp-warn">Ficaram de fora: ${esc(labels([...s.noToken, ...s.cut]))}.</p>` : '';
  const box = (on, key, icon, title, sub, body) => `<div class="mp-box${on ? '' : ' off'}">
    <button type="button" class="mp-head" role="switch" aria-checked="${on}" data-act="opt" data-k="${key}"><span class="rx-box">${on ? gi('check', 12, 2.8) : ''}</span>${gi(icon, 22)}<span><b>${title}</b><small>${sub}</small></span></button>
    ${on ? body : ''}</div>`;
  return `<div class="mp-profbar"><label>${gi('shield', 17)} <span class="label">Perfil de risco</span> ${profSelect('build')}</label><label>${gi('coins', 17)} <span class="label">Perfil de farm</span> ${profSelect('farm')}</label></div>
  <section class="panel"><div class="mp-cols">
    ${box(o.avoid, 'avoid', 'skull', 'Evitar mapas', 'Evita modificadores prejudiciais à sua build.', `<span class="label">Excluir a partir de</span>
      <div class="seg" role="group" aria-label="Caveiras">${LEVELS.map((n) => `<button type="button" aria-pressed="${o.avoidSkulls === n}" data-act="setopt" data-k="avoidSkulls" data-v="${n}" aria-label="${n} caveira(s)">${gi('skull', 18, 1.7).repeat(n)}</button>`).join('')}</div>
      <p class="muted">${esc(avoidNames.join(', ') || 'Nenhum modificador com essa quantidade de caveiras. Marque em Meus critérios.')}</p>`)}
    ${box(o.find, 'find', 'star', 'Procurar mapas', 'Prioriza modificadores importantes para seu farm.', `<span class="label">Interesse mínimo</span>
      <div class="seg" role="group" aria-label="Estrelas">${LEVELS.map((n) => `<button type="button" aria-pressed="${o.minStars === n}" data-act="setopt" data-k="minStars" data-v="${n}" aria-label="${n} estrela(s)">${'☆'.repeat(n)}</button>`).join('')}</div>
      <div class="mp-radios"><label><input type="radio" name="mp-all" data-opt="any" ${!o.all ? 'checked' : ''}> Pelo menos um modificador procurado</label>
      <label><input type="radio" name="mp-all" data-opt="all" ${o.all ? 'checked' : ''}> Todos os modificadores procurados</label></div>
      <p class="muted">${esc(wantNames.join(', ') || 'Nenhum modificador com essa quantidade de estrelas. Marque em Meus critérios.')}</p>`)}
  </div>
  <div class="mp-result"><h3>Resumo da busca</h3>
    ${!o.avoid && !o.find ? '<p class="muted">Ative pelo menos um critério acima.</p>' : ''}
    ${o.avoid ? `<p>✓ Mapas sem modificadores de ${o.avoidSkulls} caveira(s) ou mais.</p>` : ''}
    ${o.find ? `<p>✓ ${o.all ? 'Com todos os modificadores' : 'Com pelo menos um dos modificadores'} marcados com ${o.minStars} estrela(s) ou mais.</p>` : ''}
    <button type="button" class="mp-toggle" data-act="regex" aria-expanded="${S.regexOpen}"><code>&lt;/&gt;</code> Detalhes da Regex ${gi('chevronDown', 16)}</button>
    ${S.regexOpen ? `<div class="rx-out${s.text ? '' : ' empty'}">${esc(s.text || 'Nada para buscar ainda: dê notas de perigo, estrelas ou valores mínimos.')}</div>
      <div class="rx-count${s.text.length > M.SEARCH_LIMIT ? ' over' : ''}">${s.text.length} / ${M.SEARCH_LIMIT}</div>
      <p class="muted">No stash ou no vendedor: Ctrl+F e cole. Os waystones que não batem a busca ficam apagados. Confira no jogo na primeira vez.</p>` : ''}
    ${skipped}
    <button type="button" class="btn primary rx-wide" data-act="copy-search" ${s.text ? '' : 'disabled'}>${gi('copy', 18)} Copiar busca</button>
  </div></section>`;
}

// ---------------------------------------------------------------- Waystone (paste) + PoB2 build evaluation
function gdeVerdict() {
  const item = M.parseItemText(S.way, defs);
  if (!S.way.trim()) return '<p class="muted">Cole o texto de um waystone para ver o veredito pelos seus critérios.</p>';
  if (!item) return '<p class="muted">Não parece um item do jogo: copie com Ctrl+C (ou Ctrl+Alt+C) com o mouse sobre o waystone.</p>';
  if (!M.isMap(item)) return '<p class="muted">Este item não é um waystone.</p>';
  const mp = M.mapInfoOf(mi, defs, item);
  const v = M.verdictOf(mp, mi.hideNeutral);
  const icon = v.kind === 'good' ? gi('check', 22, 2) : v.kind === 'high' ? gi('skull', 22, 1.7) : '⚠';
  const modBtn = (m, stars) => `<button type="button" class="mp-mm rank-${m.rank}" data-act="cycle" data-id="${m.id}" title="Clique para mudar a nota (0–4)">
    <span class="mp-dot"></span><span class="mp-label">${stars ? `<span class="mp-stars">${'★'.repeat(Math.min(3, m.interest || 0))}</span> ` : ''}${esc(m.label)}</span>${m.value ? `<span class="mp-val">${esc(m.value)}</span>` : ''}</button>`;
  const more = v.rest.length || mp.unknown.length || v.wanted.length;
  return `<div class="mp-verdict st-${v.kind}">
    <span class="mp-badge">${icon} ${STATUS[v.kind]}</span>
    <div class="mp-line"><b>Waystone${mp.tier ? ` Tier ${mp.tier}` : ''}</b>${mp.corrupted ? '<span class="mp-bad">Corrupted</span>' : ''}</div>
    ${v.stats.length ? `<div class="mp-vstats">${v.stats.map((x) => `<div class="${x.ok === false ? 'low' : ''}"><b>${esc(x.value)}</b><span>${x.label}</span></div>`).join('')}</div>` : ''}
    ${v.key.length || v.farmHits ? `<div class="mp-vlines">
      ${v.kind === 'low' ? `<div class="bad">${gi('skull', 20, 1.6)} ${v.key.length} modificador(es) leve(s) de atenção</div>`
        : v.kind === 'high' ? `<div class="bad">${gi('skull', 20, 1.6)} ${v.key.length} modificador(es) perigoso(s)</div><div class="mp-names">${esc(v.key.map((m) => m.label).join(' • '))}</div>`
        : v.key.map((m) => `<div class="bad">${gi('skull', 20, 1.6)} <span class="mp-label">${esc(m.label)}</span>${m.value ? `<span class="mp-val">${esc(m.value)}</span>` : ''}</div>`).join('')}
      ${v.farmHits ? `<div class="star"><span>★</span> ${v.farmHits} critério(s) de farm atendido(s)</div>` : ''}</div>` : ''}
    ${more ? `<button type="button" class="mp-toggle" data-act="expand" aria-expanded="${S.expanded}">${S.expanded ? 'Recolher' : 'Ver todos os modificadores'} ${gi('chevronDown', 16)}</button>` : ''}
    ${S.expanded ? `<div class="mp-mods">${v.key.map((m) => modBtn(m)).join('')}${v.wanted.map((m) => modBtn(m, true)).join('')}${v.rest.map((m) => modBtn(m)).join('')}
      ${mp.unknown.map((u) => `<div class="mp-mm unknown">${esc(u)}</div>`).join('')}
      <p class="muted">Clique num modificador para mudar a nota (0–4).</p></div>` : ''}
  </div>`;
}

const chip = (sev) => `<span class="sev ${SEV[sev].key}">${SEV[sev].label}</span>`;
// open by default: these lines are not in the verdict, so the player must see them
const unknownList = (u) => (u.length ? `<details class="map-unknown" open><summary>${u.length} linha(s) não reconhecida(s)</summary><ul>${u.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p class="muted">O PoB2 não modela esses mods; confira na mão.</p></details>` : '');
// A partial verdict (lines PoB2 can't rate) never reassures: no "Tranquilo", and the gap is said up front.
function pobVerdict(r, overall) {
  const eyebrow = `<span class="eyebrow">Para esta build · ${esc(TIER_PT[r.tier])}</span>`;
  if (!r.partial) return `<div class="map-verdict ${SEV[overall].key}">${eyebrow}<b>${SEV[overall].label}</b><p>${SEV[overall].hint}</p></div>`;
  const gap = `Parcial: ${r.unknownCount} linha(s) não avaliada(s)`;
  if (overall === 0) return `<div class="map-verdict warn">${eyebrow}<b>${gap}</b><p>Os mods que o PoB2 conhece não pesam para esta build, mas o resto não foi calculado. Confira as linhas abaixo na mão.</p></div>`;
  return `<div class="map-verdict ${SEV[overall].key}">${eyebrow}<b>${SEV[overall].label}</b><p><strong>${gap}</strong>: o risco real pode ser maior. ${SEV[overall].hint}</p></div>`;
}
function pobResult() {
  const r = S.pob;
  if (!r) return '<p class="muted">Avalie o waystone colado com os números da build aberta (Effective Hit Pool, maior hit, DPS).</p>';
  if (r.loading) return '<p class="muted">Calculando com o PoB2…</p>';
  const unknown = Array.isArray(r.unknown) ? r.unknown : [];
  if (!r.rows.length) return `<p class="muted">Nenhum mod de waystone do PoB2 reconhecido.</p>${unknownList(unknown)}`;
  const { base, all: a, overall } = r;
  const minEle = (o) => Math.min(o.maxHit.Fire, o.maxHit.Cold, o.maxHit.Lightning);
  const delta = (x, y) => (y > 0 && Math.abs(1 - x / y) >= 0.005 ? ` <small class="${x < y ? 'down' : 'up'}">${pct(1 - x / y)}</small>` : '');
  return `${pobVerdict(r, overall)}
    <div class="map-nums">
      <div><span>Effective Hit Pool</span><b>${NF.format(a.ehp)}</b>${delta(a.ehp, base.ehp)}</div>
      <div><span>Maior hit físico</span><b>${NF.format(a.maxHit.Physical)}</b>${delta(a.maxHit.Physical, base.maxHit.Physical)}</div>
      <div><span>Maior hit elemental</span><b>${NF.format(minEle(a))}</b>${delta(minEle(a), minEle(base))}</div>
      <div><span>Maior hit de caos</span><b>${NF.format(a.maxHit.Chaos)}</b>${delta(a.maxHit.Chaos, base.maxHit.Chaos)}</div>
      <div><span>DPS</span><b>${NF.format(a.dps)}</b>${delta(a.dps, base.dps)}</div>
    </div>
    <ul class="map-mods">${[...r.rows].sort((x, y) => y.sev - x.sev).map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(x.line)}<small>${esc(x.why.join(' · ') || 'sem efeito relevante nos números do PoB')}</small></span></li>`).join('')}</ul>
    ${unknownList(unknown)}`;
}
const tplText = (l) => l.replace(/\^\d/g, '').replace(/\+?\(%d to %d\)%%|\+?%d%%/g, 'X%').replace(/%d/g, 'X');
function rankResult() {
  const R = S.rank;
  if (!R) return '';
  if (R.loading) return `<div class="pw-progress"><i style="width:${R.progress}%"></i></div><p class="muted">Calculando cada mod com o PoB2…</p>`;
  const ranked = R.mods.map((m) => ({ m, ...(R.each[m.name] || { sev: 0, why: [] }) })).sort((a, b) => b.sev - a.sev || a.m.name.localeCompare(b.m.name));
  const apply = ranked.filter((x) => x.m.gde);
  return `<p class="muted">${apply.length} de ${ranked.length} mods do PoB2 têm o mesmo texto de um modificador atual: aplicar troca as caveiras deles no perfil de risco ativo (${esc(M.activeName(mi, 'build'))}). Tranquilo = sem caveira. Os outros não têm o texto de nenhum modificador atual (vários vêm do PoE1) e ficam só como referência.</p>
    <button type="button" class="btn sm" data-act="apply-rank" ${apply.length ? '' : 'disabled'}>${gi('skull', 16)} Aplicar caveiras ao perfil de risco</button>
    <ul class="map-mods">${ranked.map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(tplText(x.m.lines[0]))}<small>${esc(x.why.join(' · ') || 'sem efeito relevante')}${x.m.gde ? ` · critério: ${esc(M.labelOf(x.m.gde))}` : ''}</small></span></li>`).join('')}</ul>`;
}
function waystoneView() {
  const pob = engine ? `<section class="panel mp-pob"><div class="mp-pob-head"><div><span class="eyebrow">Umbra · PoB2</span><h3>Para a build aberta</h3></div>
      <label class="row">Tier <select data-tier>${Object.entries(TIER_PT).map(([k, v]) => `<option value="${k}" ${k === S.tier ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <button type="button" class="btn primary sm" data-act="pob-eval" ${S.way.trim() ? '' : 'disabled'}>Avaliar com o PoB2</button></div>
      <div aria-live="polite">${pobResult()}</div>
      <div class="mp-pob-head"><div><h3>Caveiras pela build</h3><p class="muted">Classifica sozinho cada mod de waystone que o PoB2 conhece, contra esta build.</p></div>
      <button type="button" class="btn sm" data-act="pob-rank">${S.rank ? 'Recalcular' : 'Classificar mods'}</button></div>
      <div aria-live="polite">${rankResult()}</div></section>`
    : '<p class="muted">Abra o app Umbra Forge 2 para avaliar o waystone também com os números da sua build (PoB2).</p>';
  return `<div class="maps-layout">
    <section class="panel"><h3>Colar waystone</h3>
      <textarea data-in="way" rows="14" placeholder="Passe o mouse no waystone no jogo, aperte Ctrl+C e cole aqui">${esc(S.way)}</textarea>
      <div class="row"><button type="button" class="btn sm" data-act="way-clear">Limpar</button>
      <label class="mp-check"><input type="checkbox" data-opt="neutral" ${mi.hideNeutral ? 'checked' : ''}> Esconder modificadores neutros</label></div>
    </section>
    <section class="panel" aria-live="polite"><h3>Pelos seus critérios</h3>${gdeVerdict()}</section>
  </div>${pob}
  <p class="muted mp-note">O popup no jogo, o atalho de teclado e o histórico de passadas (lido do Client.txt) ficam para uma próxima fase.</p>`;
}

// ---------------------------------------------------------------- Perfis
function profCol(k) {
  const f = S.form?.kind === k ? S.form : null;
  const form = f ? `<div class="mp-form">${f.action === 'new'
    ? `<input type="text" maxlength="40" data-in="form" placeholder="Nome do perfil (ex.: Minha build)" value="${esc(f.text)}">
       ${k === 'farm' ? `<select data-preset>${[...M.FARM_PRESETS.map((p) => [p.id, p.label]), ['copy', 'Copiar o perfil atual']].map(([id, l]) => `<option value="${id}" ${f.preset === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}`
    : `<textarea rows="3" data-in="form" placeholder="Cole aqui o perfil exportado">${esc(f.text)}</textarea>`}
    <div class="row"><button type="button" class="btn primary sm" data-act="form-ok">${f.action === 'new' ? 'OK' : 'Importar'}</button><button type="button" class="btn sm" data-act="form-cancel" aria-label="Cancelar">✕</button></div></div>` : '';
  const names = M.profileNames(mi, k);
  return `<div class="mp-pcol">
    <div class="mp-grp-head ${k === 'build' ? 'danger' : 'want'}"><h3>${gi(k === 'build' ? 'skull' : 'star', 24, 1.6)} ${k === 'build' ? 'Perfis de risco' : 'Perfis de farm'}</h3>
      <button type="button" class="btn sm" data-act="form-new" data-kind="${k}">+ Novo</button></div>
    <p class="muted">${k === 'build' ? 'Modificadores que você quer evitar.' : 'Modificadores que você quer encontrar.'}</p>
    ${form}
    <div class="mp-plist">${names.map((n) => {
      const on = M.activeName(mi, k) === n;
      const ren = S.renaming?.kind === k && S.renaming.from === n;
      return `<div class="mp-prow${on ? ' on' : ''}" data-act="choose" data-kind="${k}" data-name="${esc(n)}" role="button" tabindex="0" aria-pressed="${on}">
        <span class="mp-mark">${on ? gi('check', 15, 2.4) : ''}</span>
        ${ren ? `<input type="text" maxlength="40" data-in="rename" data-rename value="${esc(n)}">` : `<span class="mp-pn">${esc(n)}</span>`}
        ${S.manage === k ? `<button type="button" class="rx-x" data-act="rename" data-kind="${k}" data-name="${esc(n)}" title="Renomear" aria-label="Renomear ${esc(n)}">${gi('edit', 15)}</button>
          <button type="button" class="rx-x danger" data-act="delete" data-kind="${k}" data-name="${esc(n)}" ${names.length < 2 ? 'disabled' : ''} title="Apagar" aria-label="Apagar ${esc(n)}">${gi('trash', 15)}</button>`
          : on ? '<span class="mp-act">Ativo</span>' : ''}
      </div>`;
    }).join('')}</div>
    <div class="mp-pfoot"><button type="button" data-act="form-import" data-kind="${k}">Importar</button> · <button type="button" data-act="export" data-kind="${k}">Exportar</button> ·
      <button type="button" data-act="manage" data-kind="${k}" aria-pressed="${S.manage === k}">Gerenciar</button></div>
  </div>`;
}
const profilesView = () => `<section class="panel"><div class="mp-cols">${profCol('build')}${profCol('farm')}</div></section>
  <section class="panel mp-reset"><div><b>Notas padrão</b><p class="muted">Desfaz suas notas de caveiras e estrelas e os modificadores escondidos do perfil ativo.</p></div>
    <button type="button" class="btn sm" data-act="reset">Restaurar</button></section>`;

// ---------------------------------------------------------------- Atlas (list only: run stats need Client.txt)
const bossLabel = (b) => (b ? b.replace(/\d+$/, '').split(' ').map((w) => (w === '+' || w === 'of' || w === 'the' ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ') : '');
function atlasView() {
  if (!atlas) return '<p class="muted">Carregando mapas…</p>';
  const q = S.atlasQ.trim().toLowerCase();
  const list = atlas.filter((m) => !q || m.name.toLowerCase().includes(q) || (m.boss ?? '').toLowerCase().includes(q));
  const sel = atlas.find((m) => m.id === S.atlasSel) ?? list[0];
  return `<div class="mp-atlas"><section class="panel"><input type="search" class="rx-search" data-in="atlas" placeholder="Buscar mapa ou chefe..." value="${esc(S.atlasQ)}">
      <div class="mp-atlas-rows" data-scroll="atlas">${list.map((m) => `<button type="button" class="mp-arow${sel?.id === m.id ? ' on' : ''}" data-act="atlas" data-id="${m.id}"><span>${esc(m.name)}</span><small>${esc(bossLabel(m.boss))}</small></button>`).join('') || '<p class="muted">Nenhum mapa encontrado.</p>'}</div></section>
    <section class="panel">${sel ? `<span class="eyebrow">Mapa</span><h2>${esc(sel.name)}</h2><p>${gi('skull', 18)} <b>${esc(sel.boss ? bossLabel(sel.boss) : 'Sem chefe fixo')}</b></p>` : ''}
      <p class="muted">Tempo, mortes e passadas por mapa vêm do Client.txt do jogo e ficam para uma próxima fase.</p></section></div>`;
}

// ---------------------------------------------------------------- shell
const VIEWS = [['criteria', 'sliders', 'Meus critérios'], ['search', 'search', 'RegEx'], ['waystone', 'map', 'Waystone'], ['profiles', 'shield', 'Perfis'], ['atlas', 'compass', 'Atlas']];
function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const focus = root.contains(a) && a.dataset.in ? { k: a.dataset.in, s: a.selectionStart, e: a.selectionEnd } : null;
  const scroll = Object.fromEntries([...root.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollTop]));
  const top = root.scrollTop;
  const body = !defs ? '<p class="muted">Carregando modificadores…</p>'
    : { criteria: criteriaView, search: searchView, waystone: waystoneView, profiles: profilesView, atlas: atlasView }[S.view]();
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">Perigos e interesses dos waystones · busca para o stash</span><h2>Mapas</h2></div>
    <nav class="rx-tabs" role="tablist" aria-label="Mapas">${VIEWS.map(([k, ic, l]) => `<button type="button" role="tab" aria-selected="${S.view === k}" data-act="view" data-v="${k}">${gi(ic, 17)} ${l}</button>`).join('')}</nav></div>
    ${body}`;
  root.scrollTop = top;
  for (const x of root.querySelectorAll('[data-scroll]')) x.scrollTop = scroll[x.dataset.scroll] ?? 0;
  if (focus) {
    const f = root.querySelector(`[data-in="${focus.k}"]`);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(focus.s, focus.e); } catch { /* number inputs have no caret */ } }
  }
  root.querySelector('[data-rename]')?.focus();
}

async function pobEval() {
  S.pob = { loading: true };
  paint();
  try {
    const ev = await engine.call('map_eval', { text: S.way, tier: S.tier });
    S.tier = ev.tier;
    S.pob = ev;
  } catch (er) { S.pob = null; throw er; } finally { paint(); }
}
async function pobRank() {
  const mods = (await engine.call('map_mods')).map((m) => ({ ...m, gde: M.gdeIdOfPob(m.lines, defs) }));
  S.rank = { loading: true, progress: 0, each: {}, mods };
  paint();
  try {
    let from = 1;
    while (from) {
      const r = await engine.call('map_rank', { from, count: 15, tier: S.tier });
      Object.assign(S.rank.each, r.each);
      S.rank.progress = Math.round(((r.next || r.total + 1) - 1) / r.total * 100);
      paint();
      from = r.next;
    }
    S.rank.loading = false;
  } catch (er) { S.rank = null; throw er; } finally { paint(); }
}
function applyRank() {
  const ranks = { ...mi.ranks };
  let n = 0;
  for (const m of S.rank.mods) if (m.gde) { ranks[m.gde] = M.rankOfSkulls(S.rank.each[m.name]?.sev ?? 0); n++; }
  setMi({ ...mi, ranks });
  ctx.toast(`Caveiras de ${n} modificador(es) aplicadas ao perfil "${M.activeName(mi, 'build')}".`);
}

function submitForm() {
  const f = S.form;
  if (f.action === 'new') {
    if (!f.text.trim()) return;
    S.form = null;
    setMi(M.createProfile(mi, f.kind, f.text, f.kind === 'farm' ? f.preset : undefined));
    return;
  }
  const r = M.importProfile(mi, f.kind, f.text);
  if (!r) { ctx.toast('Texto inválido: cole um perfil exportado pelo Guia.', false, true); return; }
  S.form = null;
  setMi(r.mi);
  ctx.toast(`Perfil "${r.name}" importado.`);
}
function commitRename(value) {
  const r = S.renaming;
  if (!r) return;
  S.renaming = null;
  setMi(M.renameProfile(mi, r.kind, r.from, value));
}

async function onClick(e) {
  if (S.adding && !e.target.closest('.mp-picker, [data-act="pick-open"]')) { S.adding = null; paint(); } // click outside closes "Adicionar"
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, id, kind, name } = b.dataset;
  const n = Number(b.dataset.n);
  try {
    if (act === 'view') { S.view = b.dataset.v; if (S.view === 'atlas') loadAtlas(); paint(); }
    else if (act === 'skull') setRank(id, M.rankOfSkulls(M.skullsOf(M.rankOf(mi, id)) === n ? 0 : n));
    else if (act === 'star') setInterest(id, M.interestOf(mi, id) === n ? 0 : n);
    else if (act === 'hide') setMi({ ...mi, hidden: { ...mi.hidden, [id]: !M.isHidden(mi, id) } });
    else if (act === 'pick-open') { S.pickQuery = ''; S.adding = S.adding === kind ? null : kind; paint(); root.querySelector('[data-in="pick"]')?.focus(); }
    else if (act === 'add') { S.pickQuery = ''; if (S.adding === 'danger') setRank(id, M.rankOfSkulls(1)); else setInterest(id, 1); }
    else if (act === 'catalog') { S.catalogOpen = !S.catalogOpen; paint(); }
    else if (act === 'type') { S.type = b.dataset.v; paint(); }
    else if (act === 'opt') setOpts({ [b.dataset.k]: !S.opts[b.dataset.k] });
    else if (act === 'setopt') setOpts({ [b.dataset.k]: Number(b.dataset.v) });
    else if (act === 'regex') { S.regexOpen = !S.regexOpen; paint(); }
    else if (act === 'copy-search') { const s = search(); if (s.text && (await copyText(s.text, ctx.toast))) ctx.toast('Copiado! No jogo: Ctrl+F e Ctrl+V.'); }
    else if (act === 'expand') { S.expanded = !S.expanded; paint(); }
    else if (act === 'cycle') setRank(id, (M.rankOf(mi, id) + 1) % M.RANK_COUNT);
    else if (act === 'way-clear') { S.way = ''; S.pob = null; paint(); }
    else if (act === 'pob-eval') await pobEval();
    else if (act === 'pob-rank') await pobRank();
    else if (act === 'apply-rank') applyRank();
    else if (act === 'form-new' || act === 'form-import') { S.form = { kind, action: act === 'form-new' ? 'new' : 'import', text: '', preset: 'currency' }; paint(); root.querySelector('[data-in="form"]')?.focus(); }
    else if (act === 'form-ok') submitForm();
    else if (act === 'form-cancel') { S.form = null; paint(); }
    else if (act === 'choose') { if (!e.target.closest('input')) setMi(M.switchProfile(mi, kind, name)); }
    else if (act === 'manage') { S.manage = S.manage === kind ? null : kind; S.renaming = null; paint(); }
    else if (act === 'rename') { S.renaming = { kind, from: name }; paint(); }
    else if (act === 'delete') { if (confirm(`Apagar o perfil "${name}"?`)) setMi(M.deleteProfile(mi, kind, name)); }
    else if (act === 'export') { if (await copyText(M.exportProfile(mi, kind), ctx.toast)) ctx.toast('Perfil copiado. Cole onde quiser compartilhar.'); }
    else if (act === 'reset') { if (confirm('Voltar todas as notas e modificadores ocultos para o padrão?')) setMi({ ...mi, ranks: {}, hidden: {} }); }
    else if (act === 'atlas') { S.atlasSel = id; paint(); }
  } catch (er) { ctx.toast(String(er?.message || er).split('\n')[0], false, true); }
}
function setOpts(p) {
  S.opts = { ...S.opts, ...p };
  save('mapsearch.v2', S.opts);
  paint();
}
function onInput(e) {
  const t = e.target;
  const k = t.dataset.in;
  if (k === 'pick') S.pickQuery = t.value;
  else if (k === 'filter') S.filter = t.value;
  else if (k === 'way') { S.way = t.value; S.pob = null; }
  else if (k === 'form') S.form.text = t.value;
  else if (k === 'atlas') S.atlasQ = t.value;
  else return;
  paint();
}
function onChange(e) {
  const t = e.target;
  if (t.dataset.prof) setMi(M.switchProfile(mi, t.dataset.prof, t.value));
  else if (t.dataset.min) {
    // a minimum already marks the first star (MapsComponent.setMin)
    const v = Math.max(0, Math.min(199, Math.floor(Number(t.value)) || 0));
    const next = { ...mi, mins: { ...mi.mins, [t.dataset.min]: v } };
    if (v > 0 && !M.interestOf(mi, t.dataset.id)) next.interest = { ...mi.interest, [t.dataset.id]: 1 };
    setMi(next);
  } else if (t.dataset.opt === 'legacy') { S.showLegacy = t.checked; paint(); }
  else if (t.dataset.opt === 'neutral') setMi({ ...mi, hideNeutral: t.checked });
  else if (t.dataset.opt === 'any' || t.dataset.opt === 'all') setOpts({ all: t.dataset.opt === 'all' });
  else if (t.dataset.preset !== undefined) S.form.preset = t.value;
  else if (t.dataset.tier !== undefined) { S.tier = t.value; S.pob = null; S.rank = null; paint(); }
}
function onKey(e) {
  const t = e.target;
  if (t.dataset.rename !== undefined) {
    if (e.key === 'Enter') commitRename(t.value);
    if (e.key === 'Escape') { S.renaming = null; paint(); }
  } else if (e.key === 'Enter' && t.dataset.in === 'form' && t.tagName === 'INPUT') submitForm();
  else if (e.key === 'Escape' && S.adding) { S.adding = null; paint(); }
  else if ((e.key === 'Enter' || e.key === ' ') && t.dataset.act === 'choose') { e.preventDefault(); onClick(e); }
}

async function loadAtlas() {
  if (atlas) return;
  try { atlas = (await (await fetch('../assets/gde/atlas-maps.json')).json()).maps; } catch { atlas = []; }
  paint();
}

export async function renderMaps(el, c) {
  root = el;
  ctx = c;
  el.onclick = onClick;
  el.oninput = onInput;
  el.onchange = onChange;
  el.onkeydown = onKey;
  el.onfocusout = (e) => { if (e.target.dataset?.rename !== undefined && S.renaming) commitRename(e.target.value); };
  paint();
  if (!defs) {
    try {
      defs = M.defsFrom(await (await fetch('../assets/gde/map-mods.json')).json());
      tokens = M.buildMapTokens(defs);
    } catch (er) { ctx.toast('Não foi possível ler os modificadores de mapa.', false, true); return; }
    paint();
  }
  if (S.view === 'atlas') loadAtlas();
}

// the build changed: PoB2 results computed for the old one no longer apply
export function mapsBuildChanged() { S.pob = null; S.rank = null; }
