// Game client language checks (GdE 0.6.6): Portuguese item text -> English (item-lang.js, small dictionaries, no
// network), the client language choice (client-lang.js), Portuguese vendor / library / waystone searches.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mem = new Map();
globalThis.localStorage ??= { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window ??= globalThis;
globalThis.location ??= { port: '' };

const L = await import('../forge/js/gde/item-lang.js');
const C = await import('../forge/js/gde/client-lang.js');
const { parseItem } = await import('../forge/js/gde/item-parser.js');
const { buildVendorRegex } = await import('../forge/js/gde/vendor-regex.js');
const { REGEX_LIBRARY } = await import('../forge/js/gde/regex-library.js');
const M = await import('../forge/js/gde/map-core.js');

// ---- translation with dictionaries shaped like the trade site lists (same ids in both languages)
const enStats = [{ entries: [{ id: 'explicit.stat_1', text: '+# to maximum Life' }, { id: 'explicit.stat_2', text: '#% increased Movement Speed' }, { id: 'explicit.stat_3', text: '+#% to Fire Resistance' }] }];
const ptStats = [{ entries: [{ id: 'explicit.stat_1', text: '+# de Vida máxima' }, { id: 'explicit.stat_2', text: 'Velocidade de Movimento aumentada em #%' }, { id: 'explicit.stat_3', text: '+#% de resistência a dano de fogo' }] }];
const names = { classes: { Boots: 'Botas' }, bases: { 'Leather Shoes': 'Sapatos de Couro' }, uniques: {}, items: {} };
const dicts = L.buildDicts(names, L.buildStatMap(ptStats, enStats));
const pt = `Classe do Item: Botas
Raridade: Raro
Passos Sombrios
Sapatos de Couro
--------
Evasão: 40 (aumentado)
--------
Nível do Item: 75
--------
+52 de Vida máxima
Velocidade de Movimento aumentada em 25%
+31% de resistência a dano de fogo
--------
Corrompido`;
assert.ok(L.isPtItemText(pt));
const en = L.translateItemText(pt, dicts);
assert.match(en, /^Item Class: Boots$/m);
assert.match(en, /^Rarity: Rare$/m);
assert.match(en, /^Leather Shoes$/m);
assert.match(en, /^Evasion: 40 \(augmented\)$/m);
assert.match(en, /^\+52 to maximum Life$/m);
assert.match(en, /^25% increased Movement Speed$/m);
assert.match(en, /^\+31% to Fire Resistance$/m);
assert.match(en, /^Corrupted$/m);
const item = parseItem(en);
assert.equal(item.itemClass, 'Boots');
assert.equal(item.base, 'Leather Shoes');
assert.ok(item.corrupted);
assert.equal(L.translateItemText('Item Class: Rings\nRarity: Rare', dicts), 'Item Class: Rings\nRarity: Rare', 'English text stays');
// advanced header
assert.equal(L.translateItemText('Classe do Item: Botas\n--------\n{ Modificador de Prefixo "Robusto" (Nível: 2) — Vida }\n+52(50-59) de Vida máxima', dicts).split('\n').slice(2).join('\n'),
  '{ Prefix Modifier "Robusto" (Tier: 2) — Vida }\n+52(50-59) to maximum Life');

// GdE 0.8.4: "1 flecha adicional" (singular) matches the site's plural; a magic name becomes its English base
{
  const e2 = [{ entries: [{ id: 'explicit.stat_a', text: 'Bow Attacks fire # additional Arrows' }] }];
  const p2 = [{ entries: [{ id: 'explicit.stat_a', text: 'Ataques com Arco disparam # flechas adicionais' }] }];
  const d2 = L.buildDicts(names, L.buildStatMap(p2, e2));
  const t = L.translateItemText('Classe do Item: Botas\nRaridade: Mágico\nSapatos de Couro Ágeis do Sábio\n--------\nAtaques com Arco disparam 1 flecha adicional', d2);
  assert.match(t, /^Bow Attacks fire 1 additional Arrows$/m);
  assert.match(t, /^Leather Shoes$/m, 'magic name becomes the English base');
}

// ---- client language: explicit choice > detected > app mode
mem.clear();
assert.equal(C.clientLang(), 'en');
C.noticeItem(pt);
assert.equal(C.clientLang(), 'pt', 'a Portuguese item sets the detected language');
C.setClientLang('en');
assert.equal(C.clientLang(), 'en', 'the player choice wins');
C.noticeItem(pt);
assert.equal(C.clientLang(), 'en');
C.setClientLang('');
assert.equal(C.clientLang(), 'pt');
C._setDicts(dicts);
assert.match(C.toEnglish(pt), /^Item Class: Boots$/m);

// ---- Portuguese searches
const sel = { classes: new Set(['boots']), options: new Set(['res:fire', 'rarity:rare']), modMode: 'any', moveSpeed: 25, minItemLevel: 70, maxReqLevel: 0 };
assert.equal(buildVendorRegex({ ...sel, lang: 'pt' }).text, '"m: bo" "de: r" "ia a dano de fogo|movimento aumentada em (2[5-9]|[3-9]\\d)%" "do item: (7\\d|[8-9]\\d)"');
assert.equal(buildVendorRegex(sel).text, '"s: boo" "y: r" "re res|(2[5-9]|[3-9]\\d)% i.*mov" "m level: (7\\d|[8-9]\\d)"');
for (const e of REGEX_LIBRARY) assert.ok(e.text && e.textPt, `library ${e.id} has both texts`);
assert.equal(REGEX_LIBRARY.find((e) => e.id === 'lib-ms').textPt, '"m: bo" "velocidade de movimento"');

// waystone tokens in Portuguese: each hits every Portuguese wording of its mod and no other mod
const json = JSON.parse(readFileSync(new URL('../assets/gde/map-mods.json', import.meta.url), 'utf8'));
const defs = M.defsFrom(json);
const tokPt = M.buildMapTokens(defs, 'pt');
assert.ok(tokPt.size > 40, `pt tokens: ${tokPt.size}`);
const lines = defs.map((d) => ({ id: d.id, lines: (d.ptPatterns ?? []).flat().map((l) => l.toLowerCase().replace(/#/g, '17')) }));
for (const [id, tok] of tokPt) {
  const rx = new RegExp(tok);
  assert.ok(lines.find((x) => x.id === id).lines.every((l) => rx.test(l)), `pt token ${tok} misses ${id}`);
  const other = lines.find((x) => x.id !== id && x.lines.some((l) => rx.test(l)));
  assert.equal(other, undefined, `pt token ${tok} of ${id} also hits ${other?.id}`);
}
const mi = M.DEFAULT_MAPINFO();
mi.mins = { rarity: 50 };
mi.interest = { 'p-rarity': 1 };
const s = M.searchBy(mi, defs, tokPt, { avoid: false, avoidSkulls: 3, find: true, minStars: 1, all: false }, 'pt');
assert.ok(s.text.includes('raridade de itens: \\+?'), s.text);

console.log(`gde lang check ok: ${tokPt.size} Portuguese waystone tokens`);
