// Self-check for the craft simulator (Ferramentas > Craft, ported from Guia do Exilado 0.6.6, 1.0 rules from 0.8.4):
// engine rules on the real class data, and that every i18n key the workbench builds at runtime exists in both dictionaries.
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

const fresh = (d, ilvl = 82) => ({ slug: d.slug, base: d.bases[0], ilvl, rarity: 'normal', mods: [], sockets: E.defaultSockets(d), socketed: [], cap: E.rareCap(d) });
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
  const full = E.totalMax(it);
  while (it.mods.length < full) it = ok(E.apply(it, d, mat('exalt'), [], rnd));
  assert.equal(E.apply(it, d, mat('exalt'), [], rnd).key, 'craft.err.full');
  for (const g of [1, 2]) assert.equal(it.mods.filter((m) => m.row.gen === g).length, E.sideMax(it, g), 'side filled to its cap');
  if (d.group !== 'jewel') assert.equal(full, 6 + E.sideBonus(it, 1) + E.sideBonus(it, 2), 'three per side plus the base implicit shift');
  else assert.equal(full, 4, 'jewels take 2 + 2');
  assert.equal(new Set(it.mods.map((m) => m.row.fam)).size, full, 'one modifier per family');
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
  for (let i = 0; i < full - 1; i++) an = ok(E.apply(an, d, mat('annul'), [], rnd));
  assert.equal(an.mods.length, 1);
  assert.ok(an.mods[0].fractured, 'only the fractured modifier is left');
  const dv = E.apply(it, d, mat('divine'), [], rnd);
  assert.ok(dv.ok && dv.rerolled);
  assert.deepEqual(dv.item.mods.map((m) => m.row.id), it.mods.map((m) => m.row.id));
  assert.equal(it.mods.length, full, 'apply never changes the source item');

  // desecration: unrevealed slot, reveal options from the same side, families not on the item
  const bones = E.boneMaterials(d);
  const bone = bones.find((b) => b.tier === 'normal');
  if (!bones.length) assert.equal(d.desecrated?.length ?? 0, 0, c.slug + ': no bone only without a desecrated pool');
  if (bone) {
  let ds = ok(E.apply(fresh(d), d, mat('alchemy'), [], rnd));
  if (ds.mods.length >= E.totalMax(ds)) ds = ok(E.apply(ds, d, mat('annul'), [], rnd)); // jewels: Alchemy fills all 4
  ds = ok(E.apply(ds, d, bone, [], rnd));
  const u = E.firstUnrevealed(ds);
  assert.ok(u, 'unrevealed modifier');
  assert.equal(E.apply(ds, d, bone, [], rnd).key, 'craft.err.hasDesecrated');
  const opts = E.revealOptions(ds, d, rnd);
  assert.ok(opts.length >= 1 && opts.length <= 3);
  const fams = new Set(ds.mods.map((m) => m.row.fam));
  for (const o of opts) { assert.equal(o.gen, u.row.gen); assert.ok(!fams.has(o.fam)); }
  const rv = E.reveal(ds, opts[0], rnd);
  assert.ok(rv && !E.firstUnrevealed(rv.item) && rv.added.src === 'desecrated');
  assert.equal(E.apply(fresh(d, 70), d, bones[0], [], rnd).key, 'craft.err.needRare');
  }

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

// 1.0 rules and new classes (Guia do Exilado 0.8.4, scripts/test-craft-engine.mjs)
{
  const ring = json('craft/Rings.json');
  const amu = json('craft/Amulets.json');
  const bow = json('craft/Bows.json');
  const cur = (id) => mat(id);
  const on = (d, name, rarity = 'rare') => ({ slug: d.slug, base: d.bases.find((b) => b.name === name), ilvl: 82, rarity, mods: [], sockets: 0, socketed: [] });
  const caps = (d, name) => [E.sideMax(on(d, name), 1), E.sideMax(on(d, name), 2)];
  // base implicits shift the prefix/suffix cap of a rare
  assert.deepEqual(caps(ring, 'Ruby Ring'), [3, 3]);
  assert.deepEqual(caps(ring, 'Dusk Ring'), [4, 2]);
  assert.deepEqual(caps(ring, 'Gloam Ring'), [2, 4]);
  assert.deepEqual(caps(ring, 'Penumbra Ring'), [5, 1]);
  assert.deepEqual(caps(ring, 'Tenebrous Ring'), [1, 5]);
  assert.deepEqual(caps(amu, 'Twisted Amulet'), [2, 3]);
  assert.deepEqual(caps(amu, 'Distorted Amulet'), [3, 2]);
  assert.deepEqual(caps(amu, 'Absent Amulet'), [2, 2]);
  assert.equal(E.totalMax(on(amu, 'Absent Amulet')), 4);
  assert.equal(E.sideMax(on(ring, 'Tenebrous Ring', 'magic'), 1), 1, 'magic stays 1 + 1');
  const sinEx = omen('om-sin-exal');
  let gloam = on(ring, 'Gloam Ring');
  for (let i = 0; i < 2; i++) gloam = ok(E.apply(gloam, ring, cur('exalt'), [sinEx], rnd));
  const no3 = E.apply(gloam, ring, cur('exalt'), [sinEx], rnd);
  assert.equal(no3.key, 'craft.err.noPrefix', 'Gloam Ring refuses a third prefix');
  assert.equal(no3.params.n, 2);
  let pen = on(ring, 'Penumbra Ring');
  for (let i = 0; i < 6; i++) pen = ok(E.apply(pen, ring, cur('exalt'), [], rnd));
  assert.deepEqual([1, 2].map((g) => pen.mods.filter((m) => m.row.gen === g).length), [5, 1], 'Penumbra fills 5 + 1');
  const put = E.apply(on(ring, 'Penumbra Ring'), ring, E.boneMaterials(ring)[1], [omen('om-putre')], rnd);
  assert.ok(put.ok && put.item.mods.length === 6 && put.item.mods.filter((m) => m.row.gen === 1).length === 5, 'Putrefaction fills 5 + 1');
  // augments: the cap comes from the socketed text
  const serle = bow.sockets.find((x) => x.fam === E.SERLE_FAM);
  const withSerle = { ...fresh(bow), rarity: 'rare', socketed: [serle] };
  assert.equal(E.sideBonus(withSerle, 2), 1);
  assert.equal(E.sideBonus(withSerle, 1), 0);
  const fake = { name: { en: 'x', pt: 'x' }, fam: 'x', en: '-1 Prefix Modifier allowed, +2 Suffix Modifiers allowed', pt: '' };
  assert.deepEqual([E.sideMax({ ...withSerle, socketed: [fake] }, 1), E.sideMax({ ...withSerle, socketed: [fake] }, 2)], [2, 5]);
  // picking a modifier from the pool: rarity rises only as needed and the caps still hold
  const distinct = (rows) => rows.filter((r, i) => rows.findIndex((x) => x.fam === r.fam) === i);
  const [pa, pb, pc, pd] = distinct(bow.mods.filter((r) => r.gen === 1 && r.w > 0 && r.lvl <= 82));
  const s1 = bow.mods.find((r) => r.gen === 2 && r.w > 0 && r.lvl <= 82);
  let r = E.addManual(fresh(bow), pa, rnd);
  assert.ok(r.ok && r.item.rarity === 'magic' && r.item.mods.length === 1, 'normal + 1 mod = magic');
  r = E.addManual(r.item, s1, rnd);
  assert.ok(r.ok && r.item.rarity === 'magic', 'magic 1 + 1 stays magic');
  r = E.addManual(r.item, pb, rnd);
  assert.ok(r.ok && r.item.rarity === 'rare', 'a second prefix makes it rare');
  assert.equal(E.addManual(r.item, pb, rnd).key, 'craft.err.sameFamily');
  r = E.addManual(r.item, pc, rnd);
  assert.ok(r.ok, 'third prefix');
  assert.equal(E.addManual(r.item, pd, rnd).key, 'craft.err.noPrefix', 'fourth prefix refused');
  assert.equal(E.addManual({ ...fresh(bow), ilvl: 1 }, bow.mods.find((x) => x.lvl > 20 && x.w > 0), rnd).key, 'craft.err.ilvlLow');
  assert.equal(E.addManual({ ...fresh(bow), corrupted: true }, pa, rnd).key, 'craft.err.corrupted');
  // Fracturing Orb: 4 fracturable modifiers; desecrated ones never count and are never fractured
  const fams = [...new Set(bow.mods.filter((x) => x.w > 0).map((x) => x.fam))];
  const pick = (fam) => bow.mods.find((x) => x.fam === fam);
  const mkb = (row, src = 'explicit') => ({ uid: E.newUid(), row, vals: [], src, fractured: false });
  const rare = (mods) => ({ ...fresh(bow), rarity: 'rare', mods });
  assert.equal(E.apply(rare([...fams.slice(0, 3).map((x) => mkb(pick(x))), mkb(pick(fams[3]), 'desecrated')]), bow, cur('fracture'), [], rnd).key, 'craft.err.fractureNeed4', '3 + 1 desecrated does not fracture');
  const four = [...fams.slice(0, 4).map((x) => mkb(pick(x))), mkb(pick(fams[4]), 'desecrated')];
  for (let i = 0; i < 30; i++) {
    const fr = ok(E.apply(rare(four), bow, cur('fracture'), [], rnd));
    assert.notEqual(fr.mods.find((m) => m.fractured).src, 'desecrated', 'a desecrated modifier is never fractured');
  }
  // a flux converts one random eligible modifier
  const rw = (fam) => ring.mods.filter((m) => m.fam === fam && m.gen === 2).sort((a, b) => b.lvl - a.lvl)[0];
  const mk = (row, v) => ({ uid: E.newUid(), row, vals: [v], src: 'explicit', fractured: false });
  const fire = E.FLUXES.find((x) => x.id === 'flux:fire');
  const left = new Set();
  for (let i = 0; i < 40; i++) {
    const fx = E.apply({ slug: 'Rings', base: ring.bases[0], ilvl: 82, rarity: 'rare', mods: [mk(rw('ColdResistance'), 40), mk(rw('LightningResistance'), 38)], sockets: 0, socketed: [] }, ring, fire, [], rnd);
    assert.ok(fx.ok && fx.removed.length === 1 && fx.added.length === 1, 'a flux changes one modifier');
    left.add(fx.item.mods.find((m) => m.row.fam !== 'FireResistance').row.fam);
  }
  assert.equal(left.size, 2, 'the flux picks which resistance changes');
  // every class has a category; jewels, bones and sockets per class
  const cls = Object.fromEntries(index.classes.map((c) => [c.slug, c]));
  for (const c of index.classes) assert.ok(E.CATEGORIES.includes(E.categoryOf(c)), 'category of ' + c.slug);
  const ruby = json('craft/Ruby.json');
  assert.equal(E.rareCap(ruby), 2);
  assert.equal(E.maxSockets(ruby), 0);
  assert.deepEqual(E.boneMaterials(ruby).map((m) => m.name), ['Preserved Cranium']);
  const jw = ok(E.apply(fresh(ruby), ruby, cur('alchemy'), [], rnd));
  assert.equal(jw.mods.length, 4, 'Alchemy fills the jewel');
  assert.ok([1, 2].every((g) => jw.mods.filter((m) => m.row.gen === g).length === 2), 'jewel 2 + 2');
  const boneOf = (slug) => E.boneMaterials(json(`craft/${slug}.json`)).find((m) => m.tier === 'normal').name;
  assert.equal(E.boneMaterials(json('craft/Sceptres.json')).length, 0, 'no desecrated pool, no bone');
  assert.equal(boneOf('Quivers'), 'Preserved Jawbone');
  assert.equal(boneOf('Helmets_str'), 'Preserved Rib');
  assert.equal(boneOf('Wands'), 'Preserved Jawbone');
  assert.equal(E.defaultSockets(cls.Two_Hand_Swords), 2);
  assert.equal(E.defaultSockets(cls.Daggers), 1);
  assert.equal(E.maxSockets(cls.Boots_dex), 2);
  assert.equal(E.maxSockets(cls.Quivers), 0);
  assert.equal(E.categoryOf(cls.Crossbows), 'weapon2');
  assert.equal(E.categoryOf(cls.Spears), 'weapon1');
  assert.equal(E.categoryOf(cls.Bucklers), 'offhand');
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
for (const c of E.CATEGORIES) keys.add('craft.cat.' + c);
for (const s of ['unsocket', 'reveal', 'manual']) keys.add('craft.step.' + s);
const engine = readFileSync(new URL('../forge/js/gde/craft-engine.js', import.meta.url), 'utf8');
for (const m of engine.matchAll(/'(craft\.err\.\w+)'/g)) keys.add(m[1]);
const srcIds = new Set(index.classes.flatMap((c) => json(`craft/${c.slug}.json`).sources?.map((s) => s.id) ?? []));
for (const id of srcIds) keys.add('craft.src.' + id);
const missing = [...keys].filter((k) => !(k in pt) || !(k in en));
assert.deepEqual(missing, [], 'craft i18n keys missing');

console.log(`gde craft check ok: ${index.classes.length} classes, ${keys.size} keys`);
