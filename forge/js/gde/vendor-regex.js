// Vendor search builder (PoE2 search box: Ctrl+F at a vendor or stash), ported from Guia do Exilado
// (src/app/core/vendor-regex.ts and src/app/core/regex.ts, MIT). Game syntax: terms in quotes; "a|b" = OR;
// space-separated terms = AND; regex is accepted. Patterns are short slices of the item text (English client).

/** Character limit of the game's search box. */
export const SEARCH_LIMIT = 250;

const o = (id, en, pt, pattern) => ({ id, en, pt, pattern });

/** Item classes sold during the campaign. The "s: xx" pattern matches "Item Class: Xx...". */
export const VENDOR_CLASSES = [
  {
    id: 'armour', en: 'Armour', pt: 'Armaduras',
    options: [
      o('helmets', 'Helmets', 'Elmos', 's: he'),
      o('body', 'Body Armours', 'Peitorais', 's: bod'),
      o('gloves', 'Gloves', 'Luvas', 's: gl'),
      o('boots', 'Boots', 'Botas', 's: boo'),
    ],
  },
  {
    id: 'offhand', en: 'Off-hand', pt: 'Mão secundária',
    options: [
      o('shields', 'Shields', 'Escudos', 's: sh'),
      o('bucklers', 'Bucklers', 'Broquéis', 's: bu'),
      o('foci', 'Foci', 'Focos', 's: fo'),
      o('quivers', 'Quivers', 'Aljavas', 's: qui'),
    ],
  },
  {
    id: 'weapon1h', en: 'One-handed weapons', pt: 'Armas de uma mão',
    options: [
      o('wands', 'Wands', 'Varinhas', 's: wa'),
      o('sceptres', 'Sceptres', 'Cetros', 's: sc'),
      o('swords1', 'One Hand Swords', 'Espadas de Uma Mão', 's: one hand sw'),
      o('axes1', 'One Hand Axes', 'Machados de Uma Mão', 's: one hand ax'),
      o('maces1', 'One Hand Maces', 'Maças de Uma Mão', 's: one hand m'),
      o('spears', 'Spears', 'Lanças', 's: spe'),
      o('claws', 'Claws', 'Garras', 's: cl'),
      o('daggers', 'Daggers', 'Adagas', 's: da'),
      o('flails', 'Flails', 'Manguais', 's: fl'),
    ],
  },
  {
    id: 'weapon2h', en: 'Two-handed weapons', pt: 'Armas de duas mãos',
    options: [
      o('bows', 'Bows', 'Arcos', 's: bow'),
      o('crossbows', 'Crossbows', 'Bestas', 's: cr'),
      o('staves', 'Staves', 'Cajados', 's: st'),
      o('qstaves', 'Quarterstaves', 'Bastões', 's: qua'),
      o('swords2', 'Two Hand Swords', 'Espadas de Duas Mãos', 's: two hand sw'),
      o('axes2', 'Two Hand Axes', 'Machados de Duas Mãos', 's: two hand ax'),
      o('maces2', 'Two Hand Maces', 'Maças de Duas Mãos', 's: two hand m'),
      o('talismans', 'Talismans', 'Talismãs', 's: ta'),
      o('traps', 'Traps', 'Armadilhas', 's: tra'),
    ],
  },
  {
    id: 'jewellery', en: 'Jewellery', pt: 'Acessórios',
    options: [o('amulets', 'Amulets', 'Amuletos', 's: am'), o('rings', 'Rings', 'Anéis', 's: ri'), o('belts', 'Belts', 'Cintos', 's: be')],
  },
];

/** Property/modifier groups. Each group becomes one term (OR inside, AND between groups). */
export const VENDOR_GROUPS = [
  {
    id: 'rarity', en: 'Rarity', pt: 'Raridade',
    options: [o('rare', 'Rare', 'Raro', 'y: r'), o('magic', 'Magic', 'Mágico', 'y: m'), o('normal', 'Normal', 'Normal', 'y: n')],
  },
  {
    id: 'defence', en: 'Base defence', pt: 'Defesa da base',
    options: [
      o('ar', 'Armour', 'Armadura', '^armo'),
      o('ev', 'Evasion Rating', 'Evasão', '^eva'),
      o('es', 'Energy Shield', 'Escudo de Energia', '^ene'),
    ],
  },
  {
    id: 'props', en: 'Additional features', pt: 'Características adicionais',
    options: [
      o('sockets', 'Sockets', 'Soquetes', 'ts: s'),
      o('quality', 'Quality', 'Qualidade', 'y: \\+'),
    ],
  },
  {
    id: 'res', en: 'Resistances', pt: 'Resistências',
    options: [
      o('fire', 'Fire Resistance', 'Resist. a fogo', 're res'),
      o('cold', 'Cold Resistance', 'Resist. a gelo', 'ld res'),
      o('light', 'Lightning Resistance', 'Resist. a raio', 'ng res'),
      o('chaos', 'Chaos Resistance', 'Resist. a caos', 'os res'),
      o('allres', 'All Elemental Resistances', 'Todas as resist. elementais', 'l ele'),
    ],
  },
  {
    id: 'defmods', en: 'Life, Mana & Spirit', pt: 'Vida, Mana e Spirit',
    options: [
      o('life', 'Maximum Life', 'Vida máxima', 'm life'),
      o('mana', 'Maximum Mana', 'Mana máxima', 'm mana'),
      o('esmod', 'Maximum Energy Shield', 'Escudo de energia máximo', 'm ene'),
      o('spirit', '+# to Spirit', '+# de Espírito', 'o spi'),
    ],
  },
  {
    id: 'other', en: 'Other', pt: 'Outros',
    options: [o('rarity', 'Increased Rarity of Items', 'Raridade de itens', 'd rari')],
  },
  {
    id: 'damage', en: 'Damage', pt: 'Dano',
    options: [
      o('flatphys', 'Adds Physical Damage', 'Dano físico adicional', 'adds.*phy'),
      o('flatele', 'Adds Elemental Damage', 'Dano elemental adicional', 'adds.*(fi|co|li)'),
      o('flatfire', 'Adds Fire Damage', 'Dano de fogo adicional', 'adds.*fire'),
      o('flatcold', 'Adds Cold Damage', 'Dano de gelo adicional', 'adds.*cold'),
      o('flatlight', 'Adds Lightning Damage', 'Dano de raio adicional', 'adds.*lig'),
      o('incphys', 'Increased Physical Damage', 'Dano físico aumentado', 'd phy'),
      o('spelldmg', 'Spell Damage', 'Dano de feitiço', 'ell da'),
    ],
  },
  {
    id: 'speed', en: 'Speed & critical', pt: 'Velocidade e crítico',
    options: [
      o('aspd', 'Attack Speed', 'Velocidade de ataque', 'ck sp'),
      o('cspd', 'Cast Speed', 'Velocidade de conjuração', 'st sp'),
      o('crit', 'Critical Hit Chance', 'Chance de acerto crítico', 'l hit c'),
    ],
  },
  {
    id: 'skills', en: '+# to level of skills', pt: '+# nível de habilidades',
    options: [
      o('anyskill', 'Any skills', 'Qualquer habilidade', '^\\+.*ills$'),
      o('spell', 'All spell skills', 'Todos os feitiços', '^\\+.*all sp.*ls$'),
      o('fire', 'Fire spell skills', 'Feitiços de fogo', '^\\+.*re sp.*ls$'),
      o('cold', 'Cold spell skills', 'Feitiços de gelo', '^\\+.*ld sp.*ls$'),
      o('light', 'Lightning spell skills', 'Feitiços de raio', '^\\+.*ng sp.*ls$'),
      o('chaos', 'Chaos spell skills', 'Feitiços de caos', '^\\+.*os sp.*ls$'),
      o('phys', 'Physical spell skills', 'Feitiços físicos', '^\\+.*al sp.*ls$'),
      o('melee', 'Melee skills', 'Habilidades corpo a corpo', '^\\+.*ee sk.*ls$'),
      o('proj', 'Projectile skills', 'Habilidades de projétil', '^\\+.*ile sk.*ls$'),
      o('minion', 'Minion skills', 'Habilidades de lacaios', '^\\+.*ion sk.*ls$'),
    ],
  },
  {
    id: 'attr', en: 'Attributes', pt: 'Atributos',
    options: [
      o('str', 'Strength', 'Força', 'o (all a|str)'),
      o('dex', 'Dexterity', 'Destreza', 'o (all a|dex)'),
      o('int', 'Intelligence', 'Inteligência', 'o (all a|int)'),
    ],
  },
];

/** Regex for integers >= n (up to 99), e.g. 15 -> "(1[5-9]|[2-9]\d)". */
export function atLeast(n) {
  n = Math.max(0, Math.min(99, Math.floor(n)));
  if (n <= 0) return '\\d+';
  const t = Math.floor(n / 10);
  const u = n % 10;
  const parts = [];
  if (t === 0) parts.push(u === 9 ? '9' : `[${u}-9]`, '[1-9]\\d');
  else {
    parts.push(u === 0 ? `${t}\\d` : u === 9 ? `${t}9` : `${t}[${u}-9]`);
    if (t < 9) parts.push(t + 1 === 9 ? '9\\d' : `[${t + 1}-9]\\d`);
  }
  return parts.length === 1 ? parts[0] : `(${parts.join('|')})`;
}

/** Regex for integers <= n (1..99), e.g. 33 -> "([1-9]|[1-2]\d|3[0-3])". */
export function atMost(n) {
  n = Math.max(1, Math.min(99, Math.floor(n)));
  const t = Math.floor(n / 10);
  const u = n % 10;
  const parts = [t === 0 ? `[1-${u}]` : '[1-9]'];
  if (t >= 2) parts.push(t === 2 ? '1\\d' : `[1-${t - 1}]\\d`);
  if (t >= 1) parts.push(u === 0 ? `${t}0` : `${t}[0-${u}]`);
  return parts.length === 1 ? parts[0] : `(${parts.join('|')})`;
}

const MOD_GROUPS = new Set(['res', 'defmods', 'damage', 'speed', 'skills', 'attr', 'other']);

/**
 * Builds the final search. sel = { classes: Set, options: Set ("group:option"), modMode: 'any'|'all',
 * moveSpeed, minItemLevel, maxReqLevel } (0 = off). Returns the terms (each quoted in text) and the full text.
 */
export function buildVendorRegex(sel) {
  const terms = [];
  const cls = VENDOR_CLASSES.flatMap((g) => g.options).filter((c) => sel.classes.has(c.id));
  if (cls.length) terms.push(cls.map((c) => c.pattern).join('|'));

  const modPieces = [];
  for (const g of VENDOR_GROUPS) {
    const picked = g.options.filter((x) => sel.options.has(`${g.id}:${x.id}`)).map((x) => x.pattern);
    if (!picked.length) continue;
    if (MOD_GROUPS.has(g.id)) {
      if (sel.modMode === 'all') terms.push(...picked);
      else modPieces.push(...picked);
    } else terms.push(picked.join('|'));
  }
  if (sel.moveSpeed > 0) {
    const ms = `${atLeast(sel.moveSpeed)}% i.*mov`;
    if (sel.modMode === 'all') terms.push(ms);
    else modPieces.push(ms);
  }
  if (modPieces.length) terms.push(modPieces.join('|'));
  if (sel.minItemLevel > 0) terms.push(`m level: ${atLeast(sel.minItemLevel)}`);
  if (sel.maxReqLevel > 0) terms.push(`s: level ${atMost(sel.maxReqLevel)}\\b`);

  const text = terms.map((t) => `"${t}"`).join(' ');
  return { terms, text, over: text.length > SEARCH_LIMIT };
}

function escapeName(name) {
  return name
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '.');
}

/**
 * Gem name searches split into parts of at most 250 characters (GdE core/regex.ts; no UI uses it yet).
 * exact=true  -> ^(name.one|name.two)$   (matches only the name line)
 * exact=false -> name.one|name.two
 */
export function buildGemSearches(names, exact) {
  const wrap = (body) => (exact ? `^(${body})$` : body);
  const overhead = wrap('').length;
  const parts = [];
  let cur = [];
  let len = 0;
  for (const raw of [...new Set(names)]) {
    const p = escapeName(raw);
    const add = (cur.length ? 1 : 0) + p.length;
    if (cur.length && overhead + len + add > SEARCH_LIMIT) {
      parts.push(wrap(cur.join('|')));
      cur = [];
      len = 0;
    }
    cur.push(p);
    len += (cur.length > 1 ? 1 : 0) + p.length;
  }
  if (cur.length) parts.push(wrap(cur.join('|')));
  return parts;
}
