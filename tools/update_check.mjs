// Self-check for app updates (forge/js/update.js, app/src-tauri/src/native/update.rs): release notes render as safe
// HTML, every UPD:<code> error the native side returns has its words in both languages, and the native side only
// reaches the project's GitHub release, with the checksum check in place.
// Run: node tools/update_check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
globalThis.window ??= {};
globalThis.location ??= { port: '', hostname: 'localhost' };
const { notesHTML } = await import('../forge/js/update.js');

const html = notesHTML('### Novidades\r\n- **Notas** com `^x` <img src=x onerror=alert(1)>\n- dois\n\ntexto');
assert.equal(html, '<h4>Novidades</h4><ul><li><b>Notas</b> com <code>^x</code> &lt;img src=x onerror=alert(1)&gt;</li><li>dois</li></ul><p>texto</p>');
assert.equal(notesHTML(''), '');

const rs = read('../app/src-tauri/src/native/update.rs');
const codes = [...new Set([...rs.matchAll(/UPD:([A-Z]+)/g)].map((m) => m[1]))];
assert.deepEqual(codes.sort(), ['NET', 'RATE', 'SUM']);
for (const f of ['../forge/js/i18n/pt.js', '../forge/js/i18n/en.js']) {
  const s = read(f);
  for (const c of codes) assert.ok(s.includes(`'upd.err.${c}':`), `${f}: upd.err.${c}`);
}
const hosts = [...rs.slice(0, rs.indexOf("#[cfg(test)]")).matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
assert.ok(hosts.every((u) => u.startsWith('https://api.github.com/repos/r4bigas/umbra-forge-2/') || u.startsWith('https://github.com/r4bigas/umbra-forge-2/')), 'only the project on GitHub: ' + hosts.join(' '));
assert.ok(rs.includes('if got != digest') && rs.includes('strip_prefix("sha256:")'), 'installer checked against GitHub\'s SHA-256');
assert.ok(read('../app/src-tauri/src/native/app.rs').includes('"update_install"') && read('../forge/js/main.js').includes('startUpdates('), 'wired');
console.log('update check ok: ' + codes.length + ' error codes');
