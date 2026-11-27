// Calcs charts: PoB's own numbers (api.charts) drawn as single-series horizontal bars.
// Each chart is one series (the damage types / mitigation kinds sit on the axis), so it takes one hue (brass);
// resistances use status colour with a text label, never colour alone. Every chart has a table view.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NF = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const N1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
export const fmt = (v) => (Math.abs(v) >= 1e6 ? N1.format(v / 1e6) + ' mi' : NF.format(v));

const TYPE_PT = { Physical: 'Físico', Fire: 'Fogo', Cold: 'Gelo', Lightning: 'Raio', Chaos: 'Caos' };
const MIT_PT = { PhysicalDamageReduction: 'Redução de dano físico', BlockChance: 'Block de ataques', SpellBlockChance: 'Block de feitiços',
  MeleeEvadeChance: 'Evasão (corpo a corpo)', ProjectileEvadeChance: 'Evasão (projéteis)', DeflectChance: 'Deflexão' };

// rows: [{ label, value, display, tip, status?, mark? }] on a 0..max scale
function hbars(rows, { max, title, sub, unit = '' }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  const body = rows.map((r) => {
    const w = Math.max(0, Math.min(1, r.value / top)) * 100;
    const mark = r.mark != null ? `<i class="cbar-mark" style="left:${Math.min(1, r.mark / top) * 100}%" aria-hidden="true"></i>` : '';
    return `<div class="cbar" tabindex="0" data-tip="${esc(r.tip || `${r.label}: ${r.display}`)}">
      <span class="cbar-label">${esc(r.label)}</span>
      <span class="cbar-track"><i class="cbar-fill ${r.status || ''}" style="width:${w}%"></i>${mark}</span>
      <span class="cbar-val">${esc(r.display)}${r.status ? `<small class="st ${r.status}">${r.status === 'ok' ? '✓ no máximo' : '! abaixo'}</small>` : ''}</span></div>`;
  }).join('');
  const table = `<details class="chart-table"><summary>Ver como tabela</summary><table><tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th><td>${esc(r.display)}${unit}</td></tr>`).join('')}</tbody></table></details>`;
  return `<section class="chart panel"><header><h3>${esc(title)}</h3>${sub ? `<p>${esc(sub)}</p>` : ''}</header><div class="cbars">${body}</div>${table}</section>`;
}

export function chartsHTML(d) {
  const t = d.tiles;
  const tiles = [['DPS', fmt(t.dps)], ['Effective Hit Pool', fmt(t.ehp)], ['Vida', fmt(t.life)], ['Energy Shield', fmt(t.es)], ['Spirit', fmt(t.spirit)]]
    .map(([k, v]) => `<div class="ctile"><span>${k}</span><b>${v}</b></div>`).join('');
  const dmgTotal = d.dmg.reduce((s, x) => s + x.value, 0) || 1;
  const dmg = d.dmg.filter((x) => x.value > 0).sort((a, b) => b.value - a.value)
    .map((x) => ({ label: TYPE_PT[x.type], value: x.value, display: `${fmt(x.value)} · ${N1.format((x.value / dmgTotal) * 100)}%` }));
  return `<div class="ctiles">${tiles}</div>
    <div class="charts">
      ${hbars(d.maxHit.map((x) => ({ label: TYPE_PT[x.type], value: x.value, display: fmt(x.value) })),
        { title: 'Maior hit suportado', sub: 'Dano de um único golpe que você aguenta, por tipo' })}
      ${hbars(d.res.map((x) => ({ label: TYPE_PT[x.type], value: Math.max(0, x.value), mark: x.max, display: `${x.value}% / ${x.max}%`,
        status: x.value >= x.max ? 'ok' : 'bad', tip: `${TYPE_PT[x.type]}: ${x.value}% (máximo ${x.max}%, total sem limite ${x.total}%)` })),
        { title: 'Resistências', sub: 'Valor atual; o traço marca o máximo', max: 90 })}
      ${hbars(d.mitigation.map((x) => ({ label: MIT_PT[x.key], value: x.value, display: `${N1.format(x.value)}%` })),
        { title: 'Mitigação', sub: 'Chances e redução, de 0 a 100%', max: 100 })}
      ${dmg.length ? hbars(dmg, { title: 'Dano por tipo', sub: 'Média por hit da skill principal e a parte de cada tipo' }) : ''}
    </div>`;
}

// one shared tooltip for every bar (hover and keyboard focus)
export function bindChartTips(root) {
  if (root.dataset.tips) return; // the view root persists across renders: bind once
  root.dataset.tips = '1';
  let tip = document.getElementById('chart-tip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'chart-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip); }
  const show = (el) => {
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const r = el.querySelector('.cbar-track').getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - tip.offsetWidth - 8, r.left)}px`;
    tip.style.top = `${r.top - tip.offsetHeight - 6}px`;
  };
  root.addEventListener('pointerover', (e) => { const b = e.target.closest('.cbar'); if (b) show(b); });
  root.addEventListener('pointerout', (e) => { if (e.target.closest('.cbar') && !e.relatedTarget?.closest?.('.cbar')) tip.hidden = true; });
  root.addEventListener('focusin', (e) => { const b = e.target.closest('.cbar'); if (b) show(b); });
  root.addEventListener('focusout', () => { tip.hidden = true; });
}
