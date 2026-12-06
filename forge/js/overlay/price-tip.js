// Listing preview beside the price window (overlay.html#price-tip), ported from Guia do Exilado (MIT:
// src/app/price/price-tip.component.ts). Shows the item of the hovered listing (gde/price-tip.js toTip); never takes the mouse.
import { load } from '../gde/store.js';
import { PRICE_DEFAULTS, applyPriceScale } from './price.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function mount(root) {
  document.body.classList.add('price-mode');
  const draw = (tip) => {
    if (!tip) { root.innerHTML = ''; return; }
    applyPriceScale({ ...PRICE_DEFAULTS, ...load('price.cfg', {}) }); // the price window's size
    root.innerHTML = `<div class="ptip r-${esc(tip.rarity)}">
      <div class="ptip-head">${tip.icon ? `<img src="${esc(tip.icon)}" alt="">` : ''}<div>${tip.title.map((x) => `<div class="ptip-t">${esc(x)}</div>`).join('')}</div></div>
      ${tip.sections.map((sec) => `<div class="ptip-sec">${sec.map((l) => `<div class="ptip-l k-${esc(l.kind)}${l.tone ? ' tone-' + esc(l.tone) : ''}">${l.label ? `<span class="lbl">${esc(l.label)}</span>` : ''}<span class="val">${esc(l.text)}</span>${l.tier ? `<span class="tier">${esc(l.tier)}</span>` : ''}</div>`).join('')}</div>`).join('')}
    </div>`;
  };
  return { update: draw };
}
