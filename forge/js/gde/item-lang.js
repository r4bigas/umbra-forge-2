// Translator of item text copied on a Portuguese game client (Ctrl+C / Ctrl+Alt+C) into the English format the item
// parser, the waystone verdict and the price check read. Ported from Guia do Exilado 0.6.6 (MIT:
// src/app/features/item/item-lang.ts).
// - Fixed labels and values (Item Class, Rarity, Item Level, Corrupted...): table of client texts (client_strings of
//   Exiled Exchange 2, MIT).
// - Modifiers: the Portuguese text is linked to the trade site's stat id (br.pathofexile.com) and then to the English
//   text of the SAME id (www.pathofexile.com).
// - Class, base and unique names: assets/gde/names-pt.json reversed, plus the trade site's item lists aligned by order.
// Lines that cannot be translated stay as they came (they never break the reading).

export function isPtItemText(text) {
  return /^Classe do Item: /m.test(text);
}

/** Replaces numbers with "#" (same for the item and for the site) and strips the leading "+". */
export function statKey(text) {
  return text
    .replace(/ㅤ/g, '')
    .replace(/\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g, '')
    .replace(/#/g, '0')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Builds the map "pt text (normalized) → candidates" by crossing the two modifier lists by id. */
export function buildStatMap(ptStats, enStats) {
  const enById = new Map();
  for (const g of enStats) for (const e of g.entries) enById.set(e.id, e.text);
  const out = new Map();
  const add = (pt, en) => {
    const k = statKey(pt);
    const list = out.get(k) ?? [];
    if (!list.some((c) => c.pt === pt && c.en === en)) list.push({ pt, en });
    out.set(k, list);
  };
  for (const g of ptStats) {
    for (const e of g.entries) {
      const en = enById.get(e.id);
      if (!en) continue;
      add(e.text, en);
      // Multi-line modifier: the item brings one line at a time.
      const pl = e.text.split('\n');
      const el = en.split('\n');
      if (pl.length > 1 && pl.length === el.length) pl.forEach((l, i) => add(l, el[i]));
    }
  }
  return out;
}

/** A number of the item, with the optional range "45(40-49)"; group 1 is the whole number as it appears. */
const NUM = '([+-]?\\d+(?:\\.\\d+)?(?:\\([^)]*\\))?)';
const ESCAPE = /[.*+?^${}()|[\]\\]/g;

/** Expression that recognizes the Portuguese text with numbers in place of the "#" (fixed numbers of the text stay exact). */
function candRegex(c) {
  if (c.re) return c.re;
  const src = c.pt
    .replace(/ㅤ/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split('#')
    .map((p) => p.replace(ESCAPE, '\\$&'))
    // Sign glued to the "#" (the item brings the sign with the number): removed from the text, except the "-" between two numbers ("#-#").
    .map((p, i, a) => (i < a.length - 1 && (i === 0 || p.length > 1) ? p.replace(/\\\+$|-$/, '') : p))
    .join(NUM)
    .replace(/ /g, '\\s+');
  return (c.re = new RegExp('^' + src + '$', 'i'));
}


/**
 * Portuguese → English names from the trade lists (items, gems, uniques, currencies). The site returns both
 * languages in the same order, so the position links each name. Groups of different sizes are left out.
 */
export function buildNameMap(enItems, ptItems, enStatic, ptStatic) {
  const out = new Map();
  const label = (e) => e.name ?? e.type ?? e.text ?? '';
  const add = (e, pe) => {
    for (const k of ['name', 'type', 'text']) {
      const a = e[k];
      const b = pe[k];
      if (a && b && !out.has(b)) out.set(b, a);
    }
  };
  /**
   * Same order in both languages, but Portuguese may have a few entries less or more. Aligns the two lists
   * (Needleman-Wunsch in a narrow band) by comparing the letters of the names (many are alike: Zenith/Zênite).
   * Checked against poe2db names: 99.7% accuracy.
   */
  const trigrams = (s) => {
    const t = '  ' + s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '') + ' ';
    const set = new Set();
    for (let i = 0; i + 3 <= t.length; i++) set.add(t.slice(i, i + 3));
    return set;
  };
  const similarity = (a, b) => {
    let c = 0;
    for (const x of a) if (b.has(x)) c++;
    return c / (a.size + b.size - c || 1);
  };
  const align = (E, P) => {
    const N = E.length;
    const M = P.length;
    const BAND = 12;
    const GAP = -0.4;
    const NEG = -1e9;
    const Et = E.map((e) => trigrams(label(e)));
    const Pt = P.map((e) => trigrams(label(e)));
    const score = Array.from({ length: N + 1 }, () => new Map());
    const move = Array.from({ length: N + 1 }, () => new Map());
    const at = (i, j) => score[i].get(j) ?? NEG;
    score[0].set(0, 0);
    for (let i = 0; i <= N; i++) {
      for (let j = Math.max(0, i - BAND); j <= Math.min(M, i + BAND); j++) {
        if (i === 0 && j === 0) continue;
        let best = NEG;
        let mv = '';
        if (i > 0 && j > 0) {
          const v = at(i - 1, j - 1) + similarity(Et[i - 1], Pt[j - 1]) - 0.1;
          if (v > best) (best = v), (mv = 'd');
        }
        if (i > 0 && at(i - 1, j) + GAP > best) (best = at(i - 1, j) + GAP), (mv = 'u');
        if (j > 0 && at(i, j - 1) + GAP > best) (best = at(i, j - 1) + GAP), (mv = 'l');
        score[i].set(j, best);
        move[i].set(j, mv);
      }
    }
    let i = N;
    let j = M;
    while (i > 0 || j > 0) {
      const mv = move[i].get(j);
      if (mv === 'd') {
        add(E[i - 1], P[j - 1]);
        i--;
        j--;
      } else if (mv === 'u') i--;
      else if (mv === 'l') j--;
      else break;
    }
  };
  const pair = (en, pt) => {
    en.forEach((g, gi) => {
      const p = pt[gi];
      if (!p || p.id !== g.id) return;
      align(g.entries ?? [], p.entries ?? []);
    });
  };
  pair(enItems, ptItems);
  pair(enStatic, ptStatic);
  return out;
}

export function buildDicts(names, statPtToEn, tradeNames = new Map()) {
  const rev = (o = {}) => new Map(Object.entries(o).map(([en, pt]) => [pt, en]));
  // poe2db names have no apostrophe ("Alphas Howl"); the trade site requires the exact name ("Alpha's Howl").
  const exact = new Map();
  for (const en of tradeNames.values()) exact.set(en.toLowerCase().replace(/[’']/g, ''), en);
  return { statPtToEn, classes: rev(names.classes), bases: rev(names.bases), uniques: rev(names.uniques), items: rev(names.items), names: tradeNames, exact };
}

/** "Key: value" label in Portuguese → English. Used on property lines. */
const LABELS = {
  'Classe do Item': 'Item Class',
  Raridade: 'Rarity',
  'Nível do Item': 'Item Level',
  'Nível da Pedra-guia': 'Waystone Tier',
  'Tamanho da Pilha': 'Stack Size',
  Encaixes: 'Sockets',
  Qualidade: 'Quality',
  'Dano Físico': 'Physical Damage',
  'Dano Elemental': 'Elemental Damage',
  'Dano Elétrico': 'Lightning Damage',
  'Dano de Frio': 'Cold Damage',
  'Dano de Fogo': 'Fire Damage',
  'Chance de Golpe Crítico': 'Critical Hit Chance',
  'Ataques por Segundo': 'Attacks per Second',
  Armadura: 'Armour',
  Evasão: 'Evasion',
  'Escudo de Energia': 'Energy Shield',
  'Chance de Bloqueio': 'Block chance',
  'Espaços de Patuás': 'Charm Slots',
  'Salvaguarda Rúnica': 'Runic Ward',
  Espírito: 'Spirit',
  'Tempo de Recarregamento': 'Reload Time',
  'Concede Habilidade': 'Grants Skill',
  Nota: 'Note',
  Nível: 'Level',
  'Renascimentos Disponíveis': 'Revives Available',
  'Tamanho de Grupos de Monstros': 'Monster Pack Size',
  'Monstros Mágicos': 'Magic Monsters',
  'Monstros Raros': 'Rare Monsters',
  'Chance de obtenção de Pedra-guia': 'Waystone Drop Chance',
  'Raridade de Itens': 'Item Rarity',
  'Raridade de Monstros': 'Monster Rarity',
  'Efetividade do Monstro': 'Monster Effectiveness',
};

const RARITY = { Normal: 'Normal', Mágico: 'Magic', Raro: 'Rare', Único: 'Unique', Gema: 'Gem', Moeda: 'Currency' };

const FLAGS = {
  Corrompido: 'Corrupted',
  Espelhado: 'Mirrored',
  'Não identificado': 'Unidentified',
  'Corrompido Duas Vezes': 'Twice Corrupted',
  'Sem Identificação': 'Unidentified',
  'Não Identificado': 'Unidentified',
  Santificado: 'Sanctified',
};

const ATTR = { For: 'Str', Des: 'Dex', Int: 'Int', Força: 'Strength', Destreza: 'Dexterity', Inteligência: 'Intelligence' };

// The Portuguese client writes the suffix sometimes in Portuguese ((runa)), sometimes already in English ((rune), as in items copied in game).
const SUFFIX_KIND = {
  implícito: 'implicit',
  runa: 'rune',
  melhoria: 'enchant',
  profanado: 'desecrated',
  criado: 'crafted',
  rompido: 'fractured',
  implicit: 'implicit',
  rune: 'rune',
  enchant: 'enchant',
  desecrated: 'desecrated',
  crafted: 'crafted',
  fractured: 'fractured',
};

/** Modifier header of Ctrl+Alt+C: { Modificador de Prefixo "Nome" (Nível: 1) — Tags } → English format. */
function translateHeader(line) {
  // "{ Melhoria de Corrupção — Vida }" and "{ Melhoria }": without the word "Modificador" (in English: Corruption Enhancement / Enhancement).
  const enh = /^\{\s*Melhoria(\s+de\s+Corrup[çc][ãa]o)?\s*(?:—\s*(.+?))?\s*\}$/i.exec(line);
  if (enh) return `{ ${enh[1] ? 'Corruption Enhancement' : 'Enhancement'}${enh[2] ? ` — ${enh[2]}` : ''} }`;
  const m = /^\{\s*(.*?)\s*(?:"([^"]+)")?\s*(?:\((?:Nível|Nivel|Categoria|Tier|Rank)\s*:\s*(\d+)\))?\s*(?:—\s*(.+?))?\s*\}$/i.exec(line);
  if (!m) return line;
  const words = m[1].toLowerCase();
  const origin = /profan/.test(words) ? 'Desecrated' : /rompid|fratur/.test(words) ? 'Fractured' : /cri(ou|ado)|mestre/.test(words) ? 'Crafted' : /ess[êe]ncia/.test(words) ? 'Essence' : /corromp/.test(words) ? 'Corrupted' : '';
  const kind = /prefixo/.test(words) ? 'Prefix Modifier' : /sufixo/.test(words) ? 'Suffix Modifier' : /impl[íi]cito/.test(words) ? 'Implicit Modifier' : /[úu]nico/.test(words) ? 'Unique Modifier' : /runa/.test(words) ? 'Rune Modifier' : /melhoria/.test(words) ? 'Enchant Modifier' : 'Modifier';
  const name = m[2] ? ` "${m[2]}"` : '';
  const tier = m[3] ? ` (Tier: ${m[3]})` : '';
  const tags = m[4] ? ` — ${m[4]}` : '';
  return `{ ${origin ? origin + ' ' : ''}${kind}${name}${tier}${tags} }`;
}

/** Modifier line: finds the id by the Portuguese text and returns the English text with the same numbers. */
function translateModLine(line, d) {
  const clean = line.replace(/ㅤ/g, '').trim();
  let body = clean;
  let suffix = '';
  const sm = /\s\((implícito|runa|melhoria|profanado|criado|rompido|implicit|rune|enchant|desecrated|crafted|fractured)\)$/i.exec(clean);
  if (sm) {
    body = clean.slice(0, sm.index);
    suffix = ` (${SUFFIX_KIND[sm[1].toLowerCase()]})`;
  }
  // "Legado de Prata(Ametista-Topázio)": the color range is not part of the modifier text.
  body = body.replace(/\s*\((?:[^\d()\s]+)-(?:[^\d()\s]+)\)/, '');
  let unscal = '';
  const um = /\s+—\s+Valor não escalável$/.exec(body);
  if (um) {
    body = body.slice(0, um.index);
    unscal = ' — Unscalable Value';
  }
  const tryBody = (text) => {
  const cands = d.statPtToEn.get(statKey(text));
  if (!cands) return '';
  let filled = '';
  for (const c of cands) {
    const m = candRegex(c).exec(text.trim());
    if (!m) continue;
    // The item numbers (with the "45(40-49)" range when present) go in place of the "#" of the English text.
    // Portuguese text with "-#" (inverted meaning: "-7% de dano" = "7% less Damage"): the number goes in without the sign.
    const inverted = /-#/.test(c.pt);
    let i = 1;
    filled = c.en.replace(/\+?#/g, () => {
      const t = m[i++];
      return t === undefined ? '#' : inverted ? t.replace(/^-/, '') : t;
    });
    break;
  }
  return filled;
  };
  // "Tem 2 espaços de patuá" on the item, "Tem # espaço de patuá" on the site: if not found, tries again with the words in singular.
  // The site has some texts only in singular, and only "aumentado" (same id as "reduced") (GdE 0.8.4).
  const reduced = /\breduzid([oa]s?)\b/.test(body) ? tryBody(body.replace(/\breduzid([oa]s?)\b/, 'aumentad$1')) : '';
  // The game writes 1 in singular ("1 flecha adicional"); the site only has the plural ("# flechas adicionais").
  const m1 = /(^|\s)1 (\p{L}+)(?: (\p{L}+))?$/u.exec(body);
  const words = m1 ? [m1[2], m1[3]].filter(Boolean) : [];
  const plural = (w) => (w.endsWith('al') ? w.slice(0, -2) + 'ais' : w + 's');
  const one = m1 && words.every((w) => /(?:[ao]|al)$/.test(w)) ? body.slice(0, m1.index) + `${m1[1]}1 ${words.map(plural).join(' ')}` : '';
  const filled = tryBody(body) || tryBody(body.replace(/\b(\p{L}{3,})s\b/gu, '$1')) || (one && tryBody(one)) || reduced.replace(/\bincreased\b/, 'reduced');
  if (!filled) return line;
  return filled + unscal + suffix;
}

function translateProperty(line, d) {
  const m = /^([^:{]+?):\s*(.*)$/.exec(line);
  if (!m) return null;
  const label = LABELS[m[1].trim()];
  if (!label) return null;
  let value = m[2].replace(/\(aumentado\)/gi, '(augmented)').replace(/\(n[ãa]o atendido\)/gi, '(unmet)');
  if (label === 'Rarity') value = RARITY[value.trim()] ?? value;
  if (label === 'Item Class') value = d.classes.get(value.trim()) ?? value;
  return `${label}: ${value}`;
}

/** English base inside a magic item's name ("Anel de Rubi Brilhante do X" -> "Ruby Ring"): the longest Portuguese base, whole words only. */
function magicBasePt(line, d) {
  let best = '';
  for (const pt of d.bases.keys()) {
    if (pt.length <= best.length) continue;
    const at = line.indexOf(pt);
    if (at < 0) continue;
    const before = at === 0 || line[at - 1] === ' ';
    const after = at + pt.length === line.length || line[at + pt.length] === ' ';
    if (before && after) best = pt;
  }
  return best ? (d.bases.get(best) ?? null) : null;
}

/**
 * Translates the text of a Portuguese item into the English format. If the text is not Portuguese, returns it as it came.
 */
export function translateItemText(raw, d) {
  if (!isPtItemText(raw)) return raw;
  const lines = raw.replace(/\r/g, '').split('\n');
  const out = [];
  let section = 0;
  let rarity = '';
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^-{8}$/.test(line)) {
      section++;
      out.push(line);
      continue;
    }
    if (!line) {
      out.push(rawLine);
      continue;
    }
    // Item header: names (unique: name + base; rare: name + base; magic/normal: one line)
    if (section === 0) {
      const p = translateProperty(line, d);
      if (p) {
        if (p.startsWith('Rarity: ')) rarity = p.slice(8);
        out.push(p);
        continue;
      }
      const known = d.uniques.get(line) ?? d.bases.get(line) ?? d.items.get(line) ?? d.names.get(line);
      if (!known && rarity === 'Magic') {
        // Magic item: the line becomes the English base, or the base search would find nothing (GdE 0.8.4).
        const base = magicBasePt(line, d);
        if (base) {
          out.push(base);
          continue;
        }
      }
      // A rare's random name is not in the lists: stays as it came.
      out.push(known ? (d.exact?.get(known.toLowerCase().replace(/[’']/g, '')) ?? known) : line);
      continue;
    }
    if (FLAGS[line]) {
      out.push(FLAGS[line]);
      continue;
    }
    if (line.startsWith('{')) {
      out.push(translateHeader(line));
      continue;
    }
    if (line === 'Requisitos:') {
      out.push('Requirements:');
      continue;
    }
    // "Requer: Nível 55, 30 For, 20 Int" (PoE2, on a single line)
    if (line.startsWith('Requer: ')) {
      out.push('Requires: ' + line.slice(8).replace(/Nível/g, 'Level').replace(/\b(For|Des|Int)\b/g, (a) => ATTR[a] ?? a));
      continue;
    }
    // Inside the requirements block: "Nível: 55", "For: 30"...
    const req = /^(Nível|For|Des|Int|Força|Destreza|Inteligência):\s*(\d+)(.*)$/.exec(line);
    if (req && (out[out.length - 1] === 'Requirements:' || /^(Level|Str|Dex|Int|Strength|Dexterity|Intelligence): /.test(out[out.length - 1] ?? ''))) {
      out.push(`${req[1] === 'Nível' ? 'Level' : (ATTR[req[1]] ?? req[1])}: ${req[2]}${req[3]}`);
      continue;
    }
    // Like EE2, "Concede Habilidade" is a skill mod on the site ("Grants Skill: Level # X"), not a property (GdE 0.8.4).
    if (line.startsWith('Concede Habilidade: ')) {
      const skill = translateModLine(line, d);
      if (skill !== line) {
        out.push(skill);
        continue;
      }
    }
    const prop = translateProperty(line, d);
    if (prop) {
      out.push(prop);
      continue;
    }
    if (line.startsWith('Encaixes: ')) {
      out.push('Sockets: ' + line.slice(10));
      continue;
    }
    out.push(translateModLine(line, d));
  }
  return out.join('\n');
}
