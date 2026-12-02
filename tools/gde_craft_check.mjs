// Self-check for the craft simulator (Ferramentas > Craft, ported from Guia do Exilado 0.6.6): engine rules on the real
// class data, and that every i18n key the workbench builds at runtime exists in both dictionaries.
// Run: node tools/gde_craft_check.mjs (also run by tools/selfcheck.mjs).
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as E from '../forge/js/gde/craft-engine.js';
import pt from '../forge/js/i18n/pt.js';
import en from '../forge/js/i18n/en.js';

const A = new URL('../assets/gde/', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, A), 'utf8'));
const index = json('craft/index.json');
assert.ok(index.classes.length >= 13, 'craft classes');

// seeded random, so the checks are repeatable
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

const fresh = (d, ilvl = 82) => ({ slug: d.slug, base: d.bases[0], ilvl, rarity: 'normal', mods: [], sockets: E.defaultSockets(d), socketed: [] });
const mat = (id, list = E.CURRENCIES) => list.find((m) => m.id === id);
const omen = (id) => E.OMENS.find((o) => o.id === id);
const ok = (r) => { assert.ok(r.ok, 'apply failed: ' + (r.key ?? '')); return r.item; };

const icons = { ...json('craft/icons-extra.json'), ...json('craft/icons.json').names };
for (const c of index.classes) {
  const d = json(`craft/${c.slug}.json`);
  assert.equal(d.slug, c.slug);
  assert.ok(d.bases.length && d.mods.length, c.slug + ' has bases and mods');
  for (const b of d.bases) if (b.img && !/^https?:/.test(b.img)) assert.ok(existsSync(new URL(b.img, A)), 'base art ' + b.img);

  // normal -> magic -> rare, side limits
  let it = fresh(d);
  assert.equal(E.whyNot(it, d, mat('exalt'), [])?.key, 'craft.err.needRare');
  it = ok(E.apply(it, d, mat('transmute'), [], rnd));
  assert.equal(it.rarity, 'magic');
  assert.equal(it.mods.length, 1);
  it = ok(E.apply(it, d, mat('augment'), [], rnd));
  assert.equal(it.mods.length, 2);
  assert.equal(E.apply(it, d, mat('augment'), [], rnd).key, 'craft.err.full');
  it = ok(E.apply(it, d, mat('regal'), [], rnd));
  assert.equal(it.rarity, 'rare');
  while (it.mods.length < 6) it = ok(E.apply(it, d, mat('exalt'), [], rnd));
  assert.equal(E.apply(it, d, mat('exalt'), [], rnd).key, 'craft.err.full');
  for (const g of [1, 2]) assert.equal(it.mods.filter((m) => m.row.gen === g).length, 3, 'three per side');
  assert.equal(new Set(it.mods.map((m) => m.row.fam)).size, 6, 'one modifier per family');
  for (const m of it.mods) assert.ok(m.row.lvl <= it.ilvl, 'item level respected');

  // chaos keeps the count; whittling removes the lowest level; sinistral chaos only touches prefixes
  const before = it.mods.length;
  const ch = E.apply(it, d, mat('chaos'), [], rnd);
  assert.ok(ch.ok && ch.item.mods.length === before && ch.removed.length === 1 && ch.added.length === 1);
  const low = Math.min(...it.mods.map((m) => m.row.lvl));
  const wh = E.apply(it, d, mat('chaos'), [omen('om-whit')], rnd);
  assert.equal(wh.removed[0].row.lvl, low, 'whittling removes the lowest level modifier');
  const sin = E.apply(it, d, mat('chaos'), [omen('om-sin-eras')], rnd);
  assert.equal(sin.removed[0].row.gen, 1, 'sinistral erasure removes a prefix');
  assert.equal(E.apply(it, d, mat('exalt'), [omen('om-sin-ann')], rnd).key, 'craft.err.omen', 'omen of another currency');

  // fracture, then annul never removes the fractured one; divine rerolls values only
  const fr = ok(E.apply(it, d, mat('fracture'), [], rnd));
  assert.equal(fr.mods.filter((m) => m.fractured).length, 1);
  assert.equal(E.apply(fr, d, mat('fracture'), [], rnd).key, 'craft.err.alreadyFractured');
  let an = fr;
  for (let i = 0; i < 5; i++) an = ok(E.apply(an, d, mat('annul'), [], rnd));
  assert.equal(an.mods.length, 1);
  assert.ok(an.mods[0].fractured, 'only the fractured modifier is left');
  const dv = E.apply(it, d, mat('divine'), [], rnd);
  assert.ok(dv.ok && dv.rerolled);
  assert.deepEqual(dv.item.mods.map((m) => m.row.id), it.mods.map((m) => m.row.id));
  assert.equal(it.mods.length, 6, 'apply never changes the source item');

  // desecration: unrevealed slot, reveal options from the same side, families not on the item
  let ds = ok(E.apply(fresh(d), d, mat('alchemy'), [], rnd));
  ds = ok(E.apply(ds, d, E.boneMaterials(d)[1], [], rnd));
  const u = E.firstUnrevealed(ds);
  assert.ok(u, 'unrevealed modifier');
  assert.equal(E.apply(ds, d, E.boneMaterials(d)[1], [], rnd).key, 'craft.err.hasDesecrated');
  const opts = E.revealOptions(ds, d, rnd);
  assert.ok(opts.length >= 1 && opts.length <= 3);
  const fams = new Set(ds.mods.map((m) => m.row.fam));
  for (const o of opts) { assert.equal(o.gen, u.row.gen); assert.ok(!fams.has(o.fam)); }
  const rv = E.reveal(ds, opts[0], rnd);
  assert.ok(rv && !E.firstUnrevealed(rv.item) && rv.added.src === 'desecrated');
  assert.equal(E.apply(fresh(d, 70), d, E.boneMaterials(d)[0], [], rnd).key, 'craft.err.needRare');

  // essences: magic -> rare with the guaranteed modifier
  const ess = E.essenceMaterials(d).find((m) => m.tier === 'normal' && m.row.lvl <= 82);
  if (ess) {
    const mg = ok(E.apply(fresh(d), d, mat('transmute'), [], rnd));
    const r = E.apply(mg, d, ess, [], rnd);
    if (r.ok) { assert.equal(r.item.rarity, 'rare'); assert.ok(r.item.mods.some((m) => m.src === 'essence' && m.row.fam === ess.row.fam)); }
    else assert.ok(['craft.err.sameFamily', 'craft.err.noPrefix', 'craft.err.noSuffix'].includes(r.key), r.key);
  }

  // pool chances add up to 1 when a slot is free
  const p = E.poolGroups(fresh(d), d, { rarity: 'magic' });
  const sum = p.groups.reduce((s, g) => s + g.chance, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, c.slug + ' pool chances sum to 1');
  const t1 = E.tierMap(d);
  for (const r of d.mods.slice(0, 20)) assert.ok(E.tierOf(t1, r) >= 1);

  // every material either has a local icon or is expected from poe.ninja (no crash with none)
  for (const m of [...E.essenceMaterials(d), ...E.boneMaterials(d)]) assert.equal(typeof m.name, 'string');
  void icons;
}

// texts and values
const row = { id: 'x', fam: 'X', gen: 1, lvl: 1, w: 1, tags: [], en: 'Adds (3—5) to (10—12) Fire Damage', pt: 'Adiciona (3—5) a (10—12)' };
assert.deepEqual(E.rangesOf(row.en), [[3, 5], [10, 12]]);
assert.equal(E.genericText(row, 'en'), 'Adds # to # Fire Damage');
assert.equal(E.modText({ row, vals: [4, 11] }, 'pt'), 'Adiciona 4 a 11');
for (let i = 0; i < 50; i++) { const [a, b] = E.rollValues(row, rnd); assert.ok(a >= 3 && a <= 5 && b >= 10 && b <= 12); }
assert.equal(E.essenceType('Greater Essence of Abrasion'), 'Essence of Abrasion');

// i18n: static keys used by craft.js and the keys it builds at runtime
const src = readFileSync(new URL('../forge/js/gde/craft.js', import.meta.url), 'utf8');
const keys = new Set([...src.matchAll(/\bt\('(craft\.[\w.]*\w)'[,)]/g)].map((m) => m[1]));
for (const c of index.classes) keys.add('craft.class.' + c.slug);
for (const tier of ['lesser', 'normal', 'greater', 'perfect', 'corrupted', 'alloy']) keys.add('craft.tierName.' + tier);
for (const a of ['transmute', 'augment', 'regal', 'alchemy', 'chaos', 'exalt', 'annul', 'divine', 'fracture']) keys.add('craft.desc.' + a);
for (const f of E.FLUXES) keys.add('craft.desc.' + f.id.replace(':', '.'));
for (const o of E.OMENS) keys.add('craft.omenFx.' + o.effect);
for (const s of ['unsocket', 'reveal']) keys.add('craft.step.' + s);
const engine = readFileSync(new URL('../forge/js/gde/craft-engine.js', import.meta.url), 'utf8');
for (const m of engine.matchAll(/'(craft\.err\.\w+)'/g)) keys.add(m[1]);
const srcIds = new Set(index.classes.flatMap((c) => json(`craft/${c.slug}.json`).sources?.map((s) => s.id) ?? []));
for (const id of srcIds) keys.add('craft.src.' + id);
const missing = [...keys].filter((k) => !(k in pt) || !(k in en));
assert.deepEqual(missing, [], 'craft i18n keys missing');

console.log(`gde craft check ok: ${index.classes.length} classes, ${keys.size} keys`);
