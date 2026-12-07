// Tree over the game (Alt+T): what each tree spec of the build adds (green), keeps (white) and drops (red) from the
// spec before it. Ported from Guia do Exilado 0.8.0 (MIT: renderer/src/web/passive-tree/tree-diff.ts). Pure, no DOM.

/** The first spec is all new. */
export function diffSpecs(current, previous) {
  const cur = new Set(current);
  const prev = new Set(previous ?? []);
  const added = [];
  const kept = [];
  for (const id of cur) (prev.has(id) ? kept : added).push(id);
  const removed = [...prev].filter((id) => !cur.has(id));
  return { added, kept, removed };
}

export function stateMap(diff) {
  const m = new Map();
  for (const id of diff.kept) m.set(id, 'kept');
  for (const id of diff.added) m.set(id, 'added');
  for (const id of diff.removed) m.set(id, 'removed');
  return m;
}

/** Kept when both ends were taken, new when both are taken and one is new, removed when one end is no longer taken. */
export function edgeState(a, b) {
  if (a === 'removed' || b === 'removed') return 'removed';
  return a === 'kept' && b === 'kept' ? 'kept' : 'added';
}

export function startIndex(specs) {
  const i = specs.findIndex((s) => s.active);
  return i >= 0 ? i : Math.max(0, specs.length - 1);
}

/** Stops at the ends (no wrap). */
export function stepIndex(index, step, count) {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, index + step));
}

/** The engine's api.tree_specs answer → [{ title, nodes, start, active }] (an empty Lua table may come back as {}). */
export function cleanSpecs(r) {
  const list = Array.isArray(r?.list) ? r.list : [];
  return list.map((s, i) => ({
    title: String(s?.title ?? ''), nodes: Array.isArray(s?.nodes) ? s.nodes.map(Number).filter(Number.isFinite) : [],
    start: Number.isFinite(Number(s?.start)) && s?.start != null ? Number(s.start) : null, ascendancy: s?.ascendancy || null, active: i + 1 === Number(r?.active),
  }));
}

/** Angles of an arc edge drawn from a to b around (cx, cy), the short way. */
export function arcAngles(a, b, arc) {
  const a1 = Math.atan2(a.y - arc.cy, a.x - arc.cx);
  let a2 = Math.atan2(b.y - arc.cy, b.x - arc.cx);
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  a2 = a1 + d;
  return { start: a1, end: a2, ccw: d < 0 };
}
