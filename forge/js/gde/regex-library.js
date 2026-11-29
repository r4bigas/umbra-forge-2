// Ready-made vendor searches for the campaign, ported from Guia do Exilado (src/app/core/regex-library.ts, MIT).
// Simple on purpose: a starting point for new players. Patterns are the builder's (vendor-regex.js).
// `sel` holds the equivalent builder selection ("Personalizar"). Without `text`, the text comes from the builder.
// Only the pt-BR name/description is kept (Umbra's UI is pt-BR; the names already carry the English item class).
import { buildVendorRegex } from './vendor-regex.js';

const build = (sel) =>
  buildVendorRegex({
    classes: new Set(sel.classes ?? []),
    options: new Set(sel.mods ?? []),
    modMode: 'any',
    moveSpeed: sel.moveSpeed ?? 0,
    minItemLevel: 0,
    maxReqLevel: 0,
  }).text;

const entry = (id, section, icon, name, desc, sel, text) => ({ id, section, icon, name, desc, sel, text: text ?? build(sel) });

/** Attack weapon: added physical/elemental damage, increased physical damage, attack speed, +level of skills. */
const ATTACK_MODS = ['damage:flatphys', 'damage:flatele', 'damage:incphys', 'speed:aspd', 'skills:anyskill'];
const ATTACK_PT = 'Dano físico e elemental adicional, dano físico, vel. de ataque e +nível de habilidades.';
/** Spell weapon: spell damage, cast speed, +level of skills. */
const SPELL_MODS = ['damage:spelldmg', 'speed:cspd', 'skills:anyskill'];
const SPELL_PT = 'Dano de feitiço, vel. de conjuração e +nível de habilidades.';

const weapon = (id, cls, name, mods = ATTACK_MODS, desc = ATTACK_PT, icon = 'sword') =>
  entry(id, 'class', icon, name, desc, { classes: [cls], mods });

export const REGEX_LIBRARY = [
  entry('lib-ms', 'essentials', 'route', 'Botas com velocidade de movimento', 'Botas com movement speed.',
    { classes: ['boots'], moveSpeed: 1 }, '"s: boo" "movement speed"'),
  entry('lib-res', 'essentials', 'shield', 'Resistências elementais', 'Resistência a fogo, gelo, raio ou a todas.',
    { mods: ['res:fire', 'res:cold', 'res:light', 'res:allres'] }, '"(fire|cold|lightning) res|all elemental res"'),
  entry('lib-chaosres', 'essentials', 'shield', 'Resistência a caos', 'Equipamentos com resistência a caos.', { mods: ['res:chaos'] }),
  entry('lib-life', 'essentials', 'heart', 'Vida máxima', 'Equipamentos com vida máxima.', { mods: ['defmods:life'] }, '"to maximum life"'),
  entry('lib-adds', 'essentials', 'flame', 'Dano físico e elemental adicional',
    'Adds Physical Damage ou Adds Elemental Damage (armas, anéis, luvas).', { mods: ['damage:flatphys', 'damage:flatele'] }),
  entry('lib-aspd', 'essentials', 'bolt', 'Velocidade de ataque', 'Equipamentos com velocidade de ataque.', { mods: ['speed:aspd'] }),
  entry('lib-cspd', 'essentials', 'bolt', 'Velocidade de conjuração', 'Equipamentos com velocidade de conjuração.', { mods: ['speed:cspd'] }),
  entry('lib-gems', 'essentials', 'gem', '+ nível de habilidades', 'Qualquer "+# to Level of all ... Skills".', { mods: ['skills:anyskill'] }),
  entry('lib-spellskills', 'essentials', 'spark', '+ nível de feitiços', '"+# to Level of all Spell Skills" e dos feitiços por elemento.',
    { mods: ['skills:spell', 'skills:fire', 'skills:cold', 'skills:light', 'skills:chaos', 'skills:phys'] }),
  weapon('lib-bow', 'bows', 'Arco (Bow)'),
  weapon('lib-crossbow', 'crossbows', 'Besta (Crossbow)'),
  weapon('lib-dagger', 'daggers', 'Adaga (Dagger)'),
  weapon('lib-sword1', 'swords1', 'Espada de uma mão (Sword)'),
  weapon('lib-sword2', 'swords2', 'Espada de duas mãos (Two Hand Sword)'),
  weapon('lib-axe1', 'axes1', 'Machado de uma mão (Axe)'),
  weapon('lib-axe2', 'axes2', 'Machado de duas mãos (Two Hand Axe)'),
  weapon('lib-mace', 'maces1', 'Maça (Mace)'),
  weapon('lib-mace2', 'maces2', 'Maça de duas mãos (Two Hand Mace)'),
  weapon('lib-qstaff', 'qstaves', 'Bastão (Quarterstaff)'),
  weapon('lib-spear', 'spears', 'Lança (Spear)'),
  weapon('lib-claw', 'claws', 'Garra (Claw)'),
  weapon('lib-flail', 'flails', 'Mangual (Flail)'),
  weapon('lib-talisman', 'talismans', 'Talismã (Talisman)'),
  weapon('lib-trap', 'traps', 'Armadilha (Trap)'),
  weapon('lib-wand', 'wands', 'Varinha (Wand)', SPELL_MODS, SPELL_PT, 'spark'),
  weapon('lib-staff', 'staves', 'Cajado (Staff)', SPELL_MODS, SPELL_PT, 'spark'),
  weapon('lib-sceptre', 'sceptres', 'Cetro (Sceptre)', ['defmods:spirit', 'skills:minion', 'skills:anyskill'],
    'Spirit, bônus de lacaios e +nível de habilidades.', 'spark'),
  weapon('lib-focus', 'foci', 'Foco (Focus)', ['defmods:esmod', 'damage:spelldmg', 'speed:cspd', 'skills:anyskill'],
    'Escudo de energia, dano de feitiço, vel. de conjuração e +nível de habilidades.', 'shield'),
];
