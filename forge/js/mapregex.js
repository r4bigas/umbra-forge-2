// Stash-search regexes for the Mapas tab: the shortest token that names each waystone affix, and "!a|b" groups
// that exclude a list of affixes. Pure functions (no engine) so tools/selfcheck.mjs can test them in node.
// plain words of a template (placeholders removed): where stash-search tokens can come from
export const plain = (tpl) => tpl.toLowerCase().replace(/minus /, '').split(/\+?\(%d to %d\)%%|\+?%d%%|%d/).map((s) => s.replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);

// Shortest substring of an affix's text found in no other known map mod: what the in-game search matches on.
// shortcut: uniqueness is checked against the mods PoB knows; a map mod outside that list could also match a token.
export function buildTokens(list) {
  const all = list.map((m) => m.lines.map((l) => plain(l).join(' ')).join(' | '));
  const STOP = /^(of|to|the|a|an|as|with|and|on|per|for|in|from|have|has|are|is) /;
  // passes from safest to loosest: start of a real word, then any word start, then anywhere
  const okStart = [(seg, k) => (k === 0 || seg[k - 1] === ' ') && !STOP.test(seg.slice(k)), (seg, k) => k === 0 || seg[k - 1] === ' ', () => true];
  for (const [i, m] of list.entries()) {
    const segs = m.lines.flatMap(plain);
    let best = null;
    for (const pass of okStart) {
      for (const seg of segs) {
        for (let len = 4; len <= Math.min(seg.length, 20); len++) {
          for (let k = 0; k + len <= seg.length; k++) {
            const sub = seg.slice(k, k + len);
            if (sub.endsWith(' ') || !pass(seg, k)) continue;
            if (all.every((t, j) => j === i || !t.includes(sub)) && (!best || sub.length < best.length)) best = sub;
          }
          if (best) break;
        }
      }
      if (best) break;
    }
    m.token = best || segs[0]?.slice(0, 18) || m.name.toLowerCase();
  }
}

// Stash search: "!a|b|c" keeps waystones with none of the tokens; several quoted groups AND together.
// The game's search box takes 250 characters: tokens that don't fit are left out whole (over = true).
export function regexFor(list) {
  const groups = [];
  const text = () => groups.map((g) => `"!${g.join('|')}"`).join(' ');
  let over = false;
  for (const m of list) {
    const last = groups.at(-1);
    if (last && `"!${[...last, m.token].join('|')}"`.length <= 120) last.push(m.token); else groups.push([m.token]);
    if (text().length > 250) {
      groups.at(-1).length > 1 ? groups.at(-1).pop() : groups.pop();
      over = true;
    }
  }
  return { text: text(), over };
}

