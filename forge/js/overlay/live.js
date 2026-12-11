// Live search card over the game (overlay.html#live; F8 or a new listing). Ported from Guia do Exilado 0.8.1 (MIT:
// renderer/src/web/live-search/live-card). The main window (gde/live.js) sends the rows; every button here is one
// player click: Ir ao hideout (the site's Travel to Hideout), Sussurrar (one chat message), dismiss, renew.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const HOME = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>';
const CHAT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

let audio = null;
/** A short two-note chime made here, so no sound file ships with the app. */
function ding() {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    const t0 = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t0 + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.2, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  } catch { /* no audio device: the card still shows */ }
}

export function mount(root, { t, send }) {
  let p = null;
  function draw() {
    if (!p || p.show === false) { root.innerHTML = ''; return; }
    const now = Date.now();
    const rows = p.rows.map((r) => `<li>
      ${r.icon ? `<img src="${esc(r.icon)}" alt="" referrerpolicy="no-referrer">` : '<span class="lc-noimg"></span>'}
      <div class="lc-it"><strong class="rar-${esc(String(r.rarity).toLowerCase())}">${esc([r.name, r.typeLine].filter(Boolean).join(' '))}</strong>
        <small>${esc(r.searchName)} · ${esc(r.seller)}</small></div>
      <span class="lc-price">${r.price ? `${esc(r.price.amount)}${r.price.image ? `<img src="${esc(r.price.image)}" alt="">` : ` ${esc(r.price.text)}`}` : '—'}</span>
      <button type="button" class="ow-ic go" data-act="travel" data-key="${esc(r.key)}" ${r.canTravel ? '' : 'disabled'} title="${esc(t('price.travel'))}" aria-label="${esc(t('price.travel'))}">${HOME}</button>
      <button type="button" class="ow-ic" data-act="whisper" data-key="${esc(r.key)}" ${r.canWhisper ? '' : 'disabled'} title="${esc(t('price.whisper'))}" aria-label="${esc(t('price.whisper'))}">${CHAT}</button>
      <button type="button" class="ow-ic" data-act="dismiss" data-key="${esc(r.key)}" title="${esc(t('live.dismiss'))}" aria-label="${esc(t('live.dismiss'))}">×</button></li>`).join('');
    const warns = p.warnings.map((w) => `<li class="lc-warn"><span>${esc(t('live.warn', { name: w.name, time: clock(w.expiresAt - now) }))}</span>
      <button type="button" class="ow-ic wide" data-act="renew" data-id="${esc(w.id)}">${esc(t('live.renew'))}</button></li>`).join('');
    const status = p.searches.map((s) => `<li><span class="lc-dot ${esc(s.status)}"></span>${esc(s.name || s.league)}<small>${s.status === 'paused' ? esc(t('live.reason.' + (s.reason || 'time'))) : s.expiresAt ? clock(s.expiresAt - now) : esc(t('live.status.' + s.status))}</small>
      ${s.status === 'paused' ? `<button type="button" class="ow-ic wide" data-act="renew" data-id="${esc(s.id)}">${esc(t('live.resume'))}</button>` : ''}</li>`).join('');
    root.innerHTML = `<div class="ov-card lc-card" data-hit>
      <div class="ow-head" data-drag title="${esc(t('widget.drag'))}"><span>${esc(t('live.card.title'))}</span>
        <button type="button" class="ow-ic" data-act="close" title="${esc(t('live.card.close', { key: p.key || 'F8' }))}" aria-label="${esc(t('live.card.close', { key: p.key || 'F8' }))}">×</button></div>
      ${p.note ? `<p class="lc-note">${esc(p.note)}</p>` : ''}
      ${warns ? `<ul class="lc-rows">${warns}</ul>` : ''}
      ${rows ? `<ul class="lc-rows">${rows}</ul>${p.more ? `<p class="lc-note">${esc(t('live.card.more', { n: p.more }))}</p>` : ''}` : `<p class="lc-note">${esc(t(p.searches.length ? 'live.card.waiting' : 'live.card.none'))}</p>`}
      ${status ? `<ul class="lc-status">${status}</ul>` : ''}
    </div>`;
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    send({ type: b.dataset.act, key: b.dataset.key, id: b.dataset.id });
  });
  // the time left moves on its own
  setInterval(() => { if (p?.show !== false && (p?.warnings.length || p?.searches.some((s) => s.expiresAt))) draw(); }, 1000);
  return {
    update(next) {
      if (!next || typeof next !== 'object') return;
      if (next.ding && next.show !== false) ding();
      p = next;
      draw();
    },
  };
}
