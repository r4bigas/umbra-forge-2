// Self-check for the Builds prontas tab (ported from Guia do Exilado 0.6.6): the bundled catalog parses with every
// build, creator, image and link intact, links stay on the sites open_url allows, and the filters work.
// Run: node tools/gde_builds_check.mjs (also run by tools/selfcheck.mjs).
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseCatalog, filterBuilds } from '../forge/js/gde/builds-core.js';

const A = new URL('../assets/gde/', import.meta.url);
const raw = JSON.parse(readFileSync(new URL('builds.json', A), 'utf8'));
const cat = parseCatalog(raw);
assert.equal(cat.builds.length, raw.builds.length, 'no build dropped');
assert.equal(cat.creators.length, raw.creators.length);
const rs = readFileSync(new URL('../app/src-tauri/src/native/price.rs', import.meta.url), 'utf8');
const allowed = [...rs.slice(rs.indexOf('pub fn open_url')).split('].iter()')[0].matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
const okUrl = (u) => allowed.some((p) => u.startsWith(p));
for (const b of cat.builds) {
  assert.ok(cat.creators.some((c) => c.id === b.creator), b.id + ' creator');
  assert.equal(b.links.length, raw.builds.find((x) => x.id === b.id).links.length, b.id + ' links kept');
  for (const l of b.links) assert.ok(okUrl(l.url), 'open_url allows ' + l.url);
  if (b.image) assert.ok(existsSync(new URL(b.image, A)), 'art ' + b.image);
  assert.ok(b.summaryEn, b.id + ' English summary');
}
for (const c of cat.creators) for (const k of ['youtube', 'twitch', 'mobalytics', 'maxroll']) if (c[k]) assert.ok(okUrl(c[k]), 'open_url allows ' + c[k]);

// cleaning: bad links, external images and unknown values are dropped
const bad = parseCatalog({ creators: [], builds: [{ id: 'x', name: 'X', image: 'https://evil/x.png', purposes: ['endgame', 'pvp'], links: [{ type: 'video', url: 'http://a' }, { type: 'mobalytics', url: 'https://mobalytics.gg/a' }] }] }).builds[0];
assert.deepEqual([bad.image, bad.purposes, bad.links.length], ['', ['endgame'], 1]);
// optional PoB code: only code characters are kept
const code = (pob) => parseCatalog({ builds: [{ id: 'x', name: 'X', pob }] }).builds[0].pob;
assert.equal(code(' eNrtfWl34ji26abcdefghij_- '), 'eNrtfWl34ji26abcdefghij_-');
assert.equal(code('<script>alert(1)</script>xxxxxxxxxxxxx'), undefined);
assert.equal(code('short'), undefined);
// suggestions open this project's GitHub (allowed by open_url), never the Guia do Exilado's
const src = readFileSync(new URL('../forge/js/gde/builds.js', import.meta.url), 'utf8');
assert.ok(src.includes('${REPO}/issues/new') && !/zahduk\/guia-do-exilado/.test(src));
assert.ok(okUrl('https://github.com/r4bigas/umbra-forge-2/issues/new?title=x'));

const f = { query: '', cls: '', asc: '', purpose: '', lang: '', onlyFavs: false, favs: [] };
assert.equal(filterBuilds(cat.builds, f).length, cat.builds.length);
assert.ok(filterBuilds(cat.builds, { ...f, cls: 'Monk' }).every((b) => b.class === 'Monk'));
assert.equal(filterBuilds(cat.builds, { ...f, onlyFavs: true, favs: ['ice-shot'] }).length, 1);
assert.equal(filterBuilds(cat.builds, { ...f, query: 'ICE shôt' })[0]?.id, 'ice-shot', 'search ignores case and accents');
console.log(`gde builds check ok: ${cat.builds.length} builds, ${cat.creators.length} creators`);
