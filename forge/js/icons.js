// Official gem and item art (GGG's CDN), looked up by name in assets/icons/index.json (tools/build_icons.py).
// Missing names fall back to the caller's placeholder, so the UI never waits on or breaks for an icon.
let index = null;
export const iconsReady = fetch('../assets/icons/index.json').then((r) => (r.ok ? r.json() : null)).then((j) => { index = j; }).catch(() => {});

export function gemIcon(name) {
  if (!index || !name) return null;
  return index.gems[name] || index.gems[name.replace(/ Support$/, '')] || index.gems[name + ' Support'] || null;
}

// Uniques by name first (their art differs from the base), then the base type.
export function itemIcon({ rarity, title, name, base } = {}) {
  if (!index) return null;
  const r = (rarity || '').toUpperCase();
  const n = title || (name || '').split(',')[0];
  return ((r === 'UNIQUE' || r === 'RELIC') && index.uniques[n]) || index.bases[base] || index.uniques[n] || null;
}

export function iconImg(src, cls, alt = '') {
  return src ? `<img class="${cls}" src="${src}" alt="${alt}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';
}
