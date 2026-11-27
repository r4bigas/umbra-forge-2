// Mapas tab: paste a map's mods to see how dangerous it is for the open build, and build stash-search regexes that
// skip the mods this build can't run. Danger comes from PoB's own calculator (api.map_eval / api.map_rank: the
// map affixes PoB knows, applied to the build) plus rules for what PoB doesn't model (reflect, no regen, no leech).
import { engine } from './engine.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SEV = [
  { key: 'ok', label: 'Tranquilo', hint: 'Quase não muda nada para esta build.' },
  { key: 'warn', label: 'Atenção', hint: 'Perde um pouco de defesa ou dano.' },
  { key: 'risk', label: 'Perigoso', hint: 'Perda grande: jogue com cuidado.' },
  { key: 'deadly', label: 'Impossível', hint: 'A build não faz este mapa.' },
];
const TIER_PT = { HIGH: 'Vermelho (T11–16)', MED: 'Amarelo (T6–10)', LOW: 'Branco (T1–5)' };
const NF = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const pct = (v) => `${v > 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(0)}%`;

let mods = null; // [{ name, kind, lines, calc, re: [RegExp], token }]
const st = { text: '', tier: 'HIGH', rank: null, result: null };
let ctx;

// PoB's tooltip templates -> regexes for the real item lines ("minus (%d to %d)%%" = "-12%")
function lineRegex(tpl) {
  const t = tpl.replace(/^\^\d/, '').replace(/minus /, '-');
  const parts = t.split(/(\+?\(%d to %d\)%%|\+?%d%%|%d)/);
  const re = parts.map((p, i) => (i % 2 ? (p.includes('%%') ? '[+-]?\\d+(?:\\.\\d+)?%' : '\\d+') : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(re.replace(/^-/, '-?'), 'i');
}
// plain words of a template (placeholders removed): where stash-search tokens can come from
const plain = (tpl) => tpl.toLowerCase().replace(/minus /, '').split(/\+?\(%d to %d\)%%|\+?%d%%|%d/).map((s) => s.replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);

// Shortest substring of an affix's text found in no other known map mod: what the in-game search matches on.
// shortcut: uniqueness is checked against the mods PoB knows; a map mod outside that list could also match a token.
function buildTokens(list) {
  const all = list.map((m) => m.lines.map((l) => plain(l).join(' ')).join(' | '));
  const STOP = /^(of|to|the|a|an|as|with|and|on|per|for|in|from|have|has|are|is) /;
  // passes from safest to loosest: start of a real word, then any word start, then anywhere
  const okStart = [(seg, k) => (k === 0 || seg[k - 1] === ' ') && !STOP.test(seg.slice(k)), (seg, k) => k === 0 || seg[k - 1] === ' ', () => true];
  for (const [i, m] of list.entries()) {
    const segs = m.lines.flatMap(plain);
    let best = null;
    for (const pass of okStart) {
      for (const seg of segs) {
        for (let len = 4; len <= Math.min(seg.length, 20); len++) {
          for (let k = 0; k + len <= seg.length; k++) {
            const sub = seg.slice(k, k + len);
            if (sub.endsWith(' ') || !pass(seg, k)) continue;
            if (all.every((t, j) => j === i || !t.includes(sub)) && (!best || sub.length < best.length)) best = sub;
          }
          if (best) break;
        }
      }
      if (best) break;
    }
    m.token = best || segs[0]?.slice(0, 18) || m.name.toLowerCase();
  }
}

async function loadMods() {
  if (mods) return mods;
  mods = await engine.call('map_mods');
  for (const m of mods) m.re = m.lines.map(lineRegex);
  buildTokens(mods);
  return mods;
}

const NOT_MOD = /^(item class|rarity|map tier|item quantity|item rarity|monster pack size|quality|item level|corrupted|unidentified|travel to|can be used|-{3,}|area level)/i;
function parseMap(text) {
  const tierN = Number(text.match(/Map Tier:\s*(\d+)/i)?.[1] || 0);
  const tier = tierN >= 11 ? 'HIGH' : tierN >= 6 ? 'MED' : tierN ? 'LOW' : null;
  const found = new Map(), unknown = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s*\((implicit|enchant|crafted|fractured)\)\s*$/i, '').trim();
    if (!line || NOT_MOD.test(line) || (/^[^:]+:\s/.test(line) && !/%/.test(line))) continue;
    const m = mods.find((x) => x.re.some((r) => r.test(line)));
    if (m) { if (!found.has(m.name)) found.set(m.name, { m, line }); }
    else if (/monster|player|unique boss|area|cursed|%/i.test(line)) unknown.push(line);
  }
  return { tier, found: [...found.values()], unknown };
}

// Severity of one affix for this build: PoB's numbers first, then what PoB can't calculate.
function severity(name, base, r) {
  const loss = (a, b) => (b > 0 ? Math.max(0, 1 - a / b) : 0);
  const ehp = loss(r.ehp, base.ehp);
  const hit = Math.max(0, ...Object.keys(base.maxHit).map((t) => loss(r.maxHit[t], base.maxHit[t])));
  const dps = loss(r.dps, base.dps);
  const def = Math.max(ehp, hit);
  let sev = Math.max(def < 0.1 ? 0 : def < 0.25 ? 1 : def < 0.45 ? 2 : 3, dps < 0.15 ? 0 : dps < 0.35 ? 1 : dps < 0.6 ? 2 : 3);
  const why = [];
  if (def >= 0.1) why.push(`defesa ${pct(def)}`);
  if (dps >= 0.15) why.push(`DPS ${pct(dps)}`);
  const hits = Object.values(base.hit).reduce((s, v) => s + v, 0) || 1;
  const share = (types) => types.reduce((s, t) => s + (base.hit[t] || 0), 0) / hits;
  const rule = (lvl, text) => { sev = Math.max(sev, lvl); why.push(text); };
  if (name === 'Punishing' && !base.minion) { const s = share(['Physical']); if (s > 0) rule(s >= 0.5 ? 3 : s >= 0.15 ? 2 : 1, `reflete dano físico (${(s * 100).toFixed(0)}% do seu hit)`); }
  if (name === 'Mirrored' && !base.minion) { const s = share(['Fire', 'Cold', 'Lightning']); if (s > 0) rule(s >= 0.5 ? 3 : s >= 0.15 ? 2 : 1, `reflete dano elemental (${(s * 100).toFixed(0)}% do seu hit)`); }
  const rec = base.regen + base.leech || 1;
  if (name === 'of Stasis' && base.regen > 0) { const s = base.regen / rec; rule(s >= 0.6 ? 3 : s >= 0.3 ? 2 : 1, `sem regeneração (${(s * 100).toFixed(0)}% da sua recuperação)`); }
  if (name === 'of Congealment' && base.leech > 0) { const s = base.leech / rec; rule(s >= 0.6 ? 2 : 1, `sem leech (${(s * 100).toFixed(0)}% da sua recuperação)`); }
  if (name === 'of Smothering') rule(1, 'menos recuperação de vida e ES');
  if (['of Drought', 'of Venom', 'of Blinding', 'of Transience', 'of Fatigue'].includes(name)) rule(1, 'incomoda; o PoB não mede o efeito');
  return { sev, why };
}

const chip = (sev) => `<span class="sev ${SEV[sev].key}">${SEV[sev].label}</span>`;
const unknownList = (u) => (u.length ? `<details class="map-unknown"><summary>${u.length} linha(s) não reconhecida(s)</summary><ul>${u.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p class="muted">O PoB não modela esses mods; confira na mão.</p></details>` : '');

function renderResult(root) {
  const box = $('#map-result', root);
  const r = st.result;
  if (!r) { box.innerHTML = '<h3>Resultado</h3><p class="muted">Cole o texto de um mapa (Ctrl+C no jogo) e clique em Analisar.</p>'; return; }
  if (!r.rows.length) { box.innerHTML = `<h3>Resultado</h3><p class="muted">Nenhum mod de mapa reconhecido.</p>${unknownList(r.unknown)}`; return; }
  const { base, all } = r.eval;
  const overall = Math.max(severity('', base, all).sev, ...r.rows.map((x) => x.sev));
  const minEle = (o) => Math.min(o.maxHit.Fire, o.maxHit.Cold, o.maxHit.Lightning);
  const delta = (a, b) => (b > 0 && Math.abs(1 - a / b) >= 0.005 ? ` <small class="${a < b ? 'down' : 'up'}">${pct(1 - a / b)}</small>` : '');
  box.innerHTML = `
    <div class="map-verdict ${SEV[overall].key}"><span class="eyebrow">Para esta build · ${esc(TIER_PT[r.tier])}</span><b>${SEV[overall].label}</b><p>${SEV[overall].hint}</p></div>
    <div class="map-nums">
      <div><span>Effective Hit Pool</span><b>${NF.format(all.ehp)}</b>${delta(all.ehp, base.ehp)}</div>
      <div><span>Maior hit físico</span><b>${NF.format(all.maxHit.Physical)}</b>${delta(all.maxHit.Physical, base.maxHit.Physical)}</div>
      <div><span>Maior hit elemental</span><b>${NF.format(minEle(all))}</b>${delta(minEle(all), minEle(base))}</div>
      <div><span>Maior hit de caos</span><b>${NF.format(all.maxHit.Chaos)}</b>${delta(all.maxHit.Chaos, base.maxHit.Chaos)}</div>
      <div><span>DPS</span><b>${NF.format(all.dps)}</b>${delta(all.dps, base.dps)}</div>
    </div>
    <ul class="map-mods">${[...r.rows].sort((a, b) => b.sev - a.sev).map((x) => `<li>${chip(x.sev)}<span class="mm-text">${esc(x.line)}<small>${esc(x.why.join(' · ') || 'sem efeito relevante nos números do PoB')}</small></span></li>`).join('')}</ul>
    ${unknownList(r.unknown)}`;
}

async function analyze(root) {
  st.text = $('#map-text', root).value;
  await loadMods();
  const p = parseMap(st.text);
  if (p.tier) { st.tier = p.tier; $('#map-tier', root).value = p.tier; }
  const ev = await engine.call('map_eval', { mods: p.found.map((f) => f.m.name), tier: st.tier });
  const rows = p.found.map((f) => ({ line: f.line, ...severity(f.m.name, ev.base, ev.each[f.m.name] || ev.base) }));
  st.result = { tier: st.tier, unknown: p.unknown, eval: ev, rows };
  renderResult(root);
}

// Stash search: "!a|b|c" keeps maps with none of the tokens; several quoted groups AND together (limit 250 chars).
function regexFor(list) {
  const groups = [];
  let cur = [];
  for (const m of list) {
    if (cur.length && `"!${[...cur, m.token].join('|')}"`.length > 120) { groups.push(cur); cur = []; }
    cur.push(m.token);
  }
  if (cur.length) groups.push(cur);
  const text = groups.map((g) => `"!${g.join('|')}"`).join(' ');
  return { text: text.length > 250 ? text.slice(0, 250) : text, over: text.length > 250 };
}

function renderRank(root) {
  const box = $('#map-rank', root);
  const R = st.rank;
  if (!R) { box.innerHTML = ''; return; }
  if (R.loading) { box.innerHTML = `<div class="pw-progress"><i style="width:${R.progress}%"></i></div><p class="muted">Calculando cada mod com o PoB…</p>`; return; }
  const ranked = mods.map((m) => ({ m, ...severity(m.name, R.base, R.each[m.name] || R.base) })).sort((a, b) => b.sev - a.sev || a.m.name.localeCompare(b.m.name));
  const tiers = [
    { max: 0, title: 'Só mapas tranquilos', sub: 'Exclui todo mod que pesa para esta build' },
    { max: 1, title: 'Até "Atenção"', sub: 'Exclui os perigosos e os impossíveis' },
    { max: 2, title: 'Até "Perigoso"', sub: 'Exclui só o que a build não faz' },
  ].map((t) => ({ ...t, excl: ranked.filter((x) => x.sev > t.max).map((x) => x.m) }));
  box.innerHTML = `
    <div class="map-regex">${tiers.map((t, i) => {
      const r = regexFor(t.excl);
      return `<section class="rx">
        <header><h4>${esc(t.title)}</h4><small>${esc(t.sub)} · ${t.excl.length} mod(s)</small></header>
        ${t.excl.length ? `<div class="rx-row"><code id="rx-${i}">${esc(r.text)}</code><button type="button" class="btn sm" data-copy="rx-${i}">Copiar</button></div>
        ${r.over ? '<p class="warn-note">Passou de 250 caracteres (limite da busca do jogo): os últimos mods ficaram de fora.</p>' : ''}` : '<p class="muted">Nenhum mod para excluir: qualquer mapa serve.</p>'}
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
    if (r.base) st.rank.base = r.base;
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
    <div class="ev-head"><div><span class="eyebrow">Mods de mapa contra a sua build</span><h2>Mapas</h2></div>
      <label class="row">Tier <select id="map-tier">${Object.entries(TIER_PT).map(([k, v]) => `<option value="${k}" ${k === st.tier ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <div class="maps-layout">
      <section class="panel">
        <h3>Analisar um mapa</h3>
        <textarea id="map-text" rows="12" placeholder="Passe o mouse no mapa no jogo, aperte Ctrl+C e cole aqui">${esc(st.text)}</textarea>
        <div class="row"><button type="button" class="btn primary sm" data-map="analyze">Analisar</button><button type="button" class="btn sm" data-map="clear">Limpar</button></div>
      </section>
      <section class="panel" id="map-result" aria-live="polite"></section>
    </div>
    <section class="panel map-rank-panel">
      <div class="row spread"><div><h3>Regex por dificuldade</h3><p class="muted">Classifica todos os mods de mapa para esta build e gera buscas para o stash (Ctrl+F). Só aparecem mapas sem os mods excluídos.</p></div>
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
