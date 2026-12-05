// i18n checks: same keys in pt and en, every key the shell uses exists, t() fallback and vars, term() and
// gameName() per mode (forge/js/i18n.js).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import PT from '../forge/js/i18n/pt.js';
import EN from '../forge/js/i18n/en.js';
import { t, tp, term, gameName, localize, setLang, getLang, setNames, LANGS, DEFAULT_LANG, LANG_NAMES } from '../forge/js/i18n.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

// both dictionaries hold the same keys, none empty
const pk = Object.keys(PT), ek = new Set(Object.keys(EN));
assert.deepEqual(pk.filter((k) => !ek.has(k)), [], 'keys in pt.js missing from en.js');
assert.deepEqual([...ek].filter((k) => !(k in PT)), [], 'keys in en.js missing from pt.js');
for (const [k, v] of [...Object.entries(PT), ...Object.entries(EN)]) assert.ok(typeof v === 'string' && v.trim(), 'empty string for ' + k);
// a {var} placeholder present in one language is present in the other
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
for (const k of pk) assert.equal(vars(PT[k]), vars(EN[k]), 'placeholders differ for ' + k);

// every literal key the shell, the planner views and the Exilado tabs use is defined
const GDE = ['regex', 'regex-library', 'vendor-regex', 'maps', 'map-core', 'economy', 'econ-core', 'guides', 'tools', 'tools-core', 'net', 'clip'].map((f) => `forge/js/gde/${f}.js`);
const used = new Set();
for (const f of ['forge/js/main.js', 'forge/js/views.js', 'forge/js/charts.js', 'forge/js/pob.js', 'forge/js/tree.js', 'forge/js/stats.js', 'forge/js/settings.js', 'forge/js/overlay.js', 'forge/js/overlay/probe.js', 'forge/js/overlay/hud.js', 'forge/js/gde/campaign.js', 'forge/js/overlay/price.js', 'forge/js/overlay/macros.js', 'forge/js/overlay/regex.js', 'forge/js/overlay/item.js', 'forge/js/overlay/alarm.js', 'forge/js/overlay/note.js', 'forge/js/gde/macros-core.js', ...GDE]) {
  const src = read(f);
  for (const m of src.matchAll(/'(v\.[\w.]+|[a-z]+\.x\.\w+)'/g)) used.add(m[1]); // keys held in tables (SET_KINDS, TABS...)
  for (const m of src.matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(m[1]);
  for (const m of src.matchAll(/\bt\(\s*\w+\s*\?\s*'([\w.]+)'\s*:\s*'([\w.]+)'/g)) used.add(m[1]).add(m[2]);
  for (const m of src.matchAll(/\btp\(\s*'([\w.]+)'/g)) used.add(m[1] + '.one').add(m[1] + '.other');
}
for (const s of ['party', 'import', 'compare']) for (const k of ['eyebrow', 'title', 'hint']) used.add(`v.surf.${s}.${k}`); // views.js builds these
for (const m of read('forge/index.html').matchAll(/data-i18n(?:-html|-title|-aria|-ph|-content)?="([\w.]+)"/g)) used.add(m[1]);
// t('prefix.' + x): built keys, checked by the expansions below instead
for (const k of [...used]) if (k.endsWith('.')) used.delete(k);
for (const a of ['omnikey', 'priceCheck', 'priceLocked', 'compareItem', 'macroMenu', 'hideout', 'regexMenu']) used.add('nat.key.' + a); // settings.js ACTIONS
assert.deepEqual([...used].filter((k) => !(k in PT)), [], 'keys used but not defined');

// modes
assert.deepEqual(LANGS, ['en', 'pt', 'pt-en']);
assert.equal(DEFAULT_LANG, 'pt-en');
assert.equal(getLang(), 'pt-en', 'default mode without storage');
for (const l of LANGS) assert.ok(LANG_NAMES[l]);
await assert.rejects(() => setLang('es'), /unknown language mode/);

// t(): pt for 'pt' and 'pt-en', en for 'en'; vars; unknown key falls back to the key itself
const warn = console.warn; console.warn = () => {};
try {
  assert.equal(t('nav.items'), 'Itens');
  assert.equal(t('side.treeBadge', { v: '0.4' }), 'Árvore 0.4');
  assert.equal(t('side.treeBadge'), 'Árvore {v}', 'no vars: placeholder kept');
  assert.equal(t('side.levelSub', { cls: 'Witch' }), 'Witch · nível {n}', 'missing var kept');
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.equal(tp('tree.count', 1), '1 nó');
  assert.equal(tp('tree.count', 3), '3 nós');

  // game names: names-pt.json applies only in mode 'pt'
  const names = JSON.parse(read('assets/gde/names-pt.json'));
  setNames(names);
  const [uEn, uPt] = Object.entries(names.uniques).find(([en, pt]) => pt && pt !== en);
  const [aEn, aPt] = Object.entries(names.areas).find(([en, pt]) => en.length > 3 && pt && pt !== en);
  assert.equal(gameName(uEn, 'uniques'), uEn, 'pt-en keeps English game names');
  assert.equal(term('class.Witch'), 'Witch');
  assert.equal(term('unknown.term', 'Fallback'), 'Fallback');

  await setLang('pt');
  assert.equal(getLang(), 'pt');
  assert.equal(t('nav.items'), 'Itens');
  assert.equal(gameName(uEn, 'uniques'), uPt);
  assert.equal(gameName(uEn), uPt, 'kind lookup without a kind');
  assert.equal(gameName('Not A Real Item Name'), 'Not A Real Item Name');
  assert.equal(gameName(''), '');
  assert.equal(term('class.Witch'), 'Bruxa');
  assert.equal(localize(`Go to ${aEn}.`), `Go to ${aPt}.`);
  assert.equal(localize(`X${aEn}Y`), `X${aEn}Y`, 'whole words only');

  await setLang('en');
  assert.equal(t('nav.items'), 'Items');
  assert.equal(t('side.treeBadge', { v: '0.4' }), EN['side.treeBadge'].replace('{v}', '0.4'));
  assert.equal(gameName(uEn, 'uniques'), uEn);
  assert.equal(term('class.Witch'), 'Witch');
  assert.equal(localize(`Go to ${aEn}.`), `Go to ${aEn}.`);
  await setLang('pt-en');
} finally { console.warn = warn; }

console.log(`i18n check ok: ${pk.length} keys, ${used.size} used by the shell`);
