// Help center (the "?" button of the top bar), adapted from Guia do Exilado 0.6.6 (MIT: shared/help-dialog.component.ts):
// first steps for new players, the hotkeys the player ACTUALLY configured (read from the native config, never fixed keys
// in code; empty = not set), a shortcut to the hotkey settings, where to ask for help (the project's GitHub instead of
// GdE's Discord) and the app version. Closes with ESC (native <dialog>) or by clicking outside.
import { t } from './i18n.js';
import { native } from './native.js';
import { gi } from './gde/icons.js';

export const REPO = 'https://github.com/r4bigas/umbra-forge-2';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// hotkey groups: action ids of app.rs ACTIONS (labels reuse the settings' nat.key.* texts)
const GROUPS = [
  ['help.g.campaign', ['regexMenu', 'omnikey']],
  ['help.g.price', ['priceCheck', 'priceLocked', 'compareItem']],
  ['help.g.chat', ['macroMenu', 'hideout']],
];
const pretty = (k) => (String(k).toLowerCase() === 'capslock' ? 'Caps Lock' : k);

function openLink(u) {
  if (native.full()) native.call('open_url', { url: u }).catch(() => {});
  else window.open(u, '_blank', 'noopener,noreferrer');
}

async function paint(d) {
  let cfg = null;
  let version = '';
  if (native.available()) {
    try { cfg = await native.call('config_get'); } catch { /* no config: keys show as not set */ }
    try { version = (await native.call('env'))?.version ?? ''; } catch { /* dev server */ }
  }
  const keys = GROUPS.map(([title, acts]) => `<span class="hp-gt">${esc(t(title))}</span>${acts.map((a) => {
    const k = cfg?.hotkeys?.[a] ?? '';
    return `<div class="hp-row"><span>${esc(t('nat.key.' + a))}</span>${k ? `<kbd>${esc(pretty(k))}</kbd>` : `<em class="off">${esc(t('help.unset'))}</em>`}</div>`;
  }).join('')}`).join('');
  const link = (url, icon, title, desc = '') => `<button type="button" class="hp-link" data-url="${esc(url)}">${gi(icon, 18)}<span><b>${esc(t(title))}</b>${desc ? `<small>${esc(t(desc))}</small>` : ''}</span><i>↗</i></button>`;
  d.querySelector('.hp-body').innerHTML = `<div class="hp-cols">
    <div class="hp-col"><h3>${gi('compass', 20)} ${esc(t('help.x.start'))}</h3>
      <ol class="hp-steps"><li>${t('help.x.step1')}</li><li>${t('help.x.step2')}</li><li>${t('help.x.step3')}</li><li>${t('help.x.step4')}</li></ol>
      <h3>${gi('keyboard', 20)} ${esc(t('help.shortcuts'))}</h3>
      <div class="hp-row"><span>${esc(t('cmdk.title'))}</span><kbd>Ctrl K</kbd></div>
      ${native.full() ? keys : `<p class="hp-note">${esc(t('help.x.appOnly'))}</p>`}
      <p class="hp-note">${esc(t('help.x.focusNote'))}</p>
      ${native.available() ? `<button type="button" class="hp-more" data-act="keys">${gi('gear', 16)} ${esc(t('help.customize'))} →</button>` : ''}
    </div>
    <div class="hp-col"><h3>${gi('chat', 20)} ${esc(t('help.need'))}</h3>
      ${link(REPO + '/issues/new', 'bell', 'help.bug', 'help.x.bug.d')}
      ${link(REPO + '/issues/new', 'spark', 'help.idea', 'help.x.idea.d')}
      ${link(REPO + '#readme', 'book', 'help.docs', 'help.x.docs.d')}
      ${link(REPO + '/releases', 'download', 'help.x.releases', 'help.x.releases.d')}
      <p class="hp-note">${gi('info', 16)} ${esc(t('help.x.supportNote'))}</p>
    </div></div>
    <footer class="hp-foot"><span>${esc(t('help.version', { v: version || '—' }))}</span><span>${esc(t('help.esc'))}</span></footer>`;
}

export function openHelp() {
  const d = document.getElementById('help-dialog');
  if (!d) return;
  if (!d.dataset.bound) {
    d.dataset.bound = '1';
    d.addEventListener('click', (e) => {
      if (e.target === d) { // a click on the backdrop (outside the box) closes
        const r = d.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { d.close(); return; }
      }
      const u = e.target.closest('[data-url]')?.dataset.url;
      if (u) { openLink(u); return; }
      if (e.target.closest('[data-act="keys"]')) { d.close(); document.getElementById('settings-btn')?.click(); }
    });
  }
  d.querySelector('.hp-body').innerHTML = '';
  d.showModal();
  void paint(d);
}
