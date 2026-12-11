// Self-check for the Regex tab's search builder (ported from Guia do Exilado). Run: node tools/gde_regex_check.mjs
// Expected strings are derived by hand from GdE's src/app/core/vendor-regex.ts and regex.ts.
import assert from 'node:assert/strict';
import { SEARCH_LIMIT, VENDOR_CLASSES, atLeast, atMost, buildVendorRegex, buildGemSearches } from '../forge/js/gde/vendor-regex.js';
import { REGEX_LIBRARY } from '../forge/js/gde/regex-library.js';

assert.equal(SEARCH_LIMIT, 250);

// number ranges
assert.equal(atLeast(0), '\\d+');
assert.equal(atLeast(9), '(9|[1-9]\\d)');
assert.equal(atLeast(10), '(1\\d|[2-9]\\d)');
assert.equal(atLeast(15), '(1[5-9]|[2-9]\\d)');
assert.equal(atLeast(80), '(8\\d|9\\d)');
assert.equal(atLeast(99), '99');
assert.equal(atMost(5), '[1-5]');
assert.equal(atMost(20), '([1-9]|1\\d|20)');
assert.equal(atMost(33), '([1-9]|[1-2]\\d|3[0-3])');

const sel = (o) => ({ classes: new Set(), options: new Set(), modMode: 'any', moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0, ...o });

assert.deepEqual(buildVendorRegex(sel({})), { terms: [], text: '', over: false });
// "any": modifiers from all mod groups join in one OR term
assert.equal(buildVendorRegex(sel({ classes: new Set(['boots']), options: new Set(['res:fire', 'res:cold', 'defmods:life']) })).text,
  '"s: boo" "re res|ld res|m life"');
// "all": each modifier is its own AND term, move speed too
assert.equal(buildVendorRegex(sel({ classes: new Set(['boots']), options: new Set(['res:fire']), modMode: 'all', moveSpeed: 10 })).text,
  '"s: boo" "re res" "(1\\d|[2-9]\\d)% i.*mov"');
// property groups stay one OR term each, whatever the mode; class order follows the catalogue
assert.equal(buildVendorRegex(sel({ classes: new Set(['rings', 'helmets']), options: new Set(['rarity:magic', 'rarity:rare']), modMode: 'all' })).text,
  '"s: he|s: ri" "y: r|y: m"');
assert.equal(buildVendorRegex(sel({ minItemLevel: 50, maxReqLevel: 9 })).text, '"m level: (5\\d|[6-9]\\d)" "s: level [1-9]\\b"');
// over the game's limit is flagged
const every = new Set(['res', 'damage', 'skills', 'speed', 'defmods', 'attr'].flatMap((g) => {
  return { res: ['fire', 'cold', 'light', 'chaos', 'allres'], damage: ['flatphys', 'flatele', 'flatfire', 'flatcold', 'flatlight', 'incphys', 'spelldmg'],
    skills: ['anyskill', 'spell', 'fire', 'cold', 'light', 'chaos', 'phys', 'melee', 'proj', 'minion'], speed: ['aspd', 'cspd', 'crit'],
    defmods: ['life', 'mana', 'esmod', 'spirit'], attr: ['str', 'dex', 'int'] }[g].map((o) => `${g}:${o}`);
}));
const big = buildVendorRegex(sel({ options: every }));
assert.ok(big.text.length > SEARCH_LIMIT && big.over);

// library: built entries match the builder, fixed texts kept
const lib = Object.fromEntries(REGEX_LIBRARY.map((e) => [e.id, e]));
assert.equal(lib['lib-chaosres'].text, '"os res"');
assert.equal(lib['lib-ms'].text, '"s: boo" "movement speed"');
assert.equal(lib['lib-wand'].text, '"s: wa" "ell da|st sp|^\\+.*ills$"');
assert.ok(REGEX_LIBRARY.every((e) => e.text && e.text.length <= SEARCH_LIMIT), 'every library search fits the game box');
assert.equal(new Set(REGEX_LIBRARY.map((e) => e.id)).size, REGEX_LIBRARY.length, 'library ids are unique');

// gem searches: escaping, exact wrapper, 250-character split
assert.deepEqual(buildGemSearches(['Fire Ball', 'Ice Nova', 'Fire Ball'], true), ['^(fire.ball|ice.nova)$']);
assert.deepEqual(buildGemSearches(['A+B (x)'], false), ['a\\+b.\\(x\\)']);
const names = Array.from({ length: 60 }, (_, i) => `Gem Name ${String(i).padStart(2, '0')}`); // 11 chars each once escaped
for (const exact of [true, false]) {
  const parts = buildGemSearches(names, exact);
  assert.ok(parts.length > 1, 'long lists are split');
  assert.ok(parts.every((p) => p.length <= SEARCH_LIMIT), 'each part fits 250 characters');
  const back = parts.flatMap((p) => (exact ? p.slice(2, -2) : p).split('|'));
  assert.deepEqual(back, names.map((n) => n.toLowerCase().replace(/\s+/g, '.')), 'every name kept, in order');
  // greedy: the next name would not have fit in the previous part
  for (let i = 0; i < parts.length - 1; i++) assert.ok(parts[i].length + 1 + 11 > SEARCH_LIMIT);
}

// GdE 0.6.6 tablet / relic / item base searches: every stat token hits its own line and no other line of the file,
// every base token hits its own name (inside its class) and no other base, in the English and Portuguese client
{
  const { readdirSync, readFileSync } = await import('node:fs');
  const M = await import('../forge/js/gde/mod-regex.js');
  const dir = new URL('../assets/gde/regex/', import.meta.url);
  const sample = (line) => line.toLowerCase().replace(/#/g, '17');
  let files = 0, checked = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const data = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    files++;
    for (const lang of ['en', 'pt']) {
      const tokens = M.modTokens(data, lang);
      const lines = M.statLines(data);
      const texts = lines.map((l) => sample(lang === 'pt' ? l.pt : l.en));
      lines.forEach((l, i) => {
        const term = tokens.term(l.key);
        assert.ok(term, `${f} ${lang}: no token for ${l.en}`);
        const re = new RegExp(term, 'i');
        assert.ok(re.test(texts[i]), `${f} ${lang}: "${term}" misses its line ${texts[i]}`);
        const hit = texts.findIndex((x, j) => j !== i && x !== texts[i] && re.test(x));
        assert.equal(hit, -1, `${f} ${lang}: "${term}" also hits ${texts[hit]}`);
        checked++;
      });
      const names = data.bases.map((b) => (lang === 'pt' ? b.pt : b.en).toLowerCase());
      data.bases.forEach((b, i) => {
        const re = new RegExp(tokens.base(b.en), 'i');
        assert.ok(re.test(names[i]), `${f} ${lang}: base token misses ${names[i]}`);
        // a name inside another name ("veridical chain" in "runemastered veridical chain") cannot be told apart
        const other = names.findIndex((x, j) => j !== i && x !== names[i] && !x.includes(names[i]) && re.test(x));
        assert.equal(other, -1, `${f} ${lang}: base token of ${names[i]} also hits ${names[other]}`);
      });
    }
  }
  // minimums: "#% increased X" with min 45 accepts 45 and 120, rejects 44
  assert.equal(M.numberAtLeast(45), '(4[5-9]|[5-9]\\d|\\d{3,})');
  const tablet = JSON.parse(readFileSync(new URL('tablet.json', dir), 'utf8'));
  const tt = M.modTokens(tablet, 'en');
  const eff = M.statLines(tablet).find((l) => /Effectiveness/.test(l.en));
  const re = new RegExp(tt.term(eff.key, 12), 'i');
  assert.ok(re.test('monsters have 12% increased effectiveness') && re.test('monsters have 15% increased effectiveness'));
  assert.ok(!re.test('monsters have 11% increased effectiveness'), 'below the minimum');
  const s = M.buildModSearch({ required: ['y: r'], picked: [{ key: eff.key, gen: eff.gen, min: 0 }], mode: 'any' }, tt);
  assert.ok(s.text.startsWith('"y: r" "') && !s.over);
  console.log(`  mod-regex: ${files} files, ${checked} stat tokens`);
}

// GdE 0.7.0: Staves no longer matches "Item Class: Stackable Currency" (the game search is a case-insensitive regex)
{
  const st = VENDOR_CLASSES.flatMap((g) => g.options).find((o) => o.id === 'staves');
  const re = new RegExp(st.pattern, 'i');
  assert.ok(re.test('Item Class: Staves') && !re.test('Item Class: Stackable Currency'), 'staves pattern');
}

// GdE 0.8.4: 1.0 shield classes and longer crossbow/talisman patterns; "all equipment" merges every class's lines
{
  const opts = VENDOR_CLASSES.flatMap((g) => g.options);
  const cls = (id) => new RegExp(opts.find((o) => o.id === id).pattern, 'i');
  assert.ok(cls('tower').test('Item Class: Tower Shields') && cls('crest').test('Item Class: Crest Shields') && cls('targes').test('Item Class: Targes'));
  assert.ok(!cls('crossbows').test('Item Class: Crest Shields'), 'crossbows no longer hits Crest Shields');
  assert.ok(!cls('talismans').test('Item Class: Targes'), 'talismans no longer hits Targes');
  const r = buildVendorRegex(sel({ classes: new Set(['tower', 'crest']), lang: 'pt' }));
  assert.ok(!/m: esc\|m: esc/.test(r.text), 'same Portuguese pattern only once');
  const M = await import('../forge/js/gde/mod-regex.js');
  const { readFileSync } = await import('node:fs');
  const dir = new URL('../assets/gde/regex/', import.meta.url);
  const rings = JSON.parse(readFileSync(new URL('rings.json', dir), 'utf8'));
  const boots = JSON.parse(readFileSync(new URL('boots.json', dir), 'utf8'));
  const merged = M.mergeModData(rings, [rings, boots]);
  assert.equal(merged.bases, rings.bases, 'bases stay the class\'s');
  assert.equal(merged.mods.length, rings.mods.length + boots.mods.length);
  const ms = M.statLines(merged).find((l) => /Movement Speed/i.test(l.en));
  assert.ok(ms, 'boots movement speed offered on rings');
  assert.ok(M.modTokens(merged, 'en').term(ms.key), 'token made against every class');
}

console.log('gde regex check: ok');
