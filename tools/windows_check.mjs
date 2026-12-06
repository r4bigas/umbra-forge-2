// Self-check for torn-off tab windows (forge/js/windows.js): the tabs that may open in their own window are the same in
// the UI and in the app (app/src-tauri/src/native/app.rs TAB_VIEWS), each is a real planner tab, the window labels are
// covered by the main capability, and the button has its words in both languages.
// Run: node tools/windows_check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const list = (src, re) => [...(src.match(re)?.[1] || '').matchAll(/["']([a-z]+)["']/g)].map((m) => m[1]);
const js = list(read('../forge/js/windows.js'), /export const TAB_VIEWS = \[([^\]]*)\]/);
const rs = list(read('../app/src-tauri/src/native/app.rs'), /pub const TAB_VIEWS: &\[&str\] = &\[([^\]]*)\]/);
assert.ok(js.length >= 5, 'TAB_VIEWS in windows.js');
assert.deepEqual(rs, js, 'TAB_VIEWS: windows.js and native/app.rs agree');
const html = read('../forge/index.html');
for (const v of js) assert.ok(html.includes(`data-goto="${v}"`) && html.includes(`id="view-${v}"`), 'planner tab ' + v);
assert.ok(!js.includes('tree'), 'the tree stays in the main window');
assert.ok(html.includes('id="popout"'), 'popout button');
assert.ok(JSON.parse(read('../app/src-tauri/capabilities/default.json')).windows.includes('tab-*'), 'capability covers tab-* windows');
for (const f of ['pt', 'en']) {
  const s = read(`../forge/js/i18n/${f}.js`);
  for (const k of ['bar.popout', 'cmdk.a.popout']) assert.ok(s.includes(`'${k}':`), `${f}: ${k}`);
}
console.log('windows check ok: ' + js.length + ' tabs can open in their own window');
