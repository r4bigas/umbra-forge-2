// Game icons of the Campanha tab and the HUD, ported from Guia do Exilado (MIT, shared/game-icon.component.ts):
// SVGs drawn for GdE (rewards, minimap markers) and, where GdE used them, PoE2's own minimap/item PNGs in
// assets/gde/icons (Path of Exile 2 © Grinding Gear Games, via Exile-UI; see NOTICE-GDE.md).
export const GAME_ICONS = {
  'gem-skill': { color: '#5aa8ff', svg: '<path d="M12 2.5l7.5 4.3v8.6L12 19.7 4.5 15.4V6.8z" fill="currentColor" fill-opacity=".25"/><path d="M12 2.5l7.5 4.3v8.6L12 19.7 4.5 15.4V6.8zM12 2.5v17.2M4.5 6.8l15 8.6M19.5 6.8l-15 8.6"/>' },
  'gem-support': { color: '#6fd27f', svg: '<path d="M12 3l8 8.5-8 9-8-9z" fill="currentColor" fill-opacity=".25"/><path d="M12 3l8 8.5-8 9-8-9zM12 8v8M8 12h8"/>' },
  'gem-spirit': { color: '#d9a2ff', svg: '<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity=".2"/><circle cx="12" cy="12" r="8"/><path d="M12 6l1.6 4.2L18 12l-4.4 1.8L12 18l-1.6-4.2L6 12l4.4-1.8z"/>' },
  gold: { color: '#ffcf4a', svg: '<ellipse cx="12" cy="7" rx="7" ry="3" fill="currentColor" fill-opacity=".3"/><path d="M5 7v4c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 11v4c0 1.7 3.1 3 7 3s7-1.3 7-3v-4"/><ellipse cx="12" cy="7" rx="7" ry="3"/>' },
  book: { color: '#e8b56a', svg: '<path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v13c-3-1-6-1-8 1-2-2-5-2-8-1z" fill="currentColor" fill-opacity=".2"/><path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v13c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v13"/>' },
  passive: { color: '#f2e2a6', svg: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>' },
  charm: { color: '#ff8a6a', svg: '<path d="M9 3h6M12 3v3"/><path d="M7 9c0-1.7 2.2-3 5-3s5 1.3 5 3v5c0 3-2.2 6-5 7-2.8-1-5-4-5-7z" fill="currentColor" fill-opacity=".25"/><path d="M7 9c0-1.7 2.2-3 5-3s5 1.3 5 3v5c0 3-2.2 6-5 7-2.8-1-5-4-5-7z"/>' },
  rune: { color: '#8fd3ff', svg: '<path d="M6 4h12l2 8-2 8H6l-2-8z" fill="currentColor" fill-opacity=".2"/><path d="M6 4h12l2 8-2 8H6l-2-8zM12 7v10M9 9l3 3 3-3"/>' },
  ring: { color: '#ffd27a', svg: '<circle cx="12" cy="14" r="6"/><path d="M9.5 7.5L12 4l2.5 3.5z" fill="currentColor"/>' },
  amulet: { color: '#ffb45a', svg: '<path d="M5 3c0 5 3 8 7 8s7-3 7-8"/><circle cx="12" cy="16" r="4" fill="currentColor" fill-opacity=".3"/><circle cx="12" cy="16" r="4"/>' },
  orb: { color: '#c9c3ff', svg: '<circle cx="12" cy="12" r="7.5" fill="currentColor" fill-opacity=".25"/><circle cx="12" cy="12" r="7.5"/><path d="M8.5 9.5a4 4 0 0 1 4-3"/>' },
  waystone: { color: '#d7d0c4', svg: '<path d="M9 3h6l2 18H7z" fill="currentColor" fill-opacity=".2"/><path d="M9 3h6l2 18H7zM10 9h4M9.5 13h5"/>' },
  tool: { color: '#c7b49a', svg: '<path d="M14 4l6 6-3 3-6-6zM11 7L4 14l3 3 7-7"/><path d="M4 20l3-3"/>' },
  potion: { color: '#7fe0b0', svg: '<path d="M10 3h4v5l4 6a4 4 0 0 1-3.4 6H9.4A4 4 0 0 1 6 14l4-6z" fill="currentColor" fill-opacity=".25"/><path d="M10 3h4v5l4 6a4 4 0 0 1-3.4 6H9.4A4 4 0 0 1 6 14l4-6z"/>' },
  relic: { color: '#e0a8ff', svg: '<path d="M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z" fill="currentColor" fill-opacity=".25"/><path d="M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z"/>' },
  waypoint: { color: '#7fb2ff', svg: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor" fill-opacity=".4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>' },
  portal: { color: '#6fd3ff', svg: '<ellipse cx="12" cy="12" rx="6" ry="9" fill="currentColor" fill-opacity=".25"/><ellipse cx="12" cy="12" rx="6" ry="9"/><ellipse cx="12" cy="12" rx="3" ry="5.5"/>' },
  checkpoint: { color: '#ffd27a', svg: '<path d="M6 21V4M6 4h11l-2.5 4L17 12H6" fill="currentColor" fill-opacity=".25"/><path d="M6 21V4h11l-2.5 4L17 12H6"/>' },
  npc: { color: '#ffd76a', svg: '<circle cx="12" cy="7" r="3.5"/><path d="M5 21c0-4 3-7 7-7s7 3 7 7"/><path d="M15.5 3.5l2-1.5M17 6h2.5"/>' },
};

/** GdE GAME_PNG: icons shown with the game's own art. */
const GAME_PNG = {
  waypoint: 'waypoint', portal: 'portal', checkpoint: 'checkpoint', npc: 'quest_2', 'gem-skill': 'skill', 'gem-support': 'support',
  'gem-spirit': 'spirit', ring: 'ring', rune: 'rune', orb: 'artificer', potion: 'flasks', flask: 'flasks', entrance: 'in-out2',
  arena: 'arena', town: 'town2', hideout: 'hideout',
};

/** Icon HTML (img or inline SVG), `base` = path to assets/gde/icons from the page. */
export function gameIcon(name, size = 18, base = '../assets/gde/icons/') {
  const png = GAME_PNG[name];
  if (png) return `<img class="gicon" src="${base}${png}.png" style="height:${size}px" alt="">`;
  const ic = GAME_ICONS[name] ?? GAME_ICONS.relic;
  return `<svg class="gicon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="color:${ic.color}">${ic.svg}</svg>`;
}

// keywords of the guide text that get an icon before them (GdE GuideTextComponent)
const KEYWORDS = [
  [/^waypoints?$/i, 'waypoint'], [/^portal$/i, 'portal'], [/^checkpoints?$/i, 'checkpoint'], [/^(entrada|entrance)$/i, 'entrance'], [/^arena$/i, 'arena'],
  [/^(Renly|Una|Leitis|Finn|Zarka|Asala|Alva|Oswald|Dannig|Servi|Shambrin|Halani|Sekhema|Rhodri|Tujen|Hilda|Doryani)$/, 'npc'],
];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Guide text (already localized) as HTML with icons before its keywords. */
export function guideText(text, size = 16, base) {
  return String(text ?? '').split(/(\s+)/).map((w) => {
    const icon = KEYWORDS.find(([re]) => re.test(w.replace(/[.,:;!?)]+$/, '')))?.[1];
    return (icon ? gameIcon(icon, size, base) : '') + esc(w);
  }).join('');
}

/** Reward line: "Renly:" + items with icons (compact = icons only, the name on hover). */
export function rewardLine(from, items, size = 16, compact = false, base) {
  return `<span class="rw-line">${from ? `${gameIcon('npc', size, base)}<span class="rw-from">${esc(from)}:</span>` : ''}${items.map((it) =>
    `<span class="rw-it" title="${esc(it.title || it.label)}">${gameIcon(it.icon, size, base)}${compact ? esc(/^\d+/.exec(it.label)?.[0] ?? '') : esc(it.label)}</span>`).join('')}</span>`;
}
