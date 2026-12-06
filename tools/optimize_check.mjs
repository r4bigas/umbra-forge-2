// Self-check for the Otimizar tab: every finding code api.build_review can return (app/engine/api.lua) has its title
// (opt.f.<code>) and fix (opt.fix.<code>) in both languages, and the tab is wired in the shell.
// Run: node tools/optimize_check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const lua = read('../app/engine/api.lua');
const body = lua.slice(lua.indexOf('function api.build_review()'), lua.indexOf('-- ------------------------------------------------------------------ sets and loadouts'));
const codes = [...new Set([...body.matchAll(/, "([a-z]\w+)", (?:"(?:tree|skills|items|config)"|tab|nil)/g)].map((m) => m[1]))];
assert.ok(codes.length >= 15, 'finding codes found: ' + codes.length);
for (const [name, file] of [['pt', '../forge/js/i18n/pt.js'], ['en', '../forge/js/i18n/en.js']]) {
  const s = read(file);
  for (const c of codes) {
    assert.ok(s.includes(`'opt.f.${c}':`), `${name}: opt.f.${c}`);
    assert.ok(s.includes(`'opt.fix.${c}':`), `${name}: opt.fix.${c}`);
  }
  for (const sev of ['high', 'medium', 'low']) assert.ok(s.includes(`'opt.sev.${sev}':`), `${name}: opt.sev.${sev}`);
  for (const tab of body.matchAll(/, "(tree|skills|items|config)"[,)]/g)) assert.ok(s.includes(`'opt.goto.${tab[1]}':`), `${name}: opt.goto.${tab[1]}`);
}
const html = read('../forge/index.html');
assert.ok(html.includes('data-goto="optimize"') && html.includes('id="view-optimize"'), 'tab and view in index.html');
assert.ok(read('../forge/js/main.js').includes('renderOptimize('), 'view rendered by main.js');
console.log('optimize check ok: ' + codes.length + ' finding codes');
