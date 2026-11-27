// League 3.30 view: patch pillars, 20 meta builds (open in the tree), practice-run benchmark.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (p) => (p ? '../' + p.replace('assets/images/', 'assets/web/').replace(/\.png$/, p.includes('POELogo') ? '.webp' : '.jpg') : '');
const secs = (t) => t.split(':').map(Number).reduce((a, v) => a * 60 + v, 0);
const hm = (s) => `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;

const TONE = (status) => (/^(BUFF|TOP|NEW)/.test(status) ? 'up' : /^NERF/.test(status) ? 'down' : 'steady');
const TONE_LABEL = { up: 'Em alta', steady: 'Estável', down: 'Em baixa' };
const TONE_ICON = {
  up: '<path d="M7 17 17 7M9 7h8v8"/>',
  steady: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  down: '<path d="M7 7l10 10M17 9v8H9"/>',
};

let cache = null;
let filter = 'all';

export async function renderMeta(root, { openInTree }) {
  if (!cache) {
    root.innerHTML = '<div class="loading" role="status">Carregando dados da liga…</div>';
    try {
      const [builds, patch, runs] = await Promise.all(['top_builds_meta', 'patch_330_changes', 'practice_runs_330'].map((f) => fetch(`../assets/data/${f}.json`).then((r) => { if (!r.ok) throw new Error(f); return r.json(); })));
      cache = { builds, patch, runs };
    } catch (e) {
      root.innerHTML = `<div class="empty-state"><h2>Dados da liga indisponíveis</h2><p>Não encontrei ${esc(e.message)}.json em assets/data.</p></div>`;
      return;
    }
  }
  const { builds, patch, runs } = cache;
  const counts = { all: builds.length, up: 0, steady: 0, down: 0 };
  builds.forEach((b) => counts[TONE(b.status_330)]++);
  const shown = builds.filter((b) => filter === 'all' || TONE(b.status_330) === filter);
  const sorted = [...runs].sort((a, b) => secs(a.total_time) - secs(b.total_time));
  const top = sorted.slice(0, 12);
  const max = secs(top[top.length - 1].total_time);
  const median = secs(sorted[Math.floor(sorted.length / 2)].total_time);

  root.innerHTML = `
  <div class="meta-wrap">
    <section class="league-hero">
      <img class="hero-bg" src="${img('assets/images/CovensofUmbra_KeyArt.png')}" alt="" width="2200" height="1237" fetchpriority="high">
      <div class="hero-copy">
        <img class="hero-logo" src="${img('assets/images/CovensofUmbra_POELogo.png')}" alt="Path of Exile: Covens of Umbra" width="900" height="404">
        <p class="eyebrow">Patch ${esc(patch.version)} · ${esc(patch.launch_date)}</p>
        <p class="lede">${esc(patch.hero_statement)}</p>
        <a class="btn" href="${esc(patch.forum_url)}" target="_blank" rel="noopener">Notas oficiais do patch</a>
      </div>
    </section>

    <section class="meta-section" aria-labelledby="h-builds">
      <div class="section-head">
        <div><p class="eyebrow">Ligas 3.23 – 3.29</p><h2 id="h-builds">20 builds dominantes e o que muda na 3.30</h2></div>
        <div class="seg" role="radiogroup" aria-label="Filtrar por impacto">
          ${['all', 'up', 'steady', 'down'].map((k) => `<button type="button" role="radio" aria-checked="${filter === k}" data-filter="${k}">${k === 'all' ? 'Todas' : TONE_LABEL[k]} <span class="num">${counts[k]}</span></button>`).join('')}
        </div>
      </div>
      <div class="build-grid">
        ${shown.map((b) => { const t = TONE(b.status_330); return `
        <article class="mb tone-${t}">
          <header>
            <span class="rank num">${String(b.rank).padStart(2, '0')}</span>
            <span class="tier" title="Tier como league starter">${esc(b.tier_starter)}</span>
          </header>
          <h3>${esc(b.name)}</h3>
          <p class="mb-sub">${esc(b.ascendancy)} · ${esc(b.archetype)}</p>
          <p class="status"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TONE_ICON[t]}</svg>${esc(b.status_label)}</p>
          <p class="mb-sum">${esc(b.summary)}</p>
          <details><summary>Detalhes da mecânica</summary><ul>${b.mechanics_details.map((m) => `<li>${esc(m)}</li>`).join('')}</ul><p class="muted">${esc(b.leagues_usage_detail)}</p></details>
          <footer><button type="button" class="btn sm" data-open="${esc(b.primary_class)}|${esc(b.ascendancy)}">Abrir ${esc(b.ascendancy)} na árvore</button></footer>
        </article>`; }).join('')}
      </div>
    </section>

    <section class="meta-section" aria-labelledby="h-runs">
      <div class="section-head"><div><p class="eyebrow">Benchmark pré-liga · ${runs.length} corridas</p><h2 id="h-runs">Do zero aos bosses do Atlas</h2></div>
      <p class="muted">Tempo total até matar Eater &amp; Exarch. Mediana de todas as corridas: <b class="num">${hm(median)}</b>.</p></div>
      <figure class="runs">
        <figcaption class="sr-only">As 12 corridas mais rápidas, em horas e minutos.</figcaption>
        <ol>${top.map((r) => { const s = secs(r.total_time); return `
          <li class="${r.is_fastest ? 'fastest' : ''}">
            <span class="run-label"><b>${esc(r.build)}</b><small>${esc(r.ascendancy)} · ${esc(r.player)}</small></span>
            <span class="run-bar" style="--w:${(s / max).toFixed(3)}"><i></i></span>
            <span class="run-time num">${hm(s)}</span>
          </li>`; }).join('')}</ol>
      </figure>
    </section>

    <section class="meta-section" aria-labelledby="h-patch">
      <div class="section-head"><div><p class="eyebrow">O que mudou</p><h2 id="h-patch">Pilares da 3.30</h2></div></div>
      <div class="pillars">
        ${patch.major_pillars.map((p) => `
        <article class="pillar">
          ${p.image ? `<img src="${img(p.image)}" alt="" loading="lazy" width="1400" height="788">` : ''}
          <div class="pillar-body">
            <span class="tag">${esc(p.tag)}</span>
            <h3>${esc(p.title)}</h3>
            <p>${esc(p.description)}</p>
            ${p.subsections?.length ? `<details><summary>${p.subsections.length} pontos-chave</summary>${p.subsections.map((s) => `<h4>${esc(s.title)}</h4><p>${esc(s.text)}</p>`).join('')}</details>` : ''}
          </div>
        </article>`).join('')}
      </div>
    </section>
  </div>`;

  root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; renderMeta(root, { openInTree }); }));
  root.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { const [c, a] = b.dataset.open.split('|'); openInTree(c, a); }));
}
