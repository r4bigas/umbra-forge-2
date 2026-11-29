// Self-check for the Regex tab's search builder (ported from Guia do Exilado). Run: node tools/gde_regex_check.mjs
// Expected strings are derived by hand from GdE's src/app/core/vendor-regex.ts and regex.ts.
import assert from 'node:assert/strict';
import { SEARCH_LIMIT, atLeast, atMost, buildVendorRegex, buildGemSearches } from '../forge/js/gde/vendor-regex.js';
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

console.log('gde regex check: ok');
