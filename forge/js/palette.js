// Command palette (Ctrl+K, after PoB Redux): one search over tabs, tools, actions, themes, languages and the passive
// tree's notables and keystones. The caller supplies the entries each time it opens, so they always match the
// current mode (engine or web, language, class).
//
// initPalette({ t, icon, items }) -> { open, close }
//   items(): [{ group, label, hint?, icon?, keys?, kbd?, min?, run }]
//     group  heading the entry is listed under (entries keep the order of their groups' first appearance)
//     keys   extra words that also match (English names, synonyms)
//     min    shortest query that lists it (default 0: listed with an empty query too)
//     run()  what picking it does; the palette closes first
const MAX = 60;
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 0 = no match; higher is better. */
export function score(q, label, keys = '') {
  if (!q) return 1;
  const l = norm(label), k = norm(keys);
  if (l === q) return 120;
  if (l.startsWith(q)) return 100;
  const i = l.indexOf(q);
  if (i > 0 && /[\s\-(/:'.]/.test(l[i - 1])) return 85;
  if (i > 0) return 65;
  if (k.includes(q)) return 50;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => l.includes(w) || k.includes(w))) return 40;
  let j = 0; // letters in order, each word's first letter at least once (e.g. "cs" -> "Ctrl Shift")
  for (const ch of l) if (ch === q[j]) j++;
  return j === q.length && q.length >= 2 ? 10 : 0;
}

/** label as HTML with the matched part marked */
function marked(label, q) {
  if (!q) return esc(label);
  const i = norm(label).indexOf(q);
  if (i < 0) return esc(label);
  return esc(label.slice(0, i)) + '<mark>' + esc(label.slice(i, i + q.length)) + '</mark>' + esc(label.slice(i + q.length));
}

export function initPalette({ t, icon, items }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'cmdk';
  dlg.setAttribute('aria-label', t('cmdk.title'));
  dlg.innerHTML = `<div class="cmdk-in">${icon('search', 18)}<input type="text" role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>
    <div class="cmdk-list" id="cmdk-list" role="listbox"></div>
    <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd>${esc(t('cmdk.move'))}</span><span><kbd>Enter</kbd>${esc(t('cmdk.pick'))}</span><span><kbd>Esc</kbd>${esc(t('cmdk.close'))}</span></div>`;
  document.body.append(dlg);
  const input = dlg.querySelector('input'), list = dlg.querySelector('.cmdk-list');
  let all = [], shown = [], sel = 0, back = null;

  function render() {
    const q = norm(input.value.trim());
    const groups = [...new Set(all.map((x) => x.group))];
    shown = all.map((x) => ({ x, s: (x.min || 0) <= q.length ? score(q, x.label, x.keys) : 0 }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, MAX)
      .sort((a, b) => groups.indexOf(a.x.group) - groups.indexOf(b.x.group) || b.s - a.s)
      .map((r) => r.x);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    if (!shown.length) { list.innerHTML = `<p class="cmdk-empty">${esc(t('cmdk.none'))}</p>`; input.removeAttribute('aria-activedescendant'); return; }
    let html = '', g = null;
    shown.forEach((x, i) => {
      if (x.group !== g) { g = x.group; html += `<h4>${esc(g)}</h4>`; }
      html += `<div class="cmdk-opt" role="option" id="cmdk-${i}" data-i="${i}" aria-selected="${i === sel}">${icon(x.icon || 'search', 16)}<b>${marked(x.label, q)}</b>${x.hint ? `<small>${esc(x.hint)}</small>` : ''}${x.kbd ? `<kbd>${esc(x.kbd)}</kbd>` : ''}</div>`;
    });
    list.innerHTML = html;
    input.setAttribute('aria-activedescendant', 'cmdk-' + sel);
  }
  function move(to) {
    if (!shown.length) return;
    sel = (to + shown.length) % shown.length;
    for (const o of list.querySelectorAll('.cmdk-opt')) o.setAttribute('aria-selected', String(Number(o.dataset.i) === sel));
    input.setAttribute('aria-activedescendant', 'cmdk-' + sel);
    list.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function pick(i) {
    const x = shown[i];
    if (!x) return;
    close(false);
    try { x.run(); } catch (e) { console.error(e); }
  }
  function open() {
    if (dlg.open) { input.select(); return; }
    back = document.activeElement;
    all = items();
    input.value = '';
    input.placeholder = t('cmdk.placeholder');
    sel = 0;
    render();
    dlg.showModal();
    input.focus();
  }
  function close(restore = true) {
    if (!dlg.open) return;
    dlg.close();
    if (restore) back?.focus?.();
  }

  input.addEventListener('input', () => { sel = 0; render(); list.scrollTop = 0; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(sel - 1); }
    else if (e.key === 'PageDown') { e.preventDefault(); move(Math.min(sel + 8, shown.length - 1)); }
    else if (e.key === 'PageUp') { e.preventDefault(); move(Math.max(sel - 8, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
  });
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { close(); return; }
    const o = e.target.closest('.cmdk-opt');
    if (o) pick(Number(o.dataset.i));
  });
  list.addEventListener('pointermove', (e) => {
    const o = e.target.closest('.cmdk-opt');
    if (o && Number(o.dataset.i) !== sel) move(Number(o.dataset.i));
  });
  // Ctrl+K anywhere in the window, also from a text field; a second press selects the query
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); open(); }
  }, true);
  return { open, close };
}
