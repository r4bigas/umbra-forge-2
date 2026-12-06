// Self-check for the Otimizar tab: every finding code api.build_review can return (app/engine/api.lua) has its title
// (opt.f.<code>) and fix (opt.fix.<code>) in both languages, every gem optimiser error (GEMOPT:<code>) and rare designer
// error (RAREOPT:<code>) and skip reason has its message, and the tab is wired in the shell.
// Run: node tools/optimize_check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const lua = read('../app/engine/api.lua');
const body = lua.slice(lua.indexOf('function api.build_review()'), lua.indexOf('-- ------------------------------------------------------------------ sets and loadouts'));
const codes = [...new Set([...body.matchAll(/, "([a-z]\w+)", (?:"(?:tree|skills|items|config)"|tab|nil)/g)].map((m) => m[1]))];
assert.ok(codes.length >= 15, 'finding codes found: ' + codes.length);
const gemCodes = [...new Set([...lua.matchAll(/GEMOPT:([A-Z_]+)/g)].map((m) => m[1]))];
assert.ok(gemCodes.length >= 4 && lua.includes('function api.gem_opt(') && lua.includes('function api.gem_opt_apply('), 'gem optimiser in api.lua');
const rare = lua.slice(lua.indexOf('-- ------------------------------------------------------------------ rare designer'), lua.indexOf('function api.rare_opt_apply('));
const rareCodes = [...new Set([...lua.matchAll(/RAREOPT:([A-Z_]+)/g)].map((m) => m[1]))];
const rareWhy = [...new Set([...rare.matchAll(/return nil, (?:run\.err and "(\w+)" or )?"(\w+)"/g)].flatMap((m) => m.slice(1).filter(Boolean)))];
assert.ok(rareCodes.length >= 3 && rareWhy.length >= 6 && lua.includes('function api.rare_opt('), 'rare designer in api.lua: ' + rareWhy.join(','));
assert.ok(read('../app/src-tauri/src/engine.rs').includes('__mod_families_src') && read('../app/engine/mod_families.lua').includes('return {'), 'mod families embedded');
for (const [name, file] of [['pt', '../forge/js/i18n/pt.js'], ['en', '../forge/js/i18n/en.js']]) {
  const s = read(file);
  for (const c of codes) {
    assert.ok(s.includes(`'opt.f.${c}':`), `${name}: opt.f.${c}`);
    assert.ok(s.includes(`'opt.fix.${c}':`), `${name}: opt.fix.${c}`);
  }
  for (const sev of ['high', 'medium', 'low']) assert.ok(s.includes(`'opt.sev.${sev}':`), `${name}: opt.sev.${sev}`);
  for (const tab of body.matchAll(/, "(tree|skills|items|config)"[,)]/g)) assert.ok(s.includes(`'opt.goto.${tab[1]}':`), `${name}: opt.goto.${tab[1]}`);
  // support gem optimiser: every GEMOPT error code the engine raises has its message
  for (const c of gemCodes) assert.ok(s.includes(`'opt.g.err.${c}':`), `${name}: opt.g.err.${c}`);
  for (const k of ['opt.gems', 'opt.g.m.DPS', 'opt.g.m.TotalEHP', 'opt.g.apply']) assert.ok(s.includes(`'${k}':`), `${name}: ${k}`);
  // rare designer: every RAREOPT error and every reason a slot is left as it is has its words
  for (const c of rareCodes) assert.ok(s.includes(`'opt.r.err.${c}':`), `${name}: opt.r.err.${c}`);
  for (const r of rareWhy) assert.ok(s.includes(`'opt.r.why.${r}':`), `${name}: opt.r.why.${r}`);
  for (const a of ['balanced', 'defence', 'damage']) assert.ok(s.includes(`'opt.r.aim.${a}':`), `${name}: opt.r.aim.${a}`);
}
const html = read('../forge/index.html');
assert.ok(html.includes('data-goto="optimize"') && html.includes('id="view-optimize"'), 'tab and view in index.html');
assert.ok(read('../forge/js/main.js').includes('renderOptimize('), 'view rendered by main.js');
console.log('optimize check ok: ' + codes.length + ' finding codes, ' + gemCodes.length + ' gem optimiser errors, ' + rareWhy.length + ' rare designer reasons');
