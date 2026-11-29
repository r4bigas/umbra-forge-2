// Self-check for the Guias tab's craft simulator and guide content (ported from Guia do Exilado).
// Run: node tools/gde_guides_check.mjs (also run by tools/selfcheck.mjs). Cases follow workshop.component.ts.
import assert from 'node:assert/strict';
import * as W from '../forge/js/gde/workshop-core.js';
import { GUIDES } from '../forge/js/gde/guides-data.js';

// seeded rand so every branch is reproducible
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const fixed = (v) => () => v;
const valid = (it) => {
  const c = W.cap(it.rarity);
  assert.ok(W.count(it.mods, 'prefix') <= c.p && W.count(it.mods, 'suffix') <= c.s, `slots overflow on ${it.rarity}`);
  assert.equal(new Set(it.mods.map((m) => m.key)).size, it.mods.length, 'duplicate modifier');
};

// a new item is normal, empty, on one of the bases
const fresh = W.newItem(fixed(0.99));
assert.deepEqual([fresh.base, fresh.rarity, fresh.mods, fresh.log, fresh.used], ['Strapped Mitts', 'normal', [], '', {}]);
assert.deepEqual(W.cap('normal'), { p: 0, s: 0 });
assert.deepEqual(W.cap('magic'), { p: 1, s: 1 });
assert.deepEqual(W.cap('rare'), { p: 3, s: 3 });

// which orbs a normal item accepts
const allowed = (it) => W.ORBS.map((o) => o.id).filter((id) => !W.why(it, id));
assert.deepEqual(allowed(fresh), ['transmute', 'alchemy']);
assert.equal(W.why(fresh, 'augment'), 'Só funciona em item Mágico.');
assert.equal(W.why(fresh, 'annul'), 'O item não tem modificadores.');
assert.equal(W.use(fresh, 'exalt'), fresh); // blocked orb: nothing changes, nothing counted

// transmute -> magic with 1; augment -> 2 (one prefix + one suffix); augment then blocked
let it = W.use(fresh, 'transmute', fixed(0)); // rand 0 picks the first option: life (prefix)
assert.equal(it.rarity, 'magic');
assert.deepEqual(it.mods.map((m) => m.key), ['life']);
assert.equal(it.mods[0].text, '+20 to maximum Life');
assert.equal(it.log, 'Transmutation: o item virou Mágico com 1 modificador.');
assert.deepEqual(allowed(it), ['augment', 'regal', 'alchemy', 'annul', 'divine']);
it = W.use(it, 'augment', fixed(0)); // prefix slot full: only suffixes fit, first is fireres
assert.deepEqual(it.mods.map((m) => m.kind), ['prefix', 'suffix']);
assert.equal(W.why(it, 'augment'), 'O mágico já tem 2 modificadores.');

// regal keeps both and adds one; the item is rare
it = W.use(it, 'regal', fixed(0));
assert.equal(it.rarity, 'rare');
assert.deepEqual(it.mods.map((m) => m.key), ['life', 'fireres', 'armour']);
assert.deepEqual(allowed(it), ['exalt', 'chaos', 'annul', 'divine']);
assert.equal(W.why(it, 'alchemy'), 'Só funciona em item Normal ou Mágico.');

// exalt up to 6, then blocked
for (let i = 0; i < 3; i++) it = W.use(it, 'exalt', seeded(i + 1));
assert.equal(it.mods.length, 6);
valid(it);
assert.equal(W.why(it, 'exalt'), 'O raro já tem 6 modificadores.');

// chaos keeps the count; annul removes one and names it; divine keeps the modifiers, rerolls values
it = W.use(it, 'chaos', seeded(7));
assert.equal(it.mods.length, 6);
valid(it);
assert.equal(it.log, 'Chaos: um modificador foi removido e outro foi adicionado.');
const first = it.mods[0].text;
it = W.use(it, 'annul', fixed(0)); // rand 0 removes the first modifier
assert.equal(it.mods.length, 5);
assert.equal(it.log, `Annulment: "${first}" foi removido.`);
assert.equal(it.used.annul, 1);
const keys = it.mods.map((m) => m.key);
const div = W.use(it, 'divine', fixed(0.999));
assert.deepEqual(div.mods.map((m) => m.key), keys);
assert.ok(div.mods.every((m) => /\d/.test(m.text)));
assert.equal(div.log, 'Divine: os valores dos modificadores foram rerrolados.');

// alchemy from normal and from magic: always 4 new modifiers on a rare
for (let s = 1; s <= 50; s++) {
  const a = W.use(W.newItem(seeded(s)), 'alchemy', seeded(s));
  assert.equal(a.rarity, 'rare');
  assert.equal(a.mods.length, 4);
  valid(a);
  const m = W.use(W.use(W.newItem(), 'transmute', seeded(s)), 'alchemy', seeded(s + 99));
  assert.equal(m.mods.length, 4);
  valid(m);
}

// random walk: slot rules always hold, the used counter matches the clicks
let walk = W.newItem();
const r = seeded(42);
let clicks = 0;
for (let i = 0; i < 2000; i++) {
  const id = W.ORBS[Math.floor(r() * W.ORBS.length)].id;
  if (!W.why(walk, id)) clicks++;
  walk = W.use(walk, id, r);
  valid(walk);
  if (walk.rarity === 'normal') assert.equal(walk.mods.length, 0);
}
assert.equal(W.total(walk.used), clicks);

// annul on a magic item can leave it empty; annul and divine are then blocked
let mg = W.use(W.newItem(), 'transmute', fixed(0));
mg = W.use(mg, 'annul', fixed(0));
assert.deepEqual([mg.rarity, mg.mods.length], ['magic', 0]);
assert.equal(W.why(mg, 'divine'), 'O item não tem modificadores.');
assert.equal(W.why(mg, 'annul'), 'O item não tem modificadores.');

// guide content: every block type is one the reader draws, chapter ids unique, currency rows named
const TYPES = new Set(['p', 'rarity', 'cur', 'flow', 'callout', 'table', 'image', 'tree', 'workshop', 'links']);
for (const g of GUIDES) {
  assert.equal(new Set(g.chapters.map((c) => c.id)).size, g.chapters.length);
  for (const c of g.chapters) for (const b of c.blocks) {
    assert.ok(TYPES.has(b.t), `unknown block ${b.t}`);
    if (b.t === 'p' || b.t === 'callout') assert.equal(b.text.split('**').length % 2, 1, `unbalanced ** in ${c.id}`);
  }
}
assert.equal(GUIDES[0].chapters.at(-1).blocks[0].t, 'workshop');

console.log('gde guides check: ok');
