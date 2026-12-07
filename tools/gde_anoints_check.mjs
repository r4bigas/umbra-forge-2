// Self-check for Ferramentas → Unções (forge/js/gde/anoints-core.js). Ported from Guia do Exilado 0.8.0 (MIT:
// scripts/test-anoints.mjs). Run: node tools/gde_anoints_check.mjs (also run by tools/selfcheck.mjs). The real recipes
// come from the local PoB2 install, read only; skipped when it is missing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const lg = await import('../forge/js/gde/anoints-core.js');

let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const stock = (o) => lg.normalizeStock(o);

same(lg.EMOTIONS.length, 13, 'treze emoções');
same(lg.EMOTIONS[0] + '|' + lg.EMOTIONS[12], 'Ire|Contempt', 'ordem das emoções');
ok(lg.EMOTIONS.every((e) => lg.EMOTION_ITEMS[e]?.endsWith(e)), 'nome do item de cada emoção');

same([lg.clampCount(-3), lg.clampCount('12'), lg.clampCount(2.9), lg.clampCount('x'), lg.clampCount(1e9)], [0, 12, 2, 0, lg.MAX_COUNT], 'quantidade válida');
same(Object.keys(stock({ Ire: 2, Junk: 5 })).length, 13, 'estoque com as 13 emoções');
same(lg.stockTotal(stock({ Ire: 2, Fear: 3 })), 5, 'total do estoque');

same(lg.recipeCost(['Ire', 'Ire', 'Ire']), 3, 'custo Ire x3');
same(lg.recipeCost(['Paranoia', 'Greed', 'Isolation']), 27 + 9 + 19683, 'custo Fast Acting Toxins');
ok(lg.recipeCost(['Ire', 'Nope', 'Ire']) === Infinity, 'emoção desconhecida');

same(lg.affordable(['Ire', 'Ire', 'Guilt'], stock({ Ire: 2, Guilt: 1 }), false), { ok: true, reforges: 0 }, 'paga exato');
same(lg.affordable(['Ire', 'Ire', 'Ire'], stock({ Ire: 2 }), false).ok, false, 'falta uma');
same(lg.affordable(['Ire', 'Guilt', 'Greed'], stock({ Ire: 9, Guilt: 9 }), false).ok, false, 'sem Greed e sem reforja');

same(lg.affordable(['Greed', 'Ire', 'Ire'], stock({ Ire: 2, Guilt: 3 }), true), { ok: true, reforges: 1 }, 'reforja 3 Guilt → Greed');
same(lg.affordable(['Greed', 'Ire', 'Ire'], stock({ Ire: 5 }), true), { ok: false, reforges: 0 }, 'Greed não vem de Ire (dois níveis abaixo só para completar o anterior)');
same(lg.affordable(['Paranoia', 'Ire', 'Ire'], stock({ Ire: 2, Guilt: 9, Greed: 0 }), true), { ok: true, reforges: 4 }, 'Guilt → Greed três vezes e Greed → Paranoia');
same(lg.affordable(['Paranoia'], stock({ Guilt: 6, Greed: 1 }), true), { ok: true, reforges: 3 }, 'completa o anterior com o de dois níveis abaixo');
same(lg.affordable(['Paranoia'], stock({ Guilt: 5, Greed: 1 }), true).ok, false, 'não completa sem 3 do nível abaixo');
same(lg.affordable(['Ire'], stock({}), true).ok, false, 'Ire não se reforja');
same(lg.affordable(['Melancholy'], stock({ Isolation: 9 }), true).ok, false, 'Melancholy não se reforja (limite do Exile-UI)');
same(lg.affordable(['Isolation'], stock({ Suffering: 3 }), true), { ok: true, reforges: 1 }, 'Isolation se reforja');
same(lg.affordable(['Greed', 'Greed'], stock({ Guilt: 6 }), true), { ok: true, reforges: 2 }, 'reforja de novo para o segundo uso');
same(lg.affordable(['Greed', 'Guilt'], stock({ Guilt: 3 }), true).ok, false, 'a reforja gasta o que o resto da receita usaria');

const recipes = [
  { id: 1, name: 'Beta', stats: ['10% increased Fire Damage'], recipe: ['Guilt', 'Ire', 'Ire'] },
  { id: 2, name: 'Alpha', stats: ['10% increased Cold Damage'], recipe: ['Ire', 'Guilt', 'Ire'] },
  { id: 3, name: 'Gamma', stats: ['Minions have 10% increased Attack Speed'], recipe: ['Ire', 'Ire', 'Ire'] },
  { id: 4, name: 'Delta', stats: ['Minion Life is increased'], recipe: ['Contempt', 'Contempt', 'Contempt'] },
];
const st = stock({ Ire: 3, Guilt: 1 });
same(lg.affordableAnoints(recipes, st, false, false).map((r) => r.anoint.name), ['Gamma', 'Alpha', 'Beta'], 'ordem crescente');
same(lg.affordableAnoints(recipes, st, false, true).map((r) => r.anoint.name), ['Alpha', 'Beta', 'Gamma'], 'ordem decrescente, empate por nome');

same(lg.statWords('Damage Penetrates 15% Cold Resistance.'), ['Damage', 'Penetrates', 'Cold', 'Resistance'], 'palavras com maiúscula');
const dict = lg.buildDictionary(recipes);
ok(dict.has('Minion') && !dict.has('Minions'), '"Minions" vai para "Minion"');
same(lg.keywordOf('Minions', dict), 'Minion', 'chave de uma palavra dobrada');
same(dict.get('Damage'), 2, 'contagem no dicionário');
const f = (must = [], any = [], exclude = []) => ({ must, any, exclude });
ok(lg.matchesKeywords(recipes[2].stats, f(['Minion'])), 'obrigatória encontrada (Minion em Minions)');
ok(!lg.matchesKeywords(recipes[0].stats, f(['Cold'])), 'obrigatória ausente');
ok(lg.matchesKeywords(recipes[0].stats, f([], ['Cold', 'Fire'])), 'qualquer uma');
ok(!lg.matchesKeywords(recipes[0].stats, f([], [], ['Fire'])), 'excluída');
ok(lg.matchesKeywords(recipes[0].stats, f([], [], ['fire'])), 'palavras-chave diferenciam maiúsculas, como no Exile-UI');
ok(lg.matchesText('Fast Acting Toxins', ['Damaging Ailments'], 'acting toxins'), 'busca por nome');
ok(lg.matchesText('Coração', [], 'coracao'), 'busca sem acento');
ok(!lg.matchesText('Alpha', ['Cold'], 'fire'), 'busca sem resultado');
const chips = lg.keywordChips(recipes.map((r) => r.stats), dict, lg.EMPTY_FILTER);
ok(chips.length === 0, 'palavras raras escondidas sem escolha: ' + JSON.stringify(chips));
const chips2 = lg.keywordChips(recipes.map((r) => r.stats), dict, f(['Minion']));
ok(chips2.some((c) => c.word === 'Attack Speed') || chips2.some((c) => c.word === 'Attack'), 'chips depois de escolher');
ok(!chips2.some((c) => c.word === 'Minion'), 'escolhida não volta como chip');
const chips3 = lg.keywordChips([['20% increased Critical Hit Chance', 'Critical Damage Bonus']], new Map([['Critical', 5], ['Hit', 5], ['Damage', 5]]), f(['Critical']));
ok(chips3.some((c) => c.word === 'Critical Hit') && chips3.some((c) => c.word === 'Critical Damage'), 'grupos de duas palavras: ' + JSON.stringify(chips3));

same(lg.anointSearch('Fast Acting Toxins'), '^(Fast.Acting.Toxins)$', 'busca no jogo');
same(lg.anointSearch('Morgana, the Storm Seer'), '^(Morgana,.the.Storm.Seer)$', 'vírgula');
same(lg.anointSearch('A+B (x)'), '^(A\\+B.\\(x\\))$', 'caracteres de regex escapados');
same(lg.anointSearch('   '), '', 'nome vazio');
same(lg.anointSearch('x'.repeat(300)), '', 'longa demais para o jogo');

// Real recipes from the player's PoB2 (skipped when it is not installed).
const treeRoot = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Path of Building Community (PoE2)', 'TreeData');
const versions = fs.existsSync(treeRoot) ? fs.readdirSync(treeRoot).filter((d) => /^\d+_\d+$/.test(d) && fs.existsSync(path.join(treeRoot, d, 'tree.json'))) : [];
versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
if (versions.length) {
  const tree = JSON.parse(fs.readFileSync(path.join(treeRoot, versions[0], 'tree.json'), 'utf8'));
  const real = Object.values(tree.nodes)
    .filter((n) => Array.isArray(n.recipe) && n.recipe.length === 3)
    .map((n) => ({ id: Number(n.skill), name: n.name || '', stats: (n.stats || []).map(String), recipe: n.recipe.map(String) }));
  ok(real.length > 800, `receitas reais: ${real.length}`);
  ok(real.every((r) => r.recipe.every((e) => lg.emotionIndex(e) >= 0)), 'toda emoção das receitas é conhecida');
  ok(real.every((r) => lg.anointSearch(r.name)), 'toda unção cabe na busca do jogo');
  const all = stock(Object.fromEntries(lg.EMOTIONS.map((e) => [e, 3])));
  same(lg.affordableAnoints(real, all, false, false).length, real.length, '3 de cada pagam todas');
  same(lg.affordableAnoints(real, stock({}), true, false).length, 0, 'sem estoque nada');
  const lots = stock({ Ire: 500 });
  const viaReforge = lg.affordableAnoints(real, lots, true, false);
  ok(viaReforge.length > 0 && viaReforge.every((r) => r.anoint.recipe.every((e) => ['Ire', 'Guilt', 'Greed'].includes(e))), 'só Ire chega no máximo a Greed (dois níveis)');
  const asc = lg.affordableAnoints(real, all, false, false);
  ok(asc.every((r, i) => !i || asc[i - 1].cost <= r.cost), 'crescente de verdade');
  const realDict = lg.buildDictionary(real);
  ok(realDict.size > 100 && realDict.has('Damage'), `dicionário real: ${realDict.size}`);
  const chipsReal = lg.keywordChips(asc.map((r) => r.anoint.stats), realDict, lg.EMPTY_FILTER);
  ok(chipsReal.length > 20 && chipsReal[0].count >= chipsReal[chipsReal.length - 1].count, 'chips reais ordenados');
  var realNote = `PoB2 ${versions[0]}: ${real.length} recipes`;
} else var realNote = 'PoB2 not installed: synthetic cases only';

// emotion stacks under the omnikey (item popup)
same(lg.emotionStack('Item Class: Stackable Currency\nRarity: Currency\nConcentrated Liquid Fear\n--------\nStack Size: 1,234/5,000\n'), { emotion: 'Fear', count: 1234 }, 'pilha de emoção');
same(lg.emotionStack('Rarity: Currency\nLiquid Paranoia\n--------\nStack Size: 7/10\n'), { emotion: 'Paranoia', count: 7 }, 'pilha sem prefixo');
same(lg.emotionStack('Rarity: Currency\nExalted Orb\n--------\nStack Size: 7/20\n'), null, 'não é emoção');
same(lg.emotionStack('Rarity: Currency\nAncient Liquid Fear\n--------\nStack Size: 7/20\n'), null, 'emoção antiga fica de fora');
same(lg.cleanAnoints({ list: [{ id: 1, name: 'A', stats: {}, recipe: ['Ire', 'Ire', 'Ire'] }, { id: 2, name: 'B', stats: [], recipe: ['Ire', 'X', 'Ire'] }] }).map((a) => [a.name, a.stats.length]), [['A', 0]], 'lista do motor limpa');

if (errors) { console.log(`gde anoints check: ${errors} error(s) in ${checked}`); process.exit(1); }
console.log(`gde anoints check ok: ${checked} checks (${realNote})`);
