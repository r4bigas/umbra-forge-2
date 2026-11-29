// Guide content of the Guias tab, copied verbatim from Guia do Exilado (src/app/core/guides/craft-basico.ts, MIT).
// Block types: p, rarity, cur, flow, callout, table, image, tree, workshop, links (see guides.js). Image paths are
// relative to assets/gde/. Text is GdE's pt-BR; "**x**" marks bold.
/**
 * Guia "Craft básico". Texto original, escrito a partir das páginas do PoE2DB (poe2db.tw) em 28/11/2026
 * (liga Runes of Aldur, v0.5 segundo o site). Os valores dos itens de exemplo são ilustrativos.
 * Revise a cada patch: as regras de craft mudam.
 */
export const CRAFT_BASICO = {
  id: 'craft-basico',
  title: 'Craft básico',
  category: 'Crafting',
  level: 'Iniciante',
  readMin: 6,
  cover: 'guides/craft-basico.webp',
  desc: 'Aprenda a transformar uma base comum em um equipamento útil e saiba quando vale a pena investir suas currencies.',
  chapters: [
    {
      id: 'raridades',
      title: 'Raridades e afixos',
      intro: 'Antes de gastar qualquer currency, entenda o que o item pode ter. A raridade define quantos modificadores (afixos) ele aceita.',
      blocks: [
        { t: 'image', src: 'guides/craft-basico.webp', alt: 'Um arco normal, mágico e raro, com as orbes de craft abaixo' },
        {
          t: 'rarity',
          items: [
            { cls: 'normal', name: 'Normal', desc: 'Nenhum modificador. É a base "branca", o ponto de partida do craft.' },
            { cls: 'magic', name: 'Mágico (Magic)', desc: 'Até 2 modificadores: 1 prefixo e 1 sufixo.' },
            { cls: 'rare', name: 'Raro (Rare)', desc: 'Até 6 modificadores: 3 prefixos e 3 sufixos.' },
            { cls: 'unique', name: 'Único (Unique)', desc: 'Modificadores próprios e fixos. Não passa pelo craft comum.' },
          ],
        },
        {
          t: 'p',
          text: '**Prefixos e sufixos** são duas "gavetas" separadas. Se um raro já tem 3 prefixos, as próximas orbes só conseguem rolar sufixos (e vice-versa). Por isso o resultado de cada currency depende dos espaços que sobraram.',
        },
        {
          t: 'p',
          text: '**Nível do item (iLvl)** limita os tiers: cada modificador tem um nível mínimo, então itens de nível baixo não rolam os melhores (T1 é o melhor tier). Confira o iLvl da base antes de investir. As versões **Greater** e **Perfect** das orbes só rolam modificadores a partir de um nível mínimo, o que corta os tiers fracos.',
        },
        {
          t: 'callout',
          kind: 'info',
          text: 'Quer saber o que uma base pode rolar? Segure o mouse sobre o item e aperte a omnikey: o Guia mostra botões para o PoE2DB (modificadores) e para o Craft of Exile já com o seu item.',
        },
      ],
    },
    {
      id: 'normal-magico',
      title: 'Do normal ao mágico',
      intro: 'O primeiro passo de quase todo craft é transformar a base normal em mágica, só para ver o que ela rola.',
      blocks: [
        {
          t: 'flow',
          before: { name: 'Iron Gauntlets', rarity: 'normal', mods: [], empty: 'Sem modificadores' },
          cur: 'Orb of Transmutation',
          curName: 'Transmutation',
          after: { name: 'Iron Gauntlets', rarity: 'magic', mods: ['+35 to Maximum Life'] },
          note: 'A Orb of Transmutation transforma um item **normal** em **mágico**, com 1 modificador aleatório.',
        },
        {
          t: 'flow',
          before: { name: 'Iron Gauntlets', rarity: 'magic', mods: ['+35 to Maximum Life'], empty: '' },
          cur: 'Orb of Augmentation',
          curName: 'Augmentation',
          after: { name: 'Iron Gauntlets', rarity: 'magic', mods: ['+35 to Maximum Life', '+18% to Fire Resistance'] },
          note: 'A Orb of Augmentation adiciona **1 modificador aleatório** a um item mágico que ainda tenha espaço (o máximo é 2).',
        },
        {
          t: 'cur',
          items: [
            { cur: 'Orb of Transmutation', name: 'Orb of Transmutation', desc: 'Normal → Mágico com 1 modificador. Existem as versões Greater (modificadores a partir do nível 44) e Perfect (a partir do nível 70).' },
            { cur: 'Orb of Augmentation', name: 'Orb of Augmentation', desc: 'Só em itens mágicos: adiciona 1 modificador aleatório, sem remover nem rerrolar os que já existem.' },
          ],
        },
        { t: 'callout', kind: 'good', text: 'Modificadores úteis? Continue o craft: o próximo capítulo mostra como chegar ao raro sem perdê-los.' },
        { t: 'callout', kind: 'bad', text: 'Modificadores ruins? Uma Orb of Alchemy rerrola o item como raro com 4 modificadores novos, ou troque de base: bases comuns costumam ser baratas.' },
      ],
    },
    {
      id: 'magico-raro',
      title: 'Do mágico ao raro',
      intro: 'Itens raros comportam até 6 modificadores. Há três caminhos principais, e a escolha depende do que você quer manter.',
      blocks: [
        {
          t: 'cur',
          items: [
            { cur: 'Regal Orb', name: 'Regal Orb', desc: 'Mágico → Raro **mantendo** os modificadores atuais e adicionando 1 novo. A Greater Regal rola modificadores a partir do nível 35.' },
            { cur: 'Orb of Alchemy', name: 'Orb of Alchemy', desc: 'Normal **ou** mágico → Raro com 4 modificadores aleatórios. Os modificadores que o item já tinha **não** são mantidos.' },
            { cur: 'Lesser Essence of Alacrity', name: 'Essências (Lesser, comum e Greater)', desc: 'Mágico → Raro com 1 modificador **garantido**, definido pela essência e pelo tipo de equipamento. Confira a descrição antes de usar.' },
          ],
        },
        {
          t: 'table',
          head: ['Quando usar', 'Escolha'],
          rows: [
            ['O mágico tem modificadores bons e você quer ficar com eles', 'Regal Orb'],
            ['A base está limpa (ou os modificadores são ruins) e você quer rolar 4 de uma vez', 'Orb of Alchemy'],
            ['Você quer garantir um modificador específico', 'Essência compatível'],
          ],
        },
        {
          t: 'flow',
          before: { name: 'Iron Gauntlets', rarity: 'magic', mods: ['+35 to Maximum Life', '+18% to Fire Resistance'] },
          cur: 'Regal Orb',
          curName: 'Regal',
          after: { name: 'Iron Gauntlets', rarity: 'rare', mods: ['+35 to Maximum Life', '+18% to Fire Resistance', '+22% increased Armour'] },
          note: 'A Regal Orb mantém os dois modificadores e acrescenta um terceiro.',
        },
        { t: 'callout', kind: 'warn', text: 'O item raro raramente nasce pronto: o resto do craft acontece no capítulo seguinte.' },
      ],
    },
    {
      id: 'raro',
      title: 'Melhorando um item raro',
      intro: 'Com o raro em mãos, cada orbe faz uma coisa bem específica. Saber qual usar evita desperdício.',
      blocks: [
        {
          t: 'cur',
          items: [
            { cur: 'Exalted Orb', name: 'Exalted Orb', desc: 'Adiciona **1 modificador aleatório** a um raro (o limite é 6). Greater: nível mínimo 35. Perfect: nível mínimo 50.' },
            { cur: 'Chaos Orb', name: 'Chaos Orb', desc: '**Remove 1 modificador aleatório e adiciona 1 novo** em um raro. A Perfect Chaos Orb rola modificadores a partir do nível 50.' },
            { cur: 'Orb of Annulment', name: 'Orb of Annulment', desc: 'Remove **1 modificador aleatório** de um mágico ou raro, sem adicionar nada. Útil para tirar um modificador ruim, mas qualquer um pode sair.' },
            { cur: 'Divine Orb', name: 'Divine Orb', desc: 'Rerrola os **valores numéricos** dos modificadores, sem trocar quais modificadores o item tem.' },
          ],
        },
        {
          t: 'p',
          text: '**Omens** são itens que mudam o comportamento da próxima orbe. Exemplos: **Whittling** (a próxima Chaos Orb remove o modificador de menor nível), **Light** (a próxima Annulment remove só modificadores profanados), **Greater Exaltation** (a próxima Exalted adiciona dois modificadores) e as versões **Sinistral/Dextral** (limitam o resultado a prefixos ou a sufixos).',
        },
        { t: 'tree' },
        {
          t: 'callout',
          kind: 'warn',
          text: 'Cuidado: a **Fracturing Orb** trava 1 modificador aleatório de um raro com 4 ou mais modificadores (não dá para desfazer) e a **Vaal Orb** corrompe o item, com resultado imprevisível e sem possibilidade de novas modificações. Deixe essas para o final, e só com o item pronto.',
        },
      ],
    },
    {
      id: 'acabamento',
      title: 'Acabamento: soquetes, runas e qualidade',
      intro: 'Depois do craft principal, o acabamento custa pouco e rende bastante.',
      blocks: [
        {
          t: 'cur',
          items: [
            { cur: "Artificer's Orb", name: "Artificer's Orb", desc: 'Adiciona um soquete de aumento (augment socket) a um equipamento compatível. Aplique com o botão direito na orbe e clique no item.' },
            { cur: 'Greater Rune of Alacrity', name: 'Runas', desc: 'Encaixam nos soquetes e dão atributos extras (dano, resistências, vida e outros). Existem versões Lesser, comuns, Greater e Perfect, com requisito de nível.' },
          ],
        },
        {
          t: 'table',
          head: ['Currency de qualidade', 'Melhora a qualidade de'],
          rows: [
            ["Blacksmith's Whetstone", 'Arma marcial'],
            ["Armourer's Scrap", 'Armadura'],
            ["Arcanist's Etcher", 'Varinha, cajado e cetro'],
            ["Glassblower's Bauble", 'Frasco'],
            ["Gemcutter's Prism", 'Gema de habilidade'],
          ],
        },
        {
          t: 'p',
          text: 'O limite padrão de qualidade é **20%**, com poucas exceções. Em armas, cada ponto costuma somar dano físico; em armaduras, atributos defensivos.',
        },
      ],
    },
    {
      id: 'oficina',
      title: 'Simulador de craft',
      intro: 'Aprenda praticando, sem gastar suas currencies no jogo.',
      blocks: [
        { t: 'workshop' },
        {
          t: 'callout',
          kind: 'info',
          text: 'A oficina é didática: usa modificadores ilustrativos e não reproduz os pesos, tiers, grupos de afixos nem as probabilidades reais do jogo. Para números de verdade, use o Craft of Exile.',
        },
        {
          t: 'p',
          text: 'Fontes consultadas em 28/11/2026 (PoE2DB mostrava a liga Runes of Aldur, v0.5). As regras de craft mudam a cada patch: confira os links antes de investir muito.',
        },
        {
          t: 'links',
          items: [
            { label: 'PoE2DB: Crafting', url: 'https://poe2db.tw/us/Crafting' },
            { label: 'PoE2DB: Item Rarity', url: 'https://poe2db.tw/us/Item_Rarity' },
            { label: 'PoE2DB: Essence', url: 'https://poe2db.tw/us/Essence' },
            { label: 'Craft of Exile (PoE2)', url: 'https://www.craftofexile.com/?game=poe2' },
          ],
        },
      ],
    },
  ],
};

export const GUIDES = [CRAFT_BASICO];
