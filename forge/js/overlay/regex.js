// Quick regex menu over the game (overlay.html#regex), ported from Guia do Exilado (MIT: quick-regex/quick-regex.component).
// Opened by the quick regex hotkey (F6) next to the mouse with the favourite searches of the Regex tab; pick with the
// mouse, arrows + Enter or 1–9 (keys come from native/popups.rs). A search with several variants opens a submenu.
// A pick copies the search and, when on, presses Ctrl+F and Ctrl+V in the vendor's search box (native regex_pick).
import { gi } from '../gde/icons.js';
import { quickCfg, quickItems, setQuick } from '../gde/macros-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function iconFor(name) {
  const n = name.toLowerCase();
  if (/bota|boot|moviment|movement|speed/.test(n)) return 'steps';
  if (/resist|armou?r|armadura|escudo|shield|defes/.test(n)) return 'shield';
  if (/vida|life|heart/.test(n)) return 'heart';
  if (/mana|spirit|esp[ií]rito/.test(n)) return 'drop';
  if (/gema|gem|n[ií]vel|level|skill|habilidade/.test(n)) return 'spark';
  if (/arma|weapon|bow|arco|besta|crossbow|sword|espada|dano|damage/.test(n)) return 'sword';
  return 'bookmark';
}
const short = (s) => (s.length > 40 ? s.slice(0, 39) + '…' : s);

export function mount(root, { t, native }) {
  document.body.classList.add('menu-mode');
  let items = [];
  let sel = 0;
  let sub = null;
  const rows = () => (sub ? sub.variants.map((v, i) => ({ name: v, i })) : items.map((it, i) => ({ name: it.name, i })));
  const draw = () => {
    root.innerHTML = `<div class="ov-menu" data-hit><div class="om-head">${gi('star', 17, 2)}<span class="t">${esc(sub ? sub.name : t('quick.titleCompact'))}</span></div>
      <div class="om-rows">${rows().map((r, i) => `<button type="button" class="om-row${sel === i ? ' on' : ''}" data-i="${i}"><span class="num">${i + 1}</span>${sub ? '' : gi(iconFor(r.name), 20, 1.8)}<span class="name${sub ? ' code' : ''}">${esc(sub ? short(r.name) : r.name)}</span>${!sub && items[i]?.variants.length > 1 ? '<span class="right">›</span>' : ''}</button>`).join('')
        || `<div class="om-empty">${esc(t('quick.empty'))}</div>`}</div>
      <div class="om-foot"><span>${esc(t('macros.hintSelect'))}</span><span>${esc(t('macros.hintClose'))}</span></div></div>`;
  };
  const pick = async (item, variant) => {
    const q = quickCfg();
    if (q.remember && q.lastId !== item.id) setQuick({ lastId: item.id });
    if (q.closeAfter) await native.call('menu_close').catch(() => {});
    native.call('regex_pick', { text: item.variants[variant] ?? item.variants[0], paste: q.autoPaste }).catch(() => {});
  };
  const choose = (i) => {
    if (sub) { pick(sub, i); return; }
    const it = items[i];
    if (!it) return;
    if (it.variants.length > 1) { sub = it; sel = 0; draw(); } else pick(it, 0);
  };
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) choose(Number(b.dataset.i)); });
  root.addEventListener('mouseover', (e) => { const b = e.target.closest('[data-i]'); if (b && Number(b.dataset.i) !== sel) { sel = Number(b.dataset.i); draw(); } });
  draw();
  return {
    update(p) {
      if (p?.type === 'open') {
        items = quickItems(); sub = null;
        const q = quickCfg();
        const last = q.remember && q.lastId ? items.findIndex((x) => x.id === q.lastId) : -1;
        sel = last >= 0 ? last : 0;
        draw();
      } else if (p?.type === 'key') {
        const n = rows().length;
        if (!n) return;
        if (p.key === 'Up') sel = (sel - 1 + n) % n;
        else if (p.key === 'Down') sel = (sel + 1) % n;
        else if (p.key === 'Enter') return choose(sel);
        else if (/^[1-9]$/.test(p.key) && Number(p.key) <= n) return choose(Number(p.key) - 1);
        draw();
      }
    },
  };
}
