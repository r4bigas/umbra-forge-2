// Anoints (Ferramentas → Unções): which notables the player's emotions can anoint and what each costs.
// Ported from Guia do Exilado 0.8.0 (MIT: renderer/src/web/anoints/anoint-logic.ts). Pure, no DOM, so selfcheck can
// run it. The recipes come from the open build's PoB2 tree (engine api.anoints).

// Cheapest to rarest (same order as the PoB2 recipes).
export const EMOTIONS = ['Ire', 'Guilt', 'Greed', 'Paranoia', 'Envy', 'Disgust', 'Despair', 'Fear', 'Suffering', 'Isolation', 'Melancholy', 'Ferocity', 'Contempt'];

export const EMOTION_ITEMS = {
  Ire: 'Diluted Liquid Ire',
  Guilt: 'Diluted Liquid Guilt',
  Greed: 'Diluted Liquid Greed',
  Paranoia: 'Liquid Paranoia',
  Envy: 'Liquid Envy',
  Disgust: 'Liquid Disgust',
  Despair: 'Liquid Despair',
  Fear: 'Concentrated Liquid Fear',
  Suffering: 'Concentrated Liquid Suffering',
  Isolation: 'Concentrated Liquid Isolation',
  Melancholy: 'Potent Liquid Melancholy',
  Ferocity: 'Potent Liquid Ferocity',
  Contempt: 'Potent Liquid Contempt',
};

// Reforging only makes emotions below index 10 (never the Potent ones), from three of the one before.
const REFORGE_BELOW = 10;
const REFORGE_COST = 3;
export const MAX_COUNT = 99999;
// The game's search field limit.
const SEARCH_MAX = 250;

export const EMPTY_FILTER = Object.freeze({ must: [], any: [], exclude: [] });

export const emotionIndex = (name) => EMOTIONS.indexOf(name);

export function clampCount(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_COUNT, n)) : 0;
}

export const normalizeStock = (stock) => Object.fromEntries(EMOTIONS.map((e) => [e, clampCount(stock?.[e])]));
export const stockTotal = (stock) => EMOTIONS.reduce((sum, e) => sum + clampCount(stock?.[e]), 0);

/** Each emotion weighs 3^(its place), so one rarer emotion outweighs any cheaper recipe part. */
export function recipeCost(recipe) {
  return recipe.reduce((sum, e) => {
    const i = emotionIndex(e);
    return i < 0 ? Number.POSITIVE_INFINITY : sum + 3 ** i;
  }, 0);
}

/** Can `stock` pay `recipe`? A missing emotion is made from three of the one before, or of the one two places before. */
export function affordable(recipe, stock, reforge) {
  const left = EMOTIONS.map((e) => clampCount(stock?.[e]));
  const at = (i) => (i >= 0 ? left[i] : 0);
  let reforges = 0;
  for (const name of recipe) {
    const c = emotionIndex(name);
    if (c < 0) return { ok: false, reforges: 0 };
    if (reforge && !left[c] && c < REFORGE_BELOW) {
      let possible = true;
      while (at(c - 1) < REFORGE_COST) {
        if (at(c - 2) < REFORGE_COST) { possible = false; break; }
        left[c - 1] += 1;
        left[c - 2] -= REFORGE_COST;
        reforges++;
      }
      if (possible) {
        left[c] += 1;
        left[c - 1] -= REFORGE_COST;
        reforges++;
      }
    }
    if (!left[c]) return { ok: false, reforges: 0 };
    left[c] -= 1;
  }
  return { ok: true, reforges };
}

export function affordableAnoints(anoints, stock, reforge, descending) {
  const out = [];
  for (const anoint of anoints) {
    const check = affordable(anoint.recipe, stock, reforge);
    if (check.ok) out.push({ anoint, cost: recipeCost(anoint.recipe), reforges: check.reforges });
  }
  return out.sort((a, b) => (descending ? b.cost - a.cost : a.cost - b.cost) || a.anoint.name.localeCompare(b.anoint.name));
}

/** Capitalised words of a stat line ("Minion", "Damage"), without numbers or punctuation. */
export function statWords(stat) {
  return String(stat).split(/\s+/).map((w) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')).filter((w) => /^[A-Z]/.test(w));
}

const startsWithCi = (word, prefix) => word.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase();
function countIn(text, needle) {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) n++;
  return n;
}

/** Keyword → how many stat lines use it. Longer words fold into a shorter prefix ("Minions" → "Minion"). */
export function buildDictionary(anoints) {
  const words = new Set();
  for (const a of anoints) for (const s of a.stats) for (const w of statWords(s)) words.add(w);
  const keys = new Set(words);
  for (const longer of words) {
    if (longer.includes('-')) continue;
    for (const shorter of words) if (shorter !== longer && startsWithCi(longer, shorter)) keys.delete(longer);
  }
  const dict = new Map();
  for (const key of keys) {
    let count = 0;
    for (const a of anoints) for (const s of a.stats) count += countIn(s, key);
    dict.set(key, count);
  }
  return dict;
}

export function keywordOf(word, dict) {
  if (dict.has(word)) return word;
  for (const key of dict.keys()) if (startsWithCi(word, key)) return key;
  return '';
}

const hasWord = (stats, word) => stats.some((s) => s.includes(word));

/** Case-sensitive substring match of the chosen keywords. */
export function matchesKeywords(stats, filter) {
  if (!filter.must.every((w) => hasWord(stats, w))) return false;
  if (filter.any.length && !filter.any.some((w) => hasWord(stats, w))) return false;
  return !filter.exclude.some((w) => hasWord(stats, w));
}

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function matchesText(name, stats, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plain([name, ...stats].join('\n'));
  return words.every((w) => hay.includes(w));
}

/** Keyword chips of the shown results. Rare words (2 lines or fewer) only once a keyword is chosen. */
export function keywordChips(stats, dict, filter) {
  const chosen = [...filter.must, ...filter.any, ...filter.exclude];
  const anyChosen = chosen.length > 0;
  const counts = new Map();
  const add = (w) => counts.set(w, (counts.get(w) ?? 0) + 1);
  for (const lines of stats) {
    for (const line of lines) {
      const words = statWords(line);
      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const next = words[i + 1];
        const joined = next && line.includes(`${word} ${next}`);
        if (joined && (filter.must.includes(word) || filter.must.includes(next))) {
          add(`${word} ${next}`);
          i++;
          continue;
        }
        const key = keywordOf(word, dict);
        if (key && (anyChosen || (dict.get(key) ?? 0) > 2)) add(key);
      }
    }
  }
  return [...counts.entries()]
    .filter(([w]) => !chosen.some((c) => c.includes(w)))
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

/** The game's stash/search text for one notable: spaces become '.' (the game splits at spaces); '' when too long. */
export function anointSearch(name) {
  const body = String(name ?? '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '.');
  const text = body ? `^(${body})$` : '';
  return text.length <= SEARCH_MAX ? text : '';
}

/** Engine answer → clean list (an empty Lua table may come back as {}). */
export function cleanAnoints(r) {
  const list = Array.isArray(r?.list) ? r.list : [];
  return list
    .map((a) => ({ id: Number(a.id) || 0, name: String(a.name ?? ''), stats: Array.isArray(a.stats) ? a.stats.map(String) : [], recipe: Array.isArray(a.recipe) ? a.recipe.map(String) : [] }))
    .filter((a) => a.name && a.recipe.length === 3 && a.recipe.every((e) => emotionIndex(e) >= 0));
}

/** An emotion stack copied in game (item text) → { emotion, count }, or null. */
export function emotionStack(text) {
  const s = String(text ?? '');
  const name = EMOTIONS.find((e) => new RegExp(`^(?:Diluted |Concentrated |Potent )?Liquid ${e}\\s*$`, 'm').test(s));
  if (!name) return null;
  const m = /^Stack Size:\s*([\d.,\s]+)\s*\/\s*([\d.,\s]+)/m.exec(s);
  if (!m) return null;
  const count = clampCount(m[1].replace(/[^\d]/g, ''));
  return { emotion: name, count };
}
