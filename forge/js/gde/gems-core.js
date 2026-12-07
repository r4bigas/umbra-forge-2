// Build gems on the omnikey (GdE 0.8.0 "Gemas da build"): a gem copied in the game shows the socket groups of the
// build open in the Planner that use it, and a click searches the group's gems in the game. Ported from Guia do Exilado
// 0.8.0 (MIT: renderer/src/web/gems/gem-logic.ts). Pure, no DOM, so selfcheck can run it.

export const SEARCH_LIMIT = 250;
const TIER = /\s+(?:I|II|III|IV|V)$/;

export const normName = (s) => String(s || '').normalize('NFKC').replace(/[‘’ʼ`]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
export const stripTier = (s) => String(s || '').replace(TIER, '');

/** 3 = same name, 2 = same gem in another tier, 1 = copied is "X of Y" and the build has X, 0 = another gem. */
export function matchRank(buildName, copied) {
  const a = normName(buildName);
  const b = normName(copied);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (normName(stripTier(buildName)) === normName(stripTier(copied))) return 2;
  const of = b.indexOf(' of ');
  if (of > 0 && b.slice(0, of) === a) return 1;
  return 0;
}

/** Groups of the engine's api.skills answer that hold the copied gem, best match only: [{ group, hits: [gem index] }]. */
export function groupsWithGem(skills, copied) {
  const groups = Array.isArray(skills?.groups) ? skills.groups : [];
  let rank = 0;
  let out = [];
  groups.forEach((g) => {
    const gems = Array.isArray(g?.gems) ? g.gems : [];
    const hits = [];
    let best = 0;
    gems.forEach((gem, i) => {
      const r = matchRank(gem?.name ?? gem?.nameSpec ?? '', copied);
      if (!r) return;
      if (r > best) { best = r; hits.length = 0; }
      if (r === best) hits.push(i);
    });
    if (!best || best < rank) return;
    if (best > rank) { rank = best; out = []; }
    out.push({ group: g, hits });
  });
  return { rank, groups: out };
}

/** Gem names of a group, without repeats. */
export function groupGemNames(group) {
  const seen = new Set();
  return (group?.gems ?? []).map((g) => g?.name ?? g?.nameSpec ?? '').filter((n) => n && !seen.has(normName(n)) && !!seen.add(normName(n)));
}

/** The game splits words on spaces, so spaces become ".". */
export const searchTerm = (name) => normName(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '.');
const wrap = (terms) => (terms.length === 1 ? `^${terms[0]}$` : `^(${terms.join('|')})$`);

/** Over the limit, names are split into as few searches as needed; a name that alone does not fit is left out. */
export function buildSearches(names, limit = SEARCH_LIMIT) {
  const seen = new Set();
  const terms = names.map(searchTerm).filter((t) => t && !seen.has(t) && !!seen.add(t));
  const searches = [];
  let cur = [];
  let tooLong = false;
  for (const t of terms) {
    if (wrap([t]).length > limit) { tooLong = true; continue; }
    if (cur.length && wrap([...cur, t]).length > limit) { searches.push(wrap(cur)); cur = []; }
    cur.push(t);
  }
  if (cur.length) searches.push(wrap(cur));
  return { searches, split: searches.length > 1, tooLong };
}

/** A copied gem: rarity Gem (any client language once read in English). */
export const isGem = (item) => !!item && (item.rarity === 'Gem' || /\bGems?$/i.test(String(item.itemClass ?? '').trim()));
