// Preview of a listing item (trade site /fetch result) for the price window's side panel.
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/price/price-tip.ts); TypeScript types stripped.
/**
 * Item preview of a listing (appears when hovering the price list, as in Exiled Exchange 2).
 * Converts the item the trade site returns into a simple format, which the preview window draws.
 */

/** Item as it comes from /api/trade2/fetch (only the fields used). */

/** The site returns the modifier as text (old format) or as an object { description, mods: [{ tier }] }. */

/** "[Resistances|Fire Resistance]" → "Fire Resistance"; "[Armour]" → "Armour". */
export function cleanMarkup(t) {
  return String(t ?? '')
    .replace(/\[([^\]|]*)\|([^\]]*)\]/g, '$2')
    .replace(/\[([^\]]*)\]/g, '$1')
    .trim();
}

function rarityOf(it) {
  const r = String(it.rarity ?? '').toLowerCase();
  if (r === 'magic' || r === 'rare' || r === 'unique' || r === 'gem' || r === 'currency') return r;
  switch (it.frameType) {
    case 1:
      return 'magic';
    case 2:
      return 'rare';
    case 3:
      return 'unique';
    case 4:
      return 'gem';
    case 5:
      return 'currency';
    default:
      return 'normal';
  }
}

function propLine(p, kind) {
  const vals = (p.values ?? []).map((v) => cleanMarkup(String(v[0])));
  const tone = p.values?.find((v) => v[1] !== 0)?.[1];
  const name = cleanMarkup(p.name);
  if (p.displayMode === 3) {
    // Format with {0}, {1}...: the whole text is the value.
    return { kind, text: name.replace(/\{(\d+)\}/g, (_m, i) => vals[Number(i)] ?? ''), tone };
  }
  if (!vals.length) return name ? { kind, text: name } : null;
  if (p.displayMode === 1) return { kind, text: vals.join(', '), label: ' ' + name, tone };
  return { kind, label: name + ': ', text: vals.join(', '), tone };
}

/** Builds the preview from the listing item; `null` if there is nothing to show. */
export function toTip(it) {
  if (!it) return null;
  const rarity = rarityOf(it);
  const title = [it.name, it.typeLine || it.baseType].filter((x) => !!x && !!x.trim()).map(cleanMarkup);
  if (!title.length) return null;
  const sections = [];
  const push = (lines) => {
    const l = lines.filter((x) => !!x && !!x.text);
    if (l.length) sections.push(l);
  };

  const props = (it.properties ?? []).map((p) => propLine(p, 'prop'));
  if (it.stackSize) props.push({ kind: 'prop', label: 'Stack Size: ', text: `${it.stackSize}${it.maxStackSize ? '/' + it.maxStackSize : ''}` });
  push(props);

  const reqs = (it.requirements ?? []).map((p) => propLine(p, 'req'));
  if (reqs.some((r) => r)) {
    const parts = (it.requirements ?? []).map((p) => `${cleanMarkup(p.name)} ${(p.values ?? []).map((v) => cleanMarkup(String(v[0]))).join(', ')}`.trim());
    push([{ kind: 'req', label: 'Requires: ', text: parts.join(', ') }]);
  }
  if (it.ilvl) push([{ kind: 'prop', label: 'Item Level: ', text: String(it.ilvl) }]);
  if (it.sockets?.length) {
    const socketed = (it.socketedItems ?? []).map((s) => cleanMarkup(s.typeLine || s.baseType || '')).filter(Boolean);
    push([{ kind: 'socket', label: 'Sockets: ', text: `${it.sockets.length}${socketed.length ? ' (' + socketed.join(', ') + ')' : ''}` }]);
  }
  const mods = (list, kind) =>
    (list ?? []).map((m) => {
      if (typeof m === 'string') return { kind, text: cleanMarkup(m) };
      const tier = (m.mods ?? []).map((x) => x.tier).filter(Boolean).join(' + ');
      return { kind, text: cleanMarkup(String(m.description ?? m.text ?? '')), ...(tier ? { tier } : {}) };
    });
  push(mods(it.enchantMods, 'enchant'));
  push(mods(it.runeMods, 'rune'));
  push(mods(it.implicitMods, 'implicit'));
  push([...mods(it.fracturedMods, 'fractured'), ...mods(it.desecratedMods, 'desecrated'), ...mods(it.mutatedMods, 'desecrated'), ...mods(it.explicitMods, 'explicit'), ...mods(it.craftedMods, 'crafted')]);
  push([it.descrText ? { kind: 'desc', text: cleanMarkup(it.descrText) } : null, it.secDescrText ? { kind: 'desc', text: cleanMarkup(it.secDescrText) } : null]);
  push((it.flavourText ?? []).map((f) => ({ kind: 'flavour', text: cleanMarkup(f) })));
  const states = [];
  if (it.corrupted) states.push({ kind: 'state', text: 'Corrupted', tone: 9 });
  if (it.sanctified) states.push({ kind: 'state', text: 'Sanctified', tone: 9 });
  if (it.mirrored) states.push({ kind: 'state', text: 'Mirrored', tone: 1 });
  if (it.identified === false) states.push({ kind: 'state', text: 'Unidentified', tone: 9 });
  push(states);

  const icon = typeof it.icon === 'string' && it.icon.startsWith('https://web.poecdn.com/') ? it.icon : '';
  return { icon, title, rarity, sections };
}
