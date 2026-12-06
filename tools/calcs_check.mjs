// Self-check for the Calcs headline numbers and bands: the engine exposes api.calcs_summary, the Calcs view asks for
// it, and the keys the view builds at runtime (bands, hit types) exist in both languages.
// Run: node tools/calcs_check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const lua = read('../app/engine/api.lua');
assert.ok(lua.includes('function api.calcs_summary()'), 'api.calcs_summary in api.lua');
const types = [...lua.slice(lua.indexOf('function api.calcs_summary()')).match(/ipairs\(\{ ([^}]+) \}\)/)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
assert.equal(types.length, 5, 'hit types');
const views = read('../forge/js/views.js');
assert.ok(views.includes("engine.call('calcs_summary')"), 'Calcs view asks for the summary');
for (const [name, file] of [['pt', '../forge/js/i18n/pt.js'], ['en', '../forge/js/i18n/en.js']]) {
  const s = read(file);
  for (const b of ['offence', 'defence', 'other']) assert.ok(s.includes(`'v.calc.band.${b}':`), `${name}: v.calc.band.${b}`);
  for (const ty of types) assert.ok(s.includes(`'v.calc.s.hit.${ty}':`), `${name}: v.calc.s.hit.${ty}`);
}
console.log('calcs check ok: ' + types.length + ' hit types, 3 bands');
