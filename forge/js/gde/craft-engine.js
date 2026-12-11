// Craft simulator rules (PoE2 1.0): materials, omens, apply, reveal and pool chances. Pure functions.
// Ported from Guia do Exilado 0.6.6 (MIT: src/app/features/craft/craft-engine.ts); TypeScript types stripped. 1.0 rules from 0.8.4.
/** PoE2 craft rules (patch 0.5.x). Pure functions: nothing here touches the screen. Weights and levels come from PoE2DB data. */

/** Limit of explicit modifiers per side (prefix or suffix). */
export const MAX_PER_SIDE = { normal: 0, magic: 1, rare: 3 };

/** Rune that allows +1 suffix (PoE2DB: "All Equipment: +1 Suffix Modifier allowed", Limited to 1, cannot leave the socket). */
export const SERLE_FAM = 'SerlesTriumph';
/** Rune that allows +1 crafted modifier (essence) beyond the base 1 (PoE2DB: "Can have 1 additional Crafted Modifiers", Limited to 1, socket-bound). */
export const ASTRID_FAM = 'AstridsCreativity';
/** Socket-bound runes: limited to 1 of each and cannot be removed once placed. */
export const isBound = (s) => s.fam === SERLE_FAM || s.fam === ASTRID_FAM;

/** How many essence (crafted) modifiers the item accepts: 1, plus 1 with Astrid's Creativity. */
export const essenceMax = (item) => 1 + ((item.socketed ?? []).some((s) => s.fam === ASTRID_FAM) ? 1 : 0);

/** Jewels hold up to 4 modifiers (2 prefixes + 2 suffixes). */
const JEWEL_RARE_PER_SIDE = 2;

/** Rare prefixes/suffixes per side before implicits and runes (3; jewels 2). Guia do Exilado 0.8.4. */
export const rareCap = (data) => (data.group === 'jewel' ? JEWEL_RARE_PER_SIDE : MAX_PER_SIDE.rare);

/** Base implicits (Dusk Ring, Twisted Amulet...) and augments (Serle's Triumph) read "+1 Prefix Modifier allowed". */
export function sideBonus(item, gen) {
  const lines = [...(item.base?.implicit ?? []), ...(item.socketed ?? []).map((s) => s.en ?? '')];
  let n = 0;
  for (const line of lines) for (const m of String(line).matchAll(/([+-]\d+) (Prefix|Suffix) Modifiers? allowed/gi)) if ((m[2].toLowerCase() === 'prefix') === (gen === 1)) n += Number(m[1]);
  return n;
}

/** Side limit (1 = prefix, 2 = suffix). The shift applies to the rare cap; a magic item only loses its slot when the rare cap reaches 0 (not confirmed in game). */
export const sideMax = (item, gen, rarity = item.rarity) => {
  const rare = Math.max(0, (item.cap ?? MAX_PER_SIDE.rare) + sideBonus(item, gen));
  return rarity === 'rare' ? rare : Math.min(MAX_PER_SIDE[rarity], rare);
};

/** Total number of modifiers the rare item accepts. */
export const totalMax = (item) => sideMax(item, 1, 'rare') + sideMax(item, 2, 'rare');

/* ------------------------------------------------------------------ materials */

const orb = (id, action, name, g = 0, p = 0) => {
  const list = [{ id, action, name, minLvl: 0, tier: 'normal' }];
  if (g || p) {
    list.push({ id: id + ':greater', action, name: 'Greater ' + name.replace(/^Orb of /, 'Orb of '), minLvl: g, tier: 'greater' });
    list.push({ id: id + ':perfect', action, name: 'Perfect ' + name, minLvl: p, tier: 'perfect' });
  }
  return list;
};

/** Currencies (with the Greater and Perfect versions). The minimum levels are PoE2DB's. */
export const CURRENCIES = [
  ...orb('transmute', 'transmute', 'Orb of Transmutation', 44, 70),
  ...orb('augment', 'augment', 'Orb of Augmentation', 44, 70),
  ...orb('regal', 'regal', 'Regal Orb', 35, 50),
  ...orb('alchemy', 'alchemy', 'Orb of Alchemy'),
  ...orb('chaos', 'chaos', 'Chaos Orb', 35, 50),
  ...orb('exalt', 'exalt', 'Exalted Orb', 35, 50),
  ...orb('annul', 'annul', 'Orb of Annulment'),
  ...orb('divine', 'divine', 'Divine Orb'),
  ...orb('fracture', 'fracture', 'Fracturing Orb'),
];

/**
 * Implemented omens (the other effects do not exist in the simulator yet). Sinistral/Dextral Alchemy, Homogenising Exaltation and
 * Greater Annulment were removed from the game (PoE2DB still lists them, but the current league's poe.ninja does not; confirmed by the author).
 */
export const OMENS = [
  { id: 'om-sin-eras', name: 'Omen of Sinistral Erasure', effect: 'sinistral', actions: ['chaos'] },
  { id: 'om-dex-eras', name: 'Omen of Dextral Erasure', effect: 'dextral', actions: ['chaos'] },
  { id: 'om-whit', name: 'Omen of Whittling', effect: 'whittling', actions: ['chaos'] },
  { id: 'om-sin-exal', name: 'Omen of Sinistral Exaltation', effect: 'sinistral', actions: ['exalt'] },
  { id: 'om-dex-exal', name: 'Omen of Dextral Exaltation', effect: 'dextral', actions: ['exalt'] },
  { id: 'om-gr-exal', name: 'Omen of Greater Exaltation', effect: 'greater', actions: ['exalt'] },
  { id: 'om-sin-ann', name: 'Omen of Sinistral Annulment', effect: 'sinistral', actions: ['annul'] },
  { id: 'om-dex-ann', name: 'Omen of Dextral Annulment', effect: 'dextral', actions: ['annul'] },
  { id: 'om-light', name: 'Omen of Light', effect: 'light', actions: ['annul'] },
  { id: 'om-sin-necro', name: 'Omen of Sinistral Necromancy', effect: 'sinistral', actions: ['desecrate'] },
  { id: 'om-dex-necro', name: 'Omen of Dextral Necromancy', effect: 'dextral', actions: ['desecrate'] },
  { id: 'om-putre', name: 'Omen of Putrefaction', effect: 'putrefaction', actions: ['desecrate'] },
  { id: 'om-black', name: 'Omen of the Blackblooded', effect: 'kurgal', actions: ['desecrate'] },
  { id: 'om-liege', name: 'Omen of the Liege', effect: 'amanamu', actions: ['desecrate'] },
  { id: 'om-sover', name: 'Omen of the Sovereign', effect: 'ulaman', actions: ['desecrate'] },
  { id: 'om-echoes', name: 'Omen of Abyssal Echoes', effect: 'echoes', actions: ['reveal'] },
];

/** Bone per class, from the PoE2DB bone pages: weapon or quiver = Jawbone, armour = Rib, amulet/ring/belt = Collarbone, jewel = Cranium (Preserved only). */
export function boneMaterials(data) {
  // Classes without a desecrated pool on PoE2DB (Sceptres, Traps) get no bone.
  if (!data.desecrated?.length) return [];
  if (data.group === 'jewel') return [{ id: 'desecrate:Preserved Cranium', action: 'desecrate', name: 'Preserved Cranium', minLvl: 0, tier: 'normal' }];
  const part = data.group === 'jewellery' ? 'Collarbone' : data.group === 'weapon' || data.kind === 'quiver' ? 'Jawbone' : 'Rib';
  const altered = data.group === 'jewellery' && (data.sources ?? []).some((s) => s.id === 'otherworldly') ? [{ id: 'desecrate:Altered Collarbone', action: 'desecrate', name: 'Altered Collarbone', minLvl: 0, tier: 'corrupted', altered: true }] : [];
  return [
    { id: 'desecrate:Gnawed ' + part, action: 'desecrate', name: 'Gnawed ' + part, minLvl: 0, tier: 'lesser', maxIlvl: 64 },
    { id: 'desecrate:Preserved ' + part, action: 'desecrate', name: 'Preserved ' + part, minLvl: 0, tier: 'normal' },
    { id: 'desecrate:Ancient ' + part, action: 'desecrate', name: 'Ancient ' + part, minLvl: 40, tier: 'greater' },
    ...altered,
  ];
}

/** Essences available for the class: each line's essence (Lesser/Normal/Greater/Perfect). Alloys and corrupted ones are left out. */
export function essenceMaterials(data) {
  const out = [];
  const seen = new Set ();
  for (const r of data.essences) {
    const name = r.essence?.en ?? '';
    if (!name || r.alloy || seen.has(name + '|' + r.gen)) continue;
    seen.add(name + '|' + r.gen);
    // Corrupted essences (Hysteria, Delirium, Abyss...) act like Perfect ones: they remove a modifier and guarantee the new one.
    const tier = /^Lesser /.test(name) ? 'lesser' : /^Greater /.test(name) ? 'greater' : /^Perfect /.test(name) || r.perfect ? 'perfect' : r.removes ? 'corrupted' : 'normal';
    out.push({ id: 'essence:' + name + (r.gen === 2 ? ':s' : ''), action: 'essence', name, minLvl: 0, tier, row: r });
  }
  return out;
}

/** Alloys (Temple): remove a modifier and guarantee the class one. */
export function alloyMaterials(data) {
  const seen = new Set ();
  const out = [];
  for (const r of data.alloys ?? []) {
    const name = r.essence?.en ?? '';
    const id = 'alloy:' + name + ':' + r.gen;
    if (!name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, action: 'essence', name, minLvl: 0, tier: 'alloy', row: r });
  }
  return out;
}

/** Fluxes: swap the type of elemental resistances. */
export const FLUXES = [
  { id: 'flux:fire', action: 'flux', name: 'Blazing Flux', minLvl: 0, tier: 'normal', flux: { from: ['ColdResistance', 'LightningResistance'], to: 'FireResistance' } },
  { id: 'flux:cold', action: 'flux', name: 'Chilling Flux', minLvl: 0, tier: 'normal', flux: { from: ['FireResistance', 'LightningResistance'], to: 'ColdResistance' } },
  { id: 'flux:lightning', action: 'flux', name: 'Crackling Flux', minLvl: 0, tier: 'normal', flux: { from: ['FireResistance', 'ColdResistance'], to: 'LightningResistance' } },
  { id: 'flux:chaos', action: 'flux', name: 'Void Flux', minLvl: 0, tier: 'normal', flux: { from: ['FireResistance', 'ColdResistance', 'LightningResistance'], to: 'ChaosResistance' } },
];

// Starting sockets: two-hand weapons and body armours 2, other weapons and armour pieces 1; one more is allowed (corruption). Not confirmed in game per class.
const TWO_HAND = new Set(['bow', 'crossbow', 'quarterstaff', 'staff', 'talisman', 'axe2', 'mace2', 'sword2']);
const TWO_SOCKETS = new Set([...TWO_HAND, 'body']);
const NO_SOCKETS = new Set(['ring', 'amulet', 'belt', 'quiver', 'jewel']);

/** Class categories of the setup picker (Guia do Exilado 0.8.4). */
export const CATEGORIES = ['weapon1', 'weapon2', 'offhand', 'armour', 'jewellery', 'jewel'];
export const categoryOf = (c) => (c.group === 'weapon' ? (TWO_HAND.has(c.kind) ? 'weapon2' : 'weapon1') : c.group);

/** Starting sockets of the item. */
export const defaultSockets = (data) => (NO_SOCKETS.has(data.kind) || data.group === 'jewel' ? 0 : TWO_SOCKETS.has(data.kind) ? 2 : 1);

/** Sockets per class: the starting ones plus one. */
export const maxSockets = (data) => {
  const n = defaultSockets(data);
  return n ? n + 1 : 0;
};

/** Runes, soul cores and idols of the class, one material per effect (Lesser/Normal/Greater/Perfect...). */
export function socketMaterials(data) {
  return (data.sockets ?? []).map((s, i) => {
    const n = s.name.en;
    const tier = /^Lesser /.test(n) ? 'lesser' : /^Greater /.test(n) ? 'greater' : /^Perfect /.test(n) ? 'perfect' : 'normal';
    return { id: 'socket:' + i, action: 'socket', name: n, minLvl: 0, tier, socket: s };
  });
}

/** Essence type name without the tier ("Greater Essence of Abrasion" → "Essence of Abrasion"). */
export const essenceType = (name) => name.replace(/^(Lesser|Greater|Perfect) /, '');

/* ------------------------------------------------------------------ values and texts */

const RANGE = /\((-?\d+(?:\.\d+)?)[—–-](-?\d+(?:\.\d+)?)\)/g;

/** The "(a—b)" ranges of the text, in order. */
export function rangesOf(text) {
  return [...text.matchAll(RANGE)].map((m) => [Number(m[1]), Number(m[2])]);
}

const roll = (min, max, rnd) => {
  const dec = Math.max(String(min).split('.')[1]?.length ?? 0, String(max).split('.')[1]?.length ?? 0);
  if (dec) return Math.round((min + rnd() * (max - min)) * 10 ** dec) / 10 ** dec;
  return Math.floor(min + rnd() * (max - min + 1));
};

export const rollValues = (row, rnd) => rangesOf(row.en).map(([a, b]) => roll(a, b, rnd));

/** Modifier text with the rolled values in place of the ranges (language 'en' or 'pt'). */
export function modText(m, lang) {
  const t = lang === 'pt' && m.row.pt ? m.row.pt : m.row.en;
  let i = 0;
  return t.replace(RANGE, () => String(m.vals[i++] ?? ''));
}

/** Generic family text ("Adds # to # Physical Damage"): ranges become "#". */
export const genericText = (row, lang) => (lang === 'pt' && row.pt ? row.pt : row.en).replace(RANGE, '#');

/* ------------------------------------------------------------------ tiers */

/** T1 = the highest level of the family (as in game). Key: family + side. */
export function tierMap(data) {
  const byFam = new Map ();
  for (const r of [...data.mods, ...data.essences, ...data.desecrated]) {
    const k = r.fam + '|' + r.gen;
    (byFam.get(k) ?? byFam.set(k, new Set()).get(k)).add(r.lvl);
  }
  const out = new Map();
  for (const [k, set] of byFam) [...set].sort((a, b) => b - a).forEach((lvl, i) => out.set(k + '|' + lvl, i + 1));
  return out;
}

export const tierOf = (tm, r) => tm.get(r.fam + '|' + r.gen + '|' + r.lvl) ?? 1;

/* ------------------------------------------------------------------ pool */

let uidSeq = 1;
export const newUid = () => uidSeq++;

const count = (item, gen) => item.mods.filter((m) => m.row.gen === gen).length;

/** Does one more modifier of this side fit? (within the limit of the rarity the item will have.) */
export const slotOpen = (item, gen, rarity = item.rarity) => count(item, gen) < sideMax(item, gen, rarity);

/**
 * Rows that can be rolled right now: item level, currency minimum level, family not yet on the item,
 * side with a free slot. `side` restricts to prefix (1) or suffix (2).
 */
export function eligibleRows(item, data, opts = {}) {
  const fams = new Set(item.mods.map((m) => m.row.fam));
  const rarity = opts.rarity ?? item.rarity;
  return data.mods.filter(
    (r) => r.w > 0 && r.lvl <= item.ilvl && r.lvl >= (opts.minLvl ?? 0) && !fams.has(r.fam) && (!opts.side || r.gen === opts.side) && slotOpen(item, r.gen, rarity),
  );
}

export function pickWeighted (rows, rnd) {
  const total = rows.reduce((s, r) => s + r.w, 0);
  if (!total) return null;
  let x = rnd() * total;
  for (const r of rows) {
    x -= r.w;
    if (x < 0) return r;
  }
  return rows[rows.length - 1];
}

/* ------------------------------------------------------------------ apply */

const clone = (item) => ({ ...item, mods: item.mods.map((m) => ({ ...m, vals: [...m.vals] })), socketed: [...(item.socketed ?? [])], sockets: item.sockets ?? 0 });
const fail = (key, params) => ({ ok: false, key, params });
const sideFull = (item, gen) => fail(gen === 1 ? 'craft.err.noPrefix' : 'craft.err.noSuffix', { n: sideMax(item, gen) });
const PUTREFACTION_MAX = 6;

const makeMod = (row, rnd, src = 'explicit') => ({ uid: newUid(), row, vals: rollValues(row, rnd), src, fractured: false });

/** Rolls and puts a modifier on the item (returns null if the pool is empty). */
function addRandom(item, data, rnd, minLvl, side, sameTag = false) {
  let rows = eligibleRows(item, data, { minLvl, side });
  if (sameTag) {
    // Homogenising: only modifiers that share some tag with the ones the item already has.
    const tags = new Set(item.mods.flatMap((m) => m.row.tags));
    rows = rows.filter((r) => r.tags.some((t) => tags.has(t)));
  }
  const row = pickWeighted(rows, rnd);
  if (!row) return null;
  const m = makeMod(row, rnd);
  item.mods.push(m);
  return m;
}

/** Removes a removable (not fractured) modifier. Returns the removed one or null. */
function removeOne(item, rnd, side, lowest = false, onlyDesecrated = false) {
  const cand = item.mods.filter((m) => !m.fractured && (!side || m.row.gen === side) && (!onlyDesecrated || m.src === 'desecrated'));
  if (!cand.length) return null;
  const m = lowest ? cand.reduce((a, b) => (b.row.lvl < a.row.lvl ? b : a)) : cand[Math.floor(rnd() * cand.length)];
  item.mods.splice(item.mods.indexOf(m), 1);
  return m;
}

export const sideOf = (omens) => (omens.some((o) => o.effect === 'sinistral') ? 1 : omens.some((o) => o.effect === 'dextral') ? 2 : undefined);

const LORDS = ['kurgal', 'amanamu', 'ulaman'];

/** Why a material cannot be used now (null = it can). Does not change the item. */
export function whyNot(item, data, mat, omen) {
  const r = apply(item, data, mat, omen, () => 0.5);
  return r.ok ? null : { key: r.key, params: r.params };
}

/** Applies the material to the item (new copy; the original does not change). */
export function apply(src, data, mat, omens, rnd = Math.random) {
  if (omens.some((o) => !o.actions.includes(mat.action))) return fail('craft.err.omen');
  const has = (e) => omens.some((o) => o.effect === e);
  const lordOmen = omens.find((o) => LORDS.includes(o.effect));
  if (src.corrupted) return fail('craft.err.corrupted');
  const item = clone(src);
  const added = [];
  const removed = [];
  const min = mat.minLvl;
  const side = sideOf(omens);
  switch (mat.action) {
    case 'transmute': {
      if (src.rarity !== 'normal') return fail('craft.err.needNormal');
      item.rarity = 'magic';
      const m = addRandom(item, data, rnd, min);
      if (!m) return fail('craft.err.noPool');
      added.push(m);
      break;
    }
    case 'augment': {
      if (src.rarity !== 'magic') return fail('craft.err.needMagic');
      if (item.mods.length >= 2) return fail('craft.err.full');
      const m = addRandom(item, data, rnd, min);
      if (!m) return fail('craft.err.noPool');
      added.push(m);
      break;
    }
    case 'regal': {
      if (src.rarity !== 'magic') return fail('craft.err.needMagic');
      item.rarity = 'rare';
      const m = addRandom(item, data, rnd, min);
      if (!m) return fail('craft.err.noPool');
      added.push(m);
      break;
    }
    case 'alchemy': {
      if (src.rarity !== 'normal') return fail('craft.err.needNormal');
      item.rarity = 'rare';
      // With a Sinistral/Dextral omen: 3 modifiers of the chosen side and 1 of the other .
      for (let i = 0; i < 4; i++) {
        const only = side ? (i < 3 ? side : ((side === 1 ? 2 : 1))) : undefined;
        const m = addRandom(item, data, rnd, min, only);
        if (!m) return fail('craft.err.noPool');
        added.push(m);
      }
      break;
    }
    case 'exalt': {
      if (src.rarity !== 'rare') return fail('craft.err.needRare');
      const n = has('greater') ? 2 : 1;
      if (item.mods.length + n > totalMax(item)) return fail('craft.err.full');
      for (let i = 0; i < n; i++) {
        if (side && !slotOpen(item, side)) return sideFull(item, side);
        const m = addRandom(item, data, rnd, min, side, has('homogenising'));
        if (!m) return fail('craft.err.noPool');
        added.push(m);
      }
      break;
    }
    case 'chaos': {
      if (src.rarity !== 'rare') return fail('craft.err.needRare');
      const out = removeOne(item, rnd, side, has('whittling'));
      if (!out) return fail(side ? 'craft.err.noSideMods' : 'craft.err.noRemovable');
      removed.push(out);
      const m = addRandom(item, data, rnd, min);
      if (!m) return fail('craft.err.noPool');
      added.push(m);
      break;
    }
    case 'annul': {
      if (src.rarity === 'normal') return fail('craft.err.needMagicOrRare');
      const n = has('greater') ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const out = removeOne(item, rnd, side, false, has('light'));
        if (!out) return fail(has('light') ? 'craft.err.noDesecrated' : side ? 'craft.err.noSideMods' : 'craft.err.noRemovable');
        removed.push(out);
      }
      if (item.rarity === 'magic' && !item.mods.length) item.rarity = 'normal';
      break;
    }
    case 'divine': {
      if (!item.mods.length) return fail('craft.err.noMods');
      for (const m of item.mods) m.vals = rollValues(m.row, rnd);
      return { ok: true, item, added, removed, rerolled: true };
    }
    case 'fracture': {
      if (src.mods.some((m) => m.fractured)) return fail('craft.err.alreadyFractured');
      // Since 1.0 desecrated modifiers (revealed or not) can't be fractured and don't count toward the 4.
      const cand = item.mods.filter((x) => x.src !== 'desecrated' && !x.unrevealed);
      if (src.rarity !== 'rare' || cand.length < 4) return fail('craft.err.fractureNeed4');
      const m = cand[Math.floor(rnd() * cand.length)];
      m.fractured = true;
      return { ok: true, item, added, removed, rerolled: false };
    }
    case 'desecrate': {
      if (src.rarity !== 'rare') return fail('craft.err.needRare');
      if (mat.maxIlvl && src.ilvl > mat.maxIlvl) return fail('craft.err.maxIlvl', { n: mat.maxIlvl });
      if (lordOmen && !['weapon', 'jewellery'].includes(data.group)) return fail('craft.err.omenLord');
      if (has('putrefaction')) {
        // Replaces all modifiers with up to 6 unrevealed ones and corrupts the item.
        item.mods = [];
        // Alternates sides so a base with an uneven cap (Penumbra 5+1) still fills every slot.
        for (let i = 0; i < PUTREFACTION_MAX * 2 && added.length < PUTREFACTION_MAX; i++) {
          const gen = i % 2 ? 2 : 1;
          if (slotOpen(item, gen)) added.push(unrevealed(item, gen));
        }
        item.corrupted = true;
        break;
      }
      if (src.mods.some((m) => m.src === 'desecrated')) return fail('craft.err.hasDesecrated');
      const open = ([1, 2]).filter((g) => slotOpen(item, g) && (!side || g === side));
      if (!open.length) return side ? sideFull(item, side) : fail('craft.err.full');
      const gen = open[Math.floor(rnd() * open.length)];
      const u = unrevealed(item, gen);
      if (lordOmen) u.lord = lordOmen.effect;
      if (mat.altered) u.altered = true;
      if (mat.minLvl) u.minLvl = mat.minLvl;
      added.push(u);
      break;
    }
    case 'flux': {
      if (src.rarity === 'normal') return fail('craft.err.needMagicOrRare');
      const f = mat.flux;
      if (!f) return fail('craft.err.noPool');
      const targets = data.mods.filter((r) => r.fam === f.to && r.gen === 2).sort((a, b) => b.lvl - a.lvl);
      const todo = item.mods.filter((m) => f.from.includes(m.row.fam) && !m.fractured);
      if (!todo.length || !targets.length) return fail('craft.err.noResist');
      if (item.mods.some((m) => m.row.fam === f.to)) return fail('craft.err.sameFamily');
      // Since 1.0 a flux transforms a single random eligible modifier.
      const m = todo[Math.floor(rnd() * todo.length)];
      // Same tier as the source family; the value keeps its position within the range.
      const from = data.mods.filter((r) => r.fam === m.row.fam && r.gen === 2).sort((a, b) => b.lvl - a.lvl);
      const idx = Math.max(0, from.findIndex((r) => r.id === m.row.id));
      const to = targets[Math.min(idx, targets.length - 1)];
      const old = rangesOf(m.row.en)[0];
      const frac = old && old[1] > old[0] ? ((m.vals[0] ?? old[0]) - old[0]) / (old[1] - old[0]) : 0.5;
      const nr = rangesOf(to.en)[0];
      const nm = { uid: newUid(), row: to, vals: nr ? [Math.round(nr[0] + frac * (nr[1] - nr[0]))] : [], src: m.src, fractured: false };
      item.mods.splice(item.mods.indexOf(m), 1, nm);
      removed.push(m);
      added.push(nm);
      break;
    }
    case 'socket': {
      if (src.sockets <= 0) return fail('craft.err.noSockets');
      if (src.socketed.length >= src.sockets) return fail('craft.err.socketsFull');
      if (!mat.socket) return fail('craft.err.noPool');
      if (isBound(mat.socket) && src.socketed.some((s) => s.fam === mat.socket .fam)) return fail('craft.err.limited');
      item.socketed = [...item.socketed, mat.socket];
      return { ok: true, item, added, removed, rerolled: false };
    }
    case 'essence': {
      const row = mat.row;
      if (!row) return fail('craft.err.noPool');
      const perfect = mat.tier === 'perfect' || mat.tier === 'corrupted' || mat.tier === 'alloy' || !!row.removes;
      if (perfect ? src.rarity !== 'rare' : src.rarity !== 'magic') return fail(perfect ? 'craft.err.needRare' : 'craft.err.needMagic');
      if (item.mods.some((m) => m.row.fam === row.fam)) return fail('craft.err.sameFamily');
      if (row.lvl > item.ilvl) return fail('craft.err.ilvlLow', { n: row.lvl });
      if (perfect) {
        // If the side of the guaranteed modifier is full, the removal comes from that side (otherwise it would not fit).
        const out = removeOne(item, rnd, slotOpen(item, row.gen) ? undefined : row.gen);
        if (!out) return fail('craft.err.noRemovable');
        removed.push(out);
      } else item.rarity = 'rare';
      if (!slotOpen(item, row.gen)) return sideFull(item, row.gen);
      if (item.mods.filter((m) => m.src === 'essence').length >= essenceMax(item)) return fail(essenceMax(item) > 1 ? 'craft.err.essenceLimitMax' : 'craft.err.essenceLimit');
      const m = makeMod(row, rnd, 'essence');
      item.mods.push(m);
      added.push(m);
      break;
    }
  }
  return { ok: true, item, added, removed, rerolled: false };
}

/** Desecrated modifier not yet revealed (only takes the slot of side "gen"). */
function unrevealed(item, gen) {
  const uid = newUid();
  const row = { id: 'unrevealed-' + uid, fam: '__unrevealed_' + uid, gen, lvl: 0, w: 0, tags: [], en: '', pt: '' };
  const m = { uid, row, vals: [], src: 'desecrated', fractured: false, unrevealed: true };
  item.mods.push(m);
  return m;
}

/** Is there a desecrated modifier to reveal? */
/** Pick a modifier straight from the pool (like Craft of Exile): rarity goes up only as far as the new mod needs. */
export function addManual(src, row, rnd = Math.random) {
  if (src.corrupted) return fail('craft.err.corrupted');
  if (src.mods.some((m) => m.row.fam === row.fam)) return fail('craft.err.sameFamily');
  if (row.lvl > src.ilvl) return fail('craft.err.ilvlLow', { n: row.lvl });
  const order = ['magic', 'rare'];
  const fits = (r) => [1, 2].every((g) => count(src, g) + (row.gen === g ? 1 : 0) <= sideMax(src, g, r));
  const rarity = order.slice(src.rarity === 'rare' ? 1 : 0).find(fits);
  if (!rarity) return sideFull(src, row.gen);
  const item = clone(src);
  item.rarity = rarity;
  const m = makeMod(row, rnd);
  item.mods.push(m);
  return { ok: true, item, added: [m], removed: [], rerolled: false };
}

export const firstUnrevealed = (item) => item.mods.find((m) => m.unrevealed);

/**
 * The 3 reveal options: rolled by weight among the item's normal modifiers (PoE2DB: "Reveal desecrated modifiers
 * may include base modifiers") and the Abyss ones, on the unrevealed side, item level, families the item does not have yet and
 * minimum level of the bone (Ancient). Abyss ones weigh little (PoE2DB weight), so without an omen almost only normal ones appear.
 * With a lord omen (Blackblooded/Liege/Sovereign), one of the options is from that lord (PoE2DB says "guarantee a random modifier").
 */
export function revealOptions(item, data, rnd = Math.random) {
  const u = firstUnrevealed(item);
  if (!u) return [];
  const fams = new Set(item.mods.map((m) => m.row.fam));
  const other = u.altered ? (data.sources ?? []).filter((s) => s.id === 'otherworldly').flatMap((s) => s.rows) : [];
  const min = u.minLvl ?? 0;
  const ok = (r) => r.w > 0 && r.gen === u.row.gen && r.lvl <= item.ilvl && r.lvl >= min && !fams.has(r.fam);
  const pool = [...data.mods.filter(ok), ...[...data.desecrated, ...other].filter(ok)];
  const out = [];
  const take = (from) => {
    const row = pickWeighted(
      from.filter((r) => !out.some((o) => o.fam === r.fam)),
      rnd,
    );
    if (row) out.push(row);
  };
  if (u.lord) take(pool.filter((r) => r.lord === u.lord));
  const max = new Set(pool.map((r) => r.fam)).size;
  while (out.length < 3 && out.length < max) take(pool);
  return out;
}

/** Reveals: swaps the unrevealed one for the chosen option (values rolled on the spot). */
export function reveal(src, row, rnd = Math.random) {
  const item = clone(src);
  const u = firstUnrevealed(item);
  if (!u || u.row.gen !== row.gen) return null;
  const m = { uid: newUid(), row, vals: rollValues(row, rnd), src: 'desecrated', fractured: false };
  item.mods.splice(item.mods.indexOf(u), 1, m);
  return { item, added: m };
}

/** Families that can also come from essence or desecration (for the pool tags). */
export function originFamilies(data) {
  return {
    essence: new Set(data.essences.filter((r) => !r.alloy).map((r) => r.fam + '|' + r.gen)),
    desecrated: new Set(data.desecrated.map((r) => r.fam + '|' + r.gen)),
  };
}

/* ------------------------------------------------------------------ chances (pool panel) */

/**
 * Family chances for the next modifier addition. `opts` reflects the chosen material/omen
 * (minimum level, prefix only or suffix only). With no free slot, the chance is 0 and the list shows what exists in the pool.
 */
export function poolGroups(item, data, opts = {}) {
  const elig = eligibleRows(item, data, opts);
  const total = elig.reduce((s, r) => s + r.w, 0);
  const eligSet = new Set(elig);
  const onItem = new Set(item.mods.map((m) => m.row.fam));
  const byKey = new Map ();
  for (const r of data.mods) {
    if (r.w <= 0) continue;
    const k = r.fam + '|' + r.gen;
    let g = byKey.get(k);
    if (!g) byKey.set(k, (g = { fam: r.fam, gen: r.gen, rows: [], chance: 0, onItem: onItem.has(r.fam), total: 0 }));
    const can = eligSet.has(r);
    g.rows.push({ row: r, chance: can && total ? r.w / total : 0 });
    if (can && total) g.chance += r.w / total;
    g.total += r.w;
  }
  for (const g of byKey.values()) g.rows.sort((a, b) => b.row.lvl - a.row.lvl);
  const groups = [...byKey.values()].sort((a, b) => a.gen - b.gen || b.chance - a.chance || b.total - a.total);
  return { groups, totalWeight: total };
}
