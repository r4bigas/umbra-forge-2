// Self-check for the Ctrl+K command palette's matching (forge/js/palette.js) and the theme list (forge/js/theme.js).
// Run: node tools/palette_check.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { score } from '../forge/js/palette.js';

// exact > prefix > word start > inside a word > extra words > every word somewhere > letters in order
assert.ok(score('arvore', 'Árvore') > score('arv', 'Árvore'), 'exact beats prefix');
assert.ok(score('arv', 'Árvore') > score('arv', 'Ver árvore inteira'), 'prefix beats word start');
assert.ok(score('arv', 'Ver árvore inteira') > score('rvo', 'Árvore'), 'word start beats inside a word');
assert.ok(score('rvo', 'Árvore') > score('tema', 'Claro', 'theme tema light'), 'inside a word beats extra words');
assert.ok(score('tema', 'Claro', 'theme tema light') > 0, 'extra words match');
assert.ok(score('ver inteira', 'Ver árvore inteira') > 0, 'every word somewhere');
assert.ok(score('vai', 'Ver árvore inteira') > 0, 'letters in order');
assert.equal(score('xyz', 'Árvore'), 0, 'no match');
assert.equal(score('', 'Árvore'), 1, 'empty query lists everything');
assert.equal(score('calculos', 'Cálculos'), 120, 'accents ignored');

// every theme in theme.js has CSS (except the default dark in forge.css) and pt/en names
const themeJs = readFileSync(new URL('../forge/js/theme.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../forge/themes.css', import.meta.url), 'utf8');
const pt = readFileSync(new URL('../forge/js/i18n/pt.js', import.meta.url), 'utf8');
const en = readFileSync(new URL('../forge/js/i18n/en.js', import.meta.url), 'utf8');
const ids = [...themeJs.matchAll(/\['(\w+)', 'theme\.\w+'/g)].map((m) => m[1]);
assert.ok(ids.length >= 6, 'themes listed');
for (const id of ids) {
  if (id !== 'dark') assert.ok(css.includes(`:root[data-theme='${id}']`), `css for theme ${id}`);
  assert.ok(pt.includes(`'theme.${id}':`) && en.includes(`'theme.${id}':`), `names for theme ${id}`);
}

console.log('palette check ok: ' + ids.length + ' themes');
