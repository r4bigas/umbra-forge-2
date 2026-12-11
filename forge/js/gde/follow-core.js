// Minha build: follow the open build stage by stage while leveling. Ported from Guia do Exilado 0.8.4 (MIT:
// main/src/follow/follow-model.cjs, pob-follow.cjs; renderer/src/web/builds/follow/follow-stage.ts and
// card/follow-card-view.ts). Pure: the planner engine gives the sets (api.follow_build), campaign.js the level and
// area. Tests: tools/gde_follow_check.mjs.

export const MAX_STAGES = 40;
const MAX_LEVEL = 100;

export const fold = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const validLevel = (n) => (Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL ? n : null);

/** Mobalytics-style "{3}" ordering marks and extra spaces out of a title. */
export const cleanTitle = (title) => String(title || '').replace(/\{[^}]*\}/g, ' ').replace(/\s+/g, ' ').trim();

const RE_ACT = /\b(?:act|ato)\s*(\d)\b/;
const RE_RANGE = /(?:^|[^\d])(\d{1,3})\s*(?:-|–|ao|a|to)\s*(\d{1,3})(?!\d)/;
const RE_UP_TO = /\b(?:ate|up to|until|till)\s+(?:o\s+)?(?:level|lvl|lv|nivel|nv)?\.?\s*\d{1,3}\b/;
const RE_LABELED = /\b(?:level|lvl|lv|nivel|nv)\.?\s*(\d{1,3})\b/;
const RE_PLUS = /(?:^|[^\d])(\d{1,3})\s*\+/;

/** Start level and act written in a stage title ("Level 15-28 (Act 2)", "Do 15 ao 30", "59+", "Até level 14"). */
export function levelHints(title) {
  const t = fold(cleanTitle(title));
  const act = RE_ACT.exec(t);
  // "Act 4+" names an act, not level 4
  const lv = t.replace(/\b(?:act|ato)\s*\d\s*\+?/g, ' ');
  const range = RE_RANGE.exec(lv);
  const labeled = RE_LABELED.exec(lv);
  const plus = RE_PLUS.exec(lv);
  let level = null;
  if (range && Number(range[1]) < Number(range[2])) level = validLevel(Number(range[1]));
  else if (RE_UP_TO.test(lv)) level = 1;
  else if (labeled) level = validLevel(Number(labeled[1]));
  else if (plus) level = validLevel(Number(plus[1]));
  return { level, act: act ? Number(act[1]) : null };
}

const SLOT_ALIASES = {
  weapon: ['weapon 1', 'weapon', 'weapon1'], offhand: ['weapon 2', 'weapon2'], helmet: ['helmet'], body: ['body armour', 'body armor'],
  gloves: ['gloves'], boots: ['boots'], amulet: ['amulet'], ring1: ['ring 1', 'ring1'], ring2: ['ring 2', 'ring2'], ring3: ['ring 3', 'ring3'], belt: ['belt'],
};
export const SLOT_ORDER = ['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'ring1', 'ring2', 'ring3', 'belt',
  'flask1', 'flask2', 'charm1', 'charm2', 'charm3'];

/** PoB slot name → our slot ("Weapon 1" → weapon, "Flask 2" → flask2); null for jewels, swaps and the rest. */
export function slotOf(name) {
  const n = fold(name).replace(/([a-z])([0-9])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [slot, names] of Object.entries(SLOT_ALIASES)) if (names.includes(n)) return slot;
  const extra = /^(flask|charm)\s*(\d)$/.exec(n);
  return extra ? `${extra[1]}${extra[2]}` : null;
}

const key = (title) => fold(cleanTitle(title)).replace(/[^a-z0-9]+/g, ' ').trim();

/** One list drives the stages (the longest); the others join by title, then by position when the counts match. A
 * list with a single entry is shared by every stage. */
export function pairStages(skillSets, specs, itemSets) {
  const lists = [{ kind: 'skills', rows: skillSets }, { kind: 'tree', rows: specs }, { kind: 'items', rows: itemSets }];
  const lead = lists.reduce((a, b) => (b.rows.length > a.rows.length ? b : a));
  const pick = (rows, row, index) => {
    if (!rows.length) return null;
    if (rows.length === 1) return rows[0];
    const byTitle = rows.find((r) => key(r.title) && key(r.title) === key(row.title));
    if (byTitle) return byTitle;
    return rows.length === lead.rows.length ? rows[index] : null;
  };
  return lead.rows.map((row, index) => ({
    title: row.title,
    skills: lead.kind === 'skills' ? row : pick(skillSets, row, index),
    spec: lead.kind === 'tree' ? row : pick(specs, row, index),
    itemSet: lead.kind === 'items' ? row : pick(itemSets, row, index),
  }));
}

const groupsOf = (set) => (set?.groups ?? [])
  .map((g) => ({ label: String(g.label || ''), enabled: g.enabled !== false,
    gems: (g.gems ?? []).filter((x) => x?.name).map((x) => ({ name: String(x.name), support: !!x.support, level: Number(x.level) || null, color: Number(x.color) || 0 })) }))
  .filter((g) => g.gems.length);

function itemsOf(set) {
  const out = [];
  for (const it of set?.list ?? []) {
    const slot = slotOf(it.slot);
    // PoB names a rare without a name "New Item": the base says more
    const name = /^new item$/i.test(String(it.name || '').trim()) ? '' : String(it.name || '');
    if (slot && (name || it.base)) out.push({ slot, name, base: String(it.base || ''), rarity: String(it.rarity || '').toUpperCase(), mods: (it.mods ?? []).map(String) });
  }
  return out.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
}

export function makeStage(fields) {
  const hints = levelHints(fields.title);
  const tree = fields.tree && Array.isArray(fields.tree.nodes) && fields.tree.nodes.length ? fields.tree : null;
  return {
    id: String(fields.id ?? ''), title: cleanTitle(fields.title), level: hints.level, act: hints.act, userLevel: null, skipped: false,
    groups: fields.groups ?? [], tree, items: fields.items ?? [],
  };
}

const hasContent = (s) => !!(s && (s.groups.length || s.tree || s.items.length));

/** The open build (engine api.follow_build) → followed build: one stage per paired skill set / tree / item set. */
export function buildFromSets(raw, now = Date.now()) {
  const pairs = pairStages(raw?.skills ?? [], raw?.trees ?? [], raw?.items ?? []).slice(0, MAX_STAGES);
  const stages = pairs.map((p, i) => makeStage({
    id: String(i + 1), title: p.title, groups: groupsOf(p.skills),
    tree: p.spec ? { nodes: (p.spec.nodes ?? []).filter((n) => Number.isInteger(n)), asc: Number(p.spec.asc) || 0 } : null,
    items: itemsOf(p.itemSet),
  })).filter(hasContent);
  return { name: String(raw?.name || '').trim(), className: String(raw?.className || ''), ascendancy: String(raw?.ascendancy || ''), followedAt: now, stages };
}

/** Keeps the player's own start levels and skips when the same build is taken again (matched by stage title). */
export function keepChoices(prev, next) {
  if (!prev?.stages?.length) return next;
  const byTitle = new Map(prev.stages.map((s) => [key(s.title), s]));
  return { ...next, stages: next.stages.map((s) => { const o = byTitle.get(key(s.title)); return o ? { ...s, userLevel: o.userLevel ?? null, skipped: !!o.skipped } : s; }) };
}

// ---------------------------------------------------------------- which stage fits the character

/** Act N starts at the lowest area level of that act (act 1 at level 1). */
export function actStarts(areas) {
  const out = new Map();
  for (const a of areas) {
    if (a.levelMin == null || !Number.isFinite(a.levelMin)) continue;
    const lv = Math.max(1, Math.floor(a.levelMin));
    const cur = out.get(a.act);
    if (cur == null || lv < cur) out.set(a.act, lv);
  }
  if (out.has(1)) out.set(1, 1);
  return out;
}

export function stageStart(stage, acts) {
  if (stage.userLevel != null) return stage.userLevel;
  if (stage.level != null) return stage.level;
  if (stage.act != null) return acts.get(stage.act) ?? null;
  return null;
}

// interludes come after act 4; maps and the endgame town count as past every act
const INTERLUDE_ACT = 5;
const ENDGAME_ACT = 9;
const RE_ENDGAME_TITLE = /end\s*game|atlas|\bmaps?\b|mapping/i;
const RE_OPTIONAL = /opcional|optional|\bswap\b|alternativ/i;

/** Act of a log area id (g2_3 → 2, p1_x → interlude, map… → endgame). */
export function areaAct(areaId) {
  const id = String(areaId || '');
  if (/^map/i.test(id) || /^g_endgame/i.test(id)) return ENDGAME_ACT;
  const g = /^g(\d)_/i.exec(id);
  if (g) return Number(g[1]);
  return /^p\d_/i.test(id) ? INTERLUDE_ACT : null;
}

const progressOf = (p) => (p != null && typeof p === 'object' ? p : { level: p, act: null });

function endgameIndex(stages) {
  return stages.findIndex((s) => !s.skipped && s.userLevel == null && s.level == null && s.act == null && RE_ENDGAME_TITLE.test(s.title));
}

function stageRank(stages, i, acts) {
  const s = stages[i];
  const start = stageStart(s, acts);
  if (start != null) return start;
  if (s.act != null && acts.size) return Math.max(...acts.values()) + s.act;
  if (i !== endgameIndex(stages)) return null;
  const before = stages.slice(0, i).map((_, j) => stageRank(stages, j, acts)).filter((r) => r != null);
  return before.length ? Math.max(...before) + 0.5 : 0.5;
}

function reached(stages, i, p, acts) {
  const s = stages[i];
  if (s.userLevel != null || s.level != null) return p.level != null && (stageStart(s, acts) ?? Infinity) <= p.level;
  const act = p.act ?? null;
  if (s.act != null) {
    if (act != null) return act >= s.act;
    const start = acts.get(s.act);
    return start != null && p.level != null && start <= p.level;
  }
  return i === endgameIndex(stages) && act != null && act >= ENDGAME_ACT;
}

export function previousStage(stages, idx) {
  for (let i = idx - 1; i >= 0; i--) if (!stages[i].skipped) return stages[i];
  return null;
}

/** The furthest stage the character reached; stages without a start or skipped are never picked on their own. */
export function currentStageIndex(stages, progress, acts) {
  if (!stages.length) return -1;
  const p = progressOf(progress);
  let best = -1;
  let bestRank = -Infinity;
  for (let i = 0; i < stages.length; i++) {
    if (stages[i].skipped) continue;
    const rank = stageRank(stages, i, acts);
    if (rank == null || !reached(stages, i, p, acts)) continue;
    // same start: the later one, unless it is an optional swap ("59+" stays before "59+ Swap (Optional)")
    if (rank > bestRank || (rank === bestRank && !RE_OPTIONAL.test(stages[i].title))) { best = i; bestRank = rank; }
  }
  if (best >= 0) return best;
  const first = stages.findIndex((s) => !s.skipped);
  return first >= 0 ? first : 0;
}

/** The next stage start above the current level ("próxima etapa no nível N"). */
export function nextStageStart(stages, level, acts) {
  if (level == null) return null;
  let next = null;
  for (const s of stages) {
    if (s.skipped) continue;
    const start = stageStart(s, acts);
    if (start != null && start > level && (next == null || start < next)) next = start;
  }
  return next;
}

/** A level-up or area that moves the character forward into another stage (only then the notice shows). */
export function enteredStage(stages, from, to, acts) {
  const a = progressOf(from);
  const b = progressOf(to);
  if (a.level == null || b.level == null || b.level < a.level) return null;
  const before = currentStageIndex(stages, a, acts);
  const after = currentStageIndex(stages, b, acts);
  if (after === before || !reached(stages, after, b, acts)) return null;
  return (stageRank(stages, after, acts) ?? -Infinity) > (stageRank(stages, before, acts) ?? -Infinity) ? after : null;
}

// groups turned off in PoB are alternatives: they never count as gems that come in or leave
const usedGroups = (stage) => (stage?.groups ?? []).filter((g) => g.enabled !== false);

function supportsBySkill(stage) {
  const out = new Map();
  for (const g of usedGroups(stage)) {
    const sups = g.gems.filter((x) => x.support).map((x) => x.name);
    for (const s of g.gems.filter((x) => !x.support)) out.set(s.name, new Set([...(out.get(s.name) ?? []), ...sups]));
  }
  return out;
}

/** Per skill: new skills, and supports not linked to that skill before. New skills first. */
export function noticeGroups(prev, cur) {
  if (!prev) return [];
  const before = supportsBySkill(prev);
  const out = [];
  for (const [skill, sups] of supportsBySkill(cur)) {
    const had = before.get(skill);
    const supports = had ? [...sups].filter((n) => !had.has(n)) : [...sups];
    if (!had || supports.length) out.push({ skill, isNew: !had, supports });
  }
  return out.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.supports.length - a.supports.length);
}

/** Gems that appear or leave, and passive points added, from the previous stage. */
export function diffStages(prev, cur) {
  const names = (s) => new Set(usedGroups(s).flatMap((g) => g.gems.map((x) => x.name)));
  const a = names(prev);
  const b = names(cur);
  const prevNodes = new Set(prev?.tree?.nodes ?? []);
  return {
    addedGems: prev ? [...b].filter((n) => !a.has(n)) : [],
    removedGems: prev ? [...a].filter((n) => !b.has(n)) : [],
    addedNodes: prev?.tree && cur.tree ? cur.tree.nodes.filter((n) => !prevNodes.has(n)).length : 0,
  };
}

/** Items whose name or base differ from the previous stage's same slot. */
export function changedSlots(prev, cur) {
  if (!prev) return new Set();
  const was = new Map((prev.items ?? []).map((i) => [i.slot, i.name + '|' + i.base]));
  return new Set((cur.items ?? []).filter((i) => was.get(i.slot) !== i.name + '|' + i.base).map((i) => i.slot));
}

/** 0..1 between this stage's start and the next one; null when either is unknown. */
export function stageProgress(start, next, level) {
  if (start == null || next == null || level == null || next <= start) return null;
  return Math.max(0, Math.min(1, (level - start) / (next - start)));
}

/** Gem colour as PoB numbers it (1 red, 2 green, 3 blue). */
export const gemColor = (c) => ({ 1: 'red', 2: 'green', 3: 'blue' }[c] ?? 'white');

/** What the overlay card needs: the stages with their start levels, and which one is current. */
export function cardPayload(build, progress, acts) {
  if (!build?.stages?.length) return { build: null };
  const stages = build.stages;
  const p = progressOf(progress);
  return {
    build: { name: build.name, className: build.className, ascendancy: build.ascendancy },
    level: p.level ?? null,
    current: currentStageIndex(stages, p, acts),
    stages: stages.map((s, i) => {
      const prev = previousStage(stages, i);
      const d = diffStages(prev, s);
      return { title: s.title, start: stageStart(s, acts), skipped: !!s.skipped, groups: s.groups, items: s.items,
        points: s.tree?.nodes.length ?? null, asc: s.tree?.asc ?? 0, addedNodes: d.addedNodes, added: d.addedGems,
        removed: d.removedGems, changed: [...changedSlots(prev, s)] };
    }),
  };
}
