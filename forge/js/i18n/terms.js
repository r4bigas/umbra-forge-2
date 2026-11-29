// Game terms that are not item names: rarities, item states, economy categories (from Guia do Exilado
// core/game-terms.ts), plus the class, element, attribute, node type and pool names the planner shows.
// en = as in the game client and PoE2DB; pt = as in the pt-BR client (PoE2DB /pt/). i18n.term() picks pt only in
// mode 'pt'; modes 'en' and 'pt-en' show the English term.
export const GAME_TERMS = {
  'rarity.normal': { en: 'Normal', pt: 'Normal' },
  'rarity.magic': { en: 'Magic', pt: 'Mágico' },
  'rarity.rare': { en: 'Rare', pt: 'Raro' },
  'rarity.unique': { en: 'Unique', pt: 'Único' },
  'stat.rarity': { en: 'Rarity', pt: 'Raridade' },
  'stat.rares': { en: 'Rares', pt: 'Raros' },
  'stat.waystones': { en: 'Waystones', pt: 'Waystones' },
  corrupted: { en: 'Corrupted', pt: 'Corrompido' },
  unidentified: { en: 'Unidentified', pt: 'Não identificado' },
  mirrored: { en: 'Mirrored', pt: 'Espelhado' },
  'kind.Currency': { en: 'Currency', pt: 'Moedas' },
  'kind.Fragments': { en: 'Fragments', pt: 'Fragmentos' },
  'kind.Runes': { en: 'Runes', pt: 'Runas' },
  'kind.SoulCores': { en: 'Soul Cores', pt: "Núcleos d'Alma" },
  'kind.Essences': { en: 'Essences', pt: 'Essências' },
  'kind.Idols': { en: 'Idols', pt: 'Ídolos' },
  'kind.UncutGems': { en: 'Uncut Gems', pt: 'Gemas Brutas' },
  'kind.LineageSupportGems': { en: 'Lineage Support Gems', pt: 'Gemas de Reforço de Linhagem' },
  'kind.Abyss': { en: 'Abyssal Bones', pt: 'Ossos Abissais' },
  'kind.Ritual': { en: 'Ritual', pt: 'Ritual' },
  'kind.Expedition': { en: 'Expedition', pt: 'Expedição' },
  'kind.Delirium': { en: 'Delirium', pt: 'Delírio' },
  'kind.Breach': { en: 'Breach', pt: 'Fenda' },

  // character classes (tree.classes names); ascendancy names stay English (no official list in names-pt.json)
  'class.Witch': { en: 'Witch', pt: 'Bruxa' },
  'class.Ranger': { en: 'Ranger', pt: 'Patrulheira' },
  'class.Warrior': { en: 'Warrior', pt: 'Guerreiro' },
  'class.Sorceress': { en: 'Sorceress', pt: 'Feiticeira' },
  'class.Huntress': { en: 'Huntress', pt: 'Caçadora' },
  'class.Mercenary': { en: 'Mercenary', pt: 'Mercenário' },
  'class.Monk': { en: 'Monk', pt: 'Monge' },
  'class.Druid': { en: 'Druid', pt: 'Druida' },
  // passive node types
  'node.normal': { en: 'Passive', pt: 'Passiva' },
  'node.notable': { en: 'Notable', pt: 'Notável' },
  'node.keystone': { en: 'Keystone', pt: 'Keystone' },
  'node.mastery': { en: 'Mastery', pt: 'Maestria' },
  'node.socket': { en: 'Jewel Socket', pt: 'Encaixe de Joia' },
  'node.ascStart': { en: 'Ascendancy', pt: 'Ascendância' },
  'node.classStart': { en: 'Class Start', pt: 'Início de classe' },
  // attributes (PoB2 ids Str/Dex/Int) and their short labels
  'attr.Str': { en: 'Strength', pt: 'Força' },
  'attr.Dex': { en: 'Dexterity', pt: 'Destreza' },
  'attr.Int': { en: 'Intelligence', pt: 'Inteligência' },
  'attr.short.Str': { en: 'Str', pt: 'For' },
  'attr.short.Dex': { en: 'Dex', pt: 'Des' },
  'attr.short.Int': { en: 'Int', pt: 'Int' },
  // damage types / resistances
  'element.Fire': { en: 'Fire', pt: 'Fogo' },
  'element.Cold': { en: 'Cold', pt: 'Gelo' },
  'element.Lightning': { en: 'Lightning', pt: 'Raio' },
  'element.Chaos': { en: 'Chaos', pt: 'Caos' },
  // pools
  'stat.life': { en: 'Life', pt: 'Vida' },
  'stat.mana': { en: 'Mana', pt: 'Mana' },
  'stat.es': { en: 'Energy Shield', pt: 'Escudo de Energia' },
  'stat.resists': { en: 'Resistances', pt: 'Resistências' },
};
