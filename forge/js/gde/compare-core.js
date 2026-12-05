// PoB2 item comparer ("Comparador PoB2"): the verdict and the score from 0 to 100 of an item for the open build.
// Ported from Guia do Exilado 0.7.0 (MIT: main/src/pob/pob-verdict.cjs and the row builders of pob-evaluator.cjs),
// which ported it from ExileLens (MIT, https://github.com/arewoz/ExileLens: items/primary_metric.py, metrics.py,
// resist_caps.py, consequences.py, requirement_gates.py, equipability.py, guardrails.py, value_profiles.py,
// item_impact.py, evaluation_outcome.py) with its BALANCED profile. Pure functions over the outputs the engine returns
// (app/engine/api.lua compare_item): tools/gde_compare_check.mjs.

/**
 * The player-facing verdict, ported from ExileLens (items/primary_metric.py, metrics.py, resist_caps.py,
 * consequences.py, requirement_gates.py, equipability.py, build_intel/thresholds.py, guardrails.py,
 * value_profiles.py, item_impact.py, evaluation_outcome.py) with its BALANCED profile.
 * Not ported: offense-coverage probes, native damage components, Stonefist and ailment breakdowns.
 */

const ELEMENTS = ['fire', 'cold', 'lightning', 'chaos'];
const ELEMENTAL = new Set(['fire', 'cold', 'lightning']);
const POB_ELEMENT = { fire: 'Fire', cold: 'Cold', lightning: 'Lightning', chaos: 'Chaos' };

const OFFENSE_EPS = 0.5;
const UNEXPLAINED_DELTA_RATIO = 0.05;
const MATERIAL_HIT_SHARE = 0.15;
const OFFENSE_NOISE_FLOOR_PCT = 1.0;
const SKILL_COLLAPSE = 1.0;
const AT_CAP_EPSILON = 0.05;
const RESOURCE_EPS = 0.01;
const ATTR_EPS = 0.05;

// value_profiles.py
const SCORE = { equivalent: 50, useful: 60, minorUpgrade: 53, minorDowngrade: 47, meaningfulDowngrade: 40 };
const WEIGHTS = { primary_offense: 0.35, ehp: 0.25, max_hit: 0.1, res_cap: 0.2, movement: 0.05, chaos_res: 0.05, res_flex: 0.05 };
const SCALES = { primary_offense: 12, ehp: 10, max_hit: 10, movement: 8, chaos_res: 25, res_flex: 12 };

// guardrails.py
const MINOR_UPGRADE_CEILING = 59.0;
const SIDEGRADE_CEILING = 52.9;
const CAP_LOSS_DOWNGRADE_CEILING = 47.0;
const NOT_VIABLE_CEILING = 25.0;
const LEGACY_MILD_DEFICIT_CEILING = 72.0;
const RES_MATERIAL_DEFICIT_POINTS = 5.0;
const GUARDRAILS = {
  BUILD_INVALID: { ceiling: 0, notViable: true },
  MAIN_SKILL_INVALID: { ceiling: 15, notViable: true },
  RESOURCE_FAILURE: { ceiling: NOT_VIABLE_CEILING, notViable: true },
  ATTRIBUTE_REQUIREMENT_LOST: { ceiling: NOT_VIABLE_CEILING, notViable: true },
  EQUIP_REQUIREMENT_NOT_MET: { ceiling: NOT_VIABLE_CEILING, notViable: true },
  RES_CAP_LOST: { ceiling: SIDEGRADE_CEILING, notViable: false },
  RES_DEFICIT_WORSENED_MATERIAL: { ceiling: MINOR_UPGRADE_CEILING, notViable: false },
  RES_DEFICIT_WORSENED: { ceiling: LEGACY_MILD_DEFICIT_CEILING, notViable: false },
  REQUIRED_DEFENCE_THRESHOLD: { ceiling: MINOR_UPGRADE_CEILING, notViable: false },
};

// item_impact.py
const IMPACT = { offense: 3, defense: 3, recovery: 3, recoveryPool: 0.5, movement: SCALES.movement };
const MIN_LIFE_POOL = 1.0;

/** Best first; the replacement slot shown first is the best of these. */
export const PUBLIC_VERDICT_ORDER = {
  MEANINGFUL_UPGRADE: 0,
  MINOR_UPGRADE: 1,
  SIDEGRADE: 2,
  UNCERTAIN: 3,
  MINOR_DOWNGRADE: 4,
  MEANINGFUL_DOWNGRADE: 5,
  NOT_VIABLE: 6,
  NOT_EVALUATED: 7,
};

function num(raw, field) {
  if (!raw || typeof raw !== 'object' || !(field in raw)) return null;
  const val = raw[field];
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const zero = (raw, field) => num(raw, field) ?? 0;
const clampUnit = (v) => Math.max(-1, Math.min(1, v));
const round1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- primary metric (primary_metric.py)

function offenseOutputs(metrics, prefix, hasFullSkills) {
  const m = (f) => zero(metrics, prefix + f);
  const ailments = { Ignite: m('IgniteDPS'), Poison: m('PoisonDPS'), Bleed: m('BleedDPS') };
  return {
    combined: m('CombinedDPS'),
    full: hasFullSkills ? m('FullDPS') : 0,
    hit: m('TotalDPS'),
    dot: m('TotalDot'),
    fullDot: hasFullSkills ? m('FullDotDPS') : 0,
    average: m('AverageDamage'),
    ailments,
    ailmentTotal: ailments.Ignite + ailments.Poison + ailments.Bleed,
  };
}

/** Which PoB output measures the build's main skill: { field, confidence: 'high'|'low', unresolved }. */
export function resolvePrimaryMetric(buildInfo, metrics) {
  const info = buildInfo || {};
  const id = info.main_skill_identity || {};
  const known = !!(id.skill_id || id.skill_name || info.main_skill);
  const owner = String(id.damage_owner || 'PLAYER');
  const prefix = owner === 'MINION' ? 'Minion.' : '';
  const fullSkills = Array.isArray(info.full_dps_skills) ? info.full_dps_skills.filter((s) => String(s).trim()) : [];
  const o = offenseOutputs(metrics, prefix, fullSkills.length > 0);
  const identified = known ? 'high' : 'low';
  const pick = (field, confidence, unresolved = false) => ({ field: prefix + field, confidence, unresolved });

  if (owner === 'PLAYER' && fullSkills.length && metrics && 'FullDPS' in metrics) return pick('FullDPS', identified);
  if (owner === 'MINION') return o.combined > 0 ? pick('CombinedDPS', identified) : pick('CombinedDPS', 'low', true);
  // An effect that deals no damage (an ammo load, for one): PoB's figure for it is not damage.
  if ((id.ammo_load_effect || id.damage_target === false) && (o.combined > 0 || o.hit > 0)) return pick('CombinedDPS', 'low', true);
  const nothing = [o.combined, o.full, o.hit, o.dot, o.fullDot, o.ailmentTotal].every((v) => v <= 0);
  if (metrics && nothing) return pick('CombinedDPS', 'low', true);
  const mainZero = ['CombinedDPS', 'TotalDPS', 'TotalDot', 'FullDotDPS'].every((f) => zero(metrics, f) <= OFFENSE_EPS);
  if (mainZero && o.full > OFFENSE_EPS && fullSkills.length >= 2) return pick('FullDPS', identified);
  return resolveByComposition(o, id, owner, known, identified, pick);
}

function resolveByComposition(o, id, owner, known, identified, pick) {
  // PoB's showAverage CombinedDPS is damage per hit, not per second.
  const differs = (a, b) => Math.abs(a - b) > Math.max(1e-6, b * 1e-6);
  if ((id.show_average || (o.combined > 0 && o.hit > 0 && differs(o.hit, o.combined))) && o.combined > 0 && !differs(o.combined, o.average)) {
    return pick('TotalDPS', identified);
  }
  if (o.ailmentTotal > 0 && o.dot > 0 && owner === 'PLAYER') return pick('CombinedDPS', 'low', true);
  if (o.ailmentTotal > 0 && owner === 'PLAYER') {
    const dominant = Object.keys(o.ailments).reduce((a, b) => (o.ailments[b] > o.ailments[a] ? b : a));
    if (id.stat_set_no_hit_damage && o.ailments[dominant] > OFFENSE_EPS) return pick(`${dominant}DPS`, identified);
    const materialHit = o.combined > 0 && o.hit >= o.combined * MATERIAL_HIT_SHARE;
    if (o.ailments[dominant] > o.hit && !materialHit) return pick(`${dominant}DPS`, identified);
    if (o.combined > 0) return pick('CombinedDPS', identified);
  }
  const dot = Math.max(o.dot, o.fullDot);
  const hit = o.hit > 0 ? o.hit : o.combined;
  const dotField = o.fullDot >= o.dot ? 'FullDotDPS' : 'TotalDot';
  const dotConfidence = dotField === 'FullDotDPS' ? 'low' : identified;
  if (dot > 0 && hit > 0 && dot >= hit * 0.6 && o.combined > 0 && dot >= o.combined * 0.45) return pick(dotField, dotConfidence);
  if (o.hit > 0 && dot < hit * 0.15) {
    const unexplained = o.combined - o.hit - o.dot - o.ailmentTotal;
    if (o.combined > o.hit && unexplained > Math.max(OFFENSE_EPS, o.hit * UNEXPLAINED_DELTA_RATIO)) return pick('CombinedDPS', 'low', true);
    return pick('TotalDPS', identified);
  }
  if (dot > 0 && hit <= 0) return pick(dotField, dotConfidence);
  if (known && (hit > 0 || dot > 0)) return pick('CombinedDPS', 'high');
  return pick('CombinedDPS', 'low');
}

// ---------------------------------------------------------------- metric profile (metrics.py)

function entry(cur, cand) {
  if (cur === null || cand === null) return { current: cur, candidate: cand, absolute_delta: null, percent_delta: null, missing: true };
  return { current: cur, candidate: cand, absolute_delta: cand - cur, percent_delta: cur !== 0 ? (cand / cur - 1) * 100 : null, missing: false };
}

function worstMaxHit(raw) {
  let worst = null;
  for (const f of ['PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken', 'ChaosMaximumHitTaken']) {
    const v = num(raw, f);
    if (v !== null && (worst === null || v < worst)) worst = v;
  }
  return worst;
}

function buildMetricProfile(cur, cand, primaryField) {
  const pair = (f) => entry(num(cur, f), num(cand, f));
  const profile = {
    primary_offense: pair(primaryField),
    ehp: pair('TotalEHP'),
    worst_max_hit: entry(worstMaxHit(cur), worstMaxHit(cand)),
    life: pair('Life'),
    energy_shield: pair('EnergyShield'),
    movement_speed: pair('MovementSpeedMod'),
    chaos_res: pair('ChaosResist'),
  };
  for (const el of ['fire', 'cold', 'lightning']) profile[`${el}_max_hit`] = pair(`${POB_ELEMENT[el]}MaximumHitTaken`);
  // offense_coverage.clamp_primary_offense_noise: under 1% counts as no change.
  const off = profile.primary_offense;
  off.kind = off.percent_delta !== null && Math.abs(off.percent_delta) < OFFENSE_NOISE_FLOOR_PCT ? 'MEASURED_ZERO' : 'MEASURED';
  return profile;
}

// ---------------------------------------------------------------- resistances (resist_caps.py)

function effectiveCap(raw, el) {
  const p = POB_ELEMENT[el];
  const explicit = num(raw, `${p}ResistMax`);
  if (explicit !== null && explicit > 0) return explicit;
  const resist = num(raw, `${p}Resist`);
  if (resist === null) return null;
  return resist + (num(raw, `${p}Missing`) || num(raw, `Missing${p}Resist`) || 0);
}

function overcapUtility(buffer) {
  const pts = Math.max(0, buffer || 0);
  return Math.min(pts, 20) * 0.2 + Math.min(Math.max(pts - 20, 0), 10) * 0.075 + Math.max(pts - 30, 0) * 0.01;
}

function resistBuffer(raw, el, value, cap) {
  const p = POB_ELEMENT[el];
  const over = num(raw, `${p}ResistOverCap`);
  let uncapped = num(raw, `${p}ResistTotal`);
  if (uncapped === null && value !== null) uncapped = value + (over ?? 0);
  const options = [];
  if (over !== null) options.push(over);
  if (uncapped !== null && cap !== null) options.push(uncapped - cap);
  return options.length ? Math.max(0, ...options) : null;
}

function resistState(cur, cand, capCur, capCand, overCur, overCand) {
  if (cur === null || cand === null || capCur === null || capCand === null) return 'UNKNOWN';
  const was = cur >= capCur - AT_CAP_EPSILON;
  const now = cand >= capCand - AT_CAP_EPSILON;
  if (was && now) return overCur - overCand > AT_CAP_EPSILON ? 'OVER_CAP_REDUCED_BUT_STILL_CAPPED' : 'CAPPED_STAYS_CAPPED';
  if (was) return 'CAP_LOST';
  if (now) return 'CAP_REACHED';
  if (cand > cur + AT_CAP_EPSILON) return 'BELOW_CAP_IMPROVED';
  if (cand < cur - AT_CAP_EPSILON) return 'BELOW_CAP_WORSENED';
  return 'BELOW_CAP_UNCHANGED';
}

function analyzeResistance(rawCur, rawCand, el) {
  const p = POB_ELEMENT[el];
  const cur = num(rawCur, `${p}Resist`);
  const cand = num(rawCand, `${p}Resist`);
  const capCur = effectiveCap(rawCur, el);
  const capCand = effectiveCap(rawCand, el);
  const bufCur = resistBuffer(rawCur, el, cur, capCur);
  const bufCand = resistBuffer(rawCand, el, cand, capCand);
  const deficit = (v, c) => (v === null || c === null ? null : Math.max(0, c - v));
  const baseDef = deficit(cur, capCur);
  const candDef = deficit(cand, capCand);
  return {
    element: el,
    cur,
    cand,
    cap: capCand ?? capCur,
    candidateDeficit: candDef,
    deficitDelta: baseDef !== null && candDef !== null ? candDef - baseDef : null,
    flex: bufCur !== null && bufCand !== null ? overcapUtility(bufCand) - overcapUtility(bufCur) : 0,
    state: resistState(cur, cand, capCur, capCand, num(rawCur, `${p}ResistOverCap`) || 0, num(rawCand, `${p}ResistOverCap`) || 0),
  };
}

function analyzeResistances(rawCur, rawCand) {
  const elements = {};
  for (const el of ELEMENTS) elements[el] = analyzeResistance(rawCur, rawCand, el);
  const list = Object.values(elements);
  const has = (state) => list.filter((r) => r.state === state).map((r) => r.element);
  return {
    elements,
    lost: has('CAP_LOST'),
    reached: has('CAP_REACHED'),
    worsened: has('BELOW_CAP_WORSENED'),
    flex: list.reduce((s, r) => s + r.flex, 0),
  };
}

// ---------------------------------------------------------------- warnings and hard constraints

function attributeWarnings(rawCur, rawCand) {
  const out = [];
  for (const [field, metric] of [['Str', 'strength'], ['Dex', 'dexterity'], ['Int', 'intelligence']]) {
    const required = (raw) => num(raw, `${field}Req`) ?? num(raw, `Required${field}`) ?? num(raw, `Req${field}`);
    const missing = (raw) => {
      const direct = num(raw, `Missing${field}`);
      if (direct !== null) return direct;
      const have = num(raw, field);
      const req = required(raw);
      return have !== null && req !== null ? Math.max(0, req - have) : null;
    };
    const missCur = missing(rawCur);
    const missCand = missing(rawCand);
    if (missCand === null) continue;
    if (missCand > ATTR_EPS && (missCur === null || missCand > missCur + ATTR_EPS)) {
      const values = { cand: num(rawCand, field) ?? 0, cap: required(rawCand) ?? required(rawCur) ?? 0 };
      out.push({ code: 'ATTRIBUTE_REQUIREMENT_LOST', severity: 'critical', metric, values });
    }
  }
  return out;
}

/** The candidate itself cannot be worn: its level or its own attribute requirements (equipability.py). */
function equipWarnings(item, rawCur, rawCand) {
  const failed = [];
  const level = num(item, 'level_req');
  const charLevel = num(rawCur, 'CharacterLevel');
  if (level !== null && charLevel !== null && level > charLevel) failed.push({ metric: 'level', need: level, have: charLevel });
  for (const [metric, key, field] of [['strength', 'req_str', 'Str'], ['dexterity', 'req_dex', 'Dex'], ['intelligence', 'req_int', 'Int']]) {
    const need = num(item, key);
    const have = num(rawCand, field);
    if (need !== null && need > 0 && have !== null && need > have) failed.push({ metric, need, have });
  }
  if (!failed.length) return [];
  const f = failed[0];
  return [{ code: 'EQUIP_REQUIREMENT_NOT_MET', severity: 'critical', metric: f.metric, values: { cand: f.have, cap: f.need } }];
}

function manaSustainLost(rawCur, rawCand) {
  const cost = [num(rawCur, 'ManaPerSecondCost'), num(rawCand, 'ManaPerSecondCost')];
  const regen = [num(rawCur, 'ManaRegenRecovery'), num(rawCand, 'ManaRegenRecovery')];
  if ([...cost, ...regen].some((v) => v === null)) return null;
  const lost = cost[0] <= regen[0] + RESOURCE_EPS && cost[1] > regen[1] + RESOURCE_EPS;
  return lost ? { cand: cost[1], cap: regen[1] } : null;
}

/** consequences.build_warnings + build_intel thresholds: the codes the guardrails read. */
function buildWarnings(profile, resist, rawCur, rawCand, item) {
  const warnings = [];
  const off = profile.primary_offense;
  if (off.current !== null && off.candidate !== null && off.current > SKILL_COLLAPSE && off.candidate <= SKILL_COLLAPSE) {
    warnings.push({ code: 'MAIN_SKILL_INVALID', severity: 'critical', metric: 'primary_offense' });
  }
  for (const r of Object.values(resist.elements)) {
    const values = { cur: r.cur, cand: r.cand, cap: r.cap };
    if (r.state === 'CAP_LOST') warnings.push({ code: 'RES_CAP_LOST', severity: 'critical', metric: `${r.element}_res`, values });
    else if (r.state === 'BELOW_CAP_WORSENED') warnings.push({ code: 'RES_DEFICIT_WORSENED', severity: 'high', metric: `${r.element}_res`, values });
  }
  const hit = profile.worst_max_hit;
  if (hit.absolute_delta !== null && hit.absolute_delta < 0 && Math.abs(hit.percent_delta ?? 0) >= 0.5) {
    warnings.push({ code: 'MAX_HIT_DOWN', hidden: true });
  }
  const mana = manaSustainLost(rawCur, rawCand);
  if (mana) warnings.push({ code: 'RESOURCE_FAILURE', severity: 'critical', metric: 'mana', values: mana });
  warnings.push(...attributeWarnings(rawCur, rawCand), ...equipWarnings(item, rawCur, rawCand));
  const floor = num(rawCur, 'RequiredEHP') ?? num(rawCand, 'RequiredEHP');
  const ehp = profile.ehp;
  if (floor !== null && ehp.current !== null && ehp.candidate !== null && ehp.candidate < floor - 0.5 && floor - 0.5 <= ehp.current) {
    warnings.push({ code: 'REQUIRED_DEFENCE_THRESHOLD', hidden: true });
  }
  return warnings;
}

// ---------------------------------------------------------------- guardrails (guardrails.py)

function evaluateGuardrails(codes, resist, profile) {
  const applied = [];
  const add = (code, ceiling = GUARDRAILS[code].ceiling) => applied.push({ code, ceiling, notViable: GUARDRAILS[code].notViable });
  for (const code of ['BUILD_INVALID', 'MAIN_SKILL_INVALID', 'EQUIP_REQUIREMENT_NOT_MET', 'ATTRIBUTE_REQUIREMENT_LOST', 'RESOURCE_FAILURE']) {
    if (codes.has(code)) add(code);
  }
  if (codes.has('RES_CAP_LOST')) {
    const maxHitLost = codes.has('MAX_HIT_DOWN') || resist.lost.some((el) => (profile[`${el}_max_hit`]?.absolute_delta ?? 0) < -0.5);
    add('RES_CAP_LOST', maxHitLost ? CAP_LOSS_DOWNGRADE_CEILING : SIDEGRADE_CEILING);
  }
  if (codes.has('RES_DEFICIT_WORSENED')) {
    const material = resist.worsened.some((el) => ELEMENTAL.has(el) && (resist.elements[el].candidateDeficit ?? 0) >= RES_MATERIAL_DEFICIT_POINTS);
    add(material ? 'RES_DEFICIT_WORSENED_MATERIAL' : 'RES_DEFICIT_WORSENED');
  }
  if (codes.has('REQUIRED_DEFENCE_THRESHOLD')) add('REQUIRED_DEFENCE_THRESHOLD');
  return applied.sort((a, b) => a.ceiling - b.ceiling);
}

const applyCeilings = (score, guardrails) => round1(guardrails.reduce((s, g) => Math.min(s, g.ceiling), score));

// ---------------------------------------------------------------- score (value_profiles.py, BALANCED)

const pctOf = (m) => (!m || m.missing || m.percent_delta === null ? 0 : m.percent_delta);

/** Movement speed comes as a multiplier (1.1 = +10%): its change is read in points. */
function movementPct(m) {
  if (!m || m.current === null || m.candidate === null) return 0;
  if (m.current > 0 && m.current <= 8 && m.candidate > 0 && m.candidate <= 8) return (m.candidate - m.current) * 100;
  return pctOf(m);
}

function resCapPart(resist) {
  if (resist.lost.length) return -1;
  if (resist.worsened.length) {
    let worstDelta = 0;
    let worstAbs = 0;
    for (const el of resist.worsened) {
      worstDelta = Math.max(worstDelta, Math.abs(resist.elements[el].deficitDelta ?? 0));
      worstAbs = Math.max(worstAbs, Math.abs(resist.elements[el].candidateDeficit ?? 0));
    }
    return -0.35 - 0.45 * Math.min(1, worstDelta / 15 + Math.min(1, worstAbs / 75) * 0.45);
  }
  return resist.reached.length ? 0.85 : 0;
}

function scoreProfile(profile, resist) {
  const off = profile.primary_offense;
  const unit = (v, key) => clampUnit(v / SCALES[key]);
  const parts = [
    WEIGHTS.primary_offense * unit(off.kind === 'MEASURED' ? pctOf(off) : 0, 'primary_offense'),
    WEIGHTS.ehp * unit(pctOf(profile.ehp), 'ehp'),
    WEIGHTS.max_hit * unit(pctOf(profile.worst_max_hit), 'max_hit'),
    WEIGHTS.res_cap * resCapPart(resist),
    WEIGHTS.res_flex * unit(resist.flex, 'res_flex'),
    WEIGHTS.movement * unit(movementPct(profile.movement_speed), 'movement'),
    WEIGHTS.chaos_res * unit(profile.chaos_res.absolute_delta ?? 0, 'chaos_res'),
  ];
  const weighted = parts.reduce((s, v) => s + v, 0);
  return round1(SCORE.equivalent + round1(50 * clampUnit(weighted * 1.35)));
}

// ---------------------------------------------------------------- material conflict (item_impact.py)

function isMaterial(m, sign, threshold, gate) {
  const pct = m.percent_delta;
  if (pct === null || pct === undefined) return !!(m.fromZero && gate && gate(m) && Math.sign(m.absolute_delta) === sign);
  if (sign * pct < threshold) return false;
  return !gate || gate(m);
}

function axis(metrics, threshold, gate) {
  const measured = metrics.filter((m) => m && !m.missing && m.current !== null && m.candidate !== null);
  return {
    measured: measured.length > 0,
    up: measured.some((m) => isMaterial(m, 1, threshold, gate)),
    down: measured.some((m) => isMaterial(m, -1, threshold, gate)),
  };
}

function recoveryMetric(rawCur, rawCand, key, poolKey, candidatePool) {
  const m = entry(num(rawCur, key), num(rawCand, key));
  let pool = num(rawCur, poolKey);
  if (candidatePool && (pool === null || pool <= MIN_LIFE_POOL)) pool = num(rawCand, poolKey);
  if (m.absolute_delta === null || pool === null || pool <= MIN_LIFE_POOL) return m;
  return { ...m, poolPct: (Math.abs(m.absolute_delta) * 100) / pool, fromZero: m.current === 0 && m.absolute_delta !== 0 };
}

function utilityAxis(profile, resist) {
  const move = profile.movement_speed;
  const moveMetric = move.missing ? move : { ...move, percent_delta: movementPct(move) };
  const utility = axis([moveMetric], IMPACT.movement);
  const states = Object.values(resist.elements);
  if (states.some((r) => r.state === 'UNKNOWN')) return utility;
  const big = (r) => Math.abs(r.deficitDelta ?? 0) >= RES_MATERIAL_DEFICIT_POINTS;
  for (const r of states) {
    if (r.state === 'CAP_REACHED' || (r.state === 'BELOW_CAP_IMPROVED' && big(r))) utility.up = true;
    if (r.state === 'CAP_LOST' || (r.state === 'BELOW_CAP_WORSENED' && big(r))) utility.down = true;
  }
  utility.measured = true;
  return utility;
}

/** A real gain on one axis and a real loss on another (offense, defence, recovery, utility). */
function materialConflict(profile, resist, rawCur, rawCand) {
  const off = profile.primary_offense;
  const offense = off.kind === 'MEASURED' ? off : { ...off, percent_delta: 0 };
  const core = [axis([offense], IMPACT.offense), axis([profile.ehp, profile.worst_max_hit], IMPACT.defense)];
  const gate = (m) => m.poolPct !== undefined && m.poolPct >= IMPACT.recoveryPool;
  const recovery = axis(
    [recoveryMetric(rawCur, rawCand, 'LifeRegenRecovery', 'Life', false), recoveryMetric(rawCur, rawCand, 'EnergyShieldRegenRecovery', 'EnergyShield', true)],
    IMPACT.recovery,
    gate,
  );
  if (recovery.measured) core.push(recovery);
  const utility = utilityAxis(profile, resist);
  if (utility.measured) core.push(utility);
  return core.some((a) => a.up) && core.some((a) => a.down);
}

// ---------------------------------------------------------------- verdict (evaluation_outcome.py)

function bandOf(score) {
  if (score >= SCORE.useful) return 'MEANINGFUL_UPGRADE';
  if (score >= SCORE.minorUpgrade) return 'MINOR_UPGRADE';
  if (score > SCORE.minorDowngrade) return 'SIDEGRADE';
  if (score > SCORE.meaningfulDowngrade) return 'MINOR_DOWNGRADE';
  return 'MEANINGFUL_DOWNGRADE';
}

/** assess_quality's PARTIAL cases that this port can see. */
function isPartial(profile, primary, rawCur, rawCand) {
  if (primary.unresolved || primary.confidence === 'low' || profile.primary_offense.missing) return true;
  if (profile.ehp.missing || profile.worst_max_hit.missing) return true;
  const totems = [num(rawCur, 'GroupTotemLimit'), num(rawCand, 'GroupTotemLimit')];
  return totems[0] !== null && totems[1] !== null && totems[0] !== totems[1];
}

function decideVerdict(rawScore, guardrails, partial, conflict) {
  const final = applyCeilings(rawScore, guardrails);
  if (guardrails.some((g) => g.notViable)) return { verdict: 'NOT_VIABLE', score: final };
  if (partial) return { verdict: 'UNCERTAIN', score: final };
  if (conflict && !guardrails.length) {
    // A real gain and a real loss only hold an upgrade back; a downgrade stays a downgrade.
    if (final >= SCORE.useful) {
      const capped = Math.min(final, MINOR_UPGRADE_CEILING);
      return { verdict: bandOf(capped), score: capped };
    }
    if (final > SCORE.minorDowngrade) return { verdict: 'SIDEGRADE', score: SCORE.equivalent };
  }
  return { verdict: bandOf(final), score: final };
}

/**
 * ExileLens's judgement of one slot: verdict, 0-100 score (50 = same as equipped), the damage field used,
 * and the warnings the player is shown (guardrail-only codes stay internal).
 */
export function judgeSlot({ buildInfo, baselineRaw, candidateRaw, item }) {
  const primary = resolvePrimaryMetric(buildInfo, baselineRaw);
  const profile = buildMetricProfile(baselineRaw, candidateRaw, primary.field);
  const resist = analyzeResistances(baselineRaw, candidateRaw);
  const warnings = buildWarnings(profile, resist, baselineRaw, candidateRaw, item);
  const guardrails = evaluateGuardrails(new Set(warnings.map((w) => w.code)), resist, profile);
  const rawScore = scoreProfile(profile, resist);
  const partial = isPartial(profile, primary, baselineRaw, candidateRaw);
  const conflict = materialConflict(profile, resist, baselineRaw, candidateRaw);
  const { verdict, score } = decideVerdict(rawScore, guardrails, partial, conflict);
  return {
    verdict,
    score,
    rawScore,
    primaryField: primary.field,
    offenseNoise: profile.primary_offense.kind === 'MEASURED_ZERO',
    conflict,
    warnings: warnings.filter((w) => !w.hidden),
    resists: Object.values(resist.elements).map((r) => ({ key: r.element, cur: r.cur, cand: r.cand, cap: r.cap, state: r.state })),
  };
}

const DIRECTION_EPS = 1e-9;
const ELEMENT_TO_POB = POB_ELEMENT;

/** One before → after row; `direction` says whether the change is good (lowerIsBetter flips it). */
function makeDeltaRow({ key, label, cur, cand, isPercentPoint = false, capState = null, lowerIsBetter = false }) {
  if (cur === null || cand === null) return null;
  const absDelta = cand - cur;
  let direction = 'neutral';
  if (Math.abs(absDelta) >= DIRECTION_EPS) direction = absDelta > 0 !== lowerIsBetter ? 'positive' : 'negative';
  return {
    key,
    label,
    absolute_delta: absDelta,
    percent_delta: !isPercentPoint && Math.abs(cur) > DIRECTION_EPS ? (absDelta / cur) * 100 : null,
    cur,
    cand,
    direction,
    cap_state: capState,
  };
}

// Rows always listed when PoB reports them, then the ones shown only when they move by a visible amount.
const CORE_ROWS = [
  ['life', 'Life', 'Life', false],
  ['energy_shield', 'Energy Shield', 'EnergyShield', false],
  ['spirit', 'Unreserved Spirit', 'SpiritUnreserved', false],
  ['mana', 'Mana', 'Mana', false],
  ['armour', 'Armour', 'Armour', false],
  ['evasion', 'Evasion', 'Evasion', false],
  ['movement_speed', 'Move Speed', 'MovementSpeedMod', true],
];
const DETAIL_ROWS = [
  { key: 'speed', label: 'Speed', field: 'Speed', minPct: 0.5 },
  { key: 'crit_chance', label: 'Crit Chance', field: 'CritChance', isPct: true, minAbs: 0.1 },
  // PoB keeps the crit bonus as a multiplier (2.5 = 250%).
  { key: 'crit_multi', label: 'Crit Bonus', field: 'CritMultiplier', isPct: true, scale: 100, minAbs: 1 },
  { key: 'block', label: 'Block Chance', field: 'BlockChance', isPct: true, minAbs: 0.5 },
  { key: 'mana_cost', label: 'Mana Cost', field: 'ManaCost', minPct: 0.5, lowerIsBetter: true },
];

/** Damage (the field the verdict used), effective HP and max hit. */
function headlineRows(baselineRaw, candidateRaw, primaryField) {
  const rows = [];
  const curDps = num(baselineRaw, primaryField);
  const dpsRow = makeDeltaRow({ key: 'primary_offense', label: 'Damage (DPS)', cur: curDps, cand: num(candidateRaw, primaryField) });
  if (dpsRow && (Math.abs(dpsRow.absolute_delta) > DIRECTION_EPS || curDps)) rows.push(dpsRow);
  const curEhp = num(baselineRaw, 'TotalEHP');
  const ehpRow = makeDeltaRow({ key: 'ehp', label: 'Effective HP', cur: curEhp, cand: num(candidateRaw, 'TotalEHP') });
  if (ehpRow && (Math.abs(ehpRow.absolute_delta) > DIRECTION_EPS || curEhp)) rows.push(ehpRow);
  const maxHitRow = makeDeltaRow({ key: 'worst_max_hit', label: 'Max Hit', cur: worstMaxHit(baselineRaw), cand: worstMaxHit(candidateRaw) });
  if (maxHitRow && Math.abs(maxHitRow.absolute_delta) >= 1) rows.push(maxHitRow);
  return { rows, dpsRow, ehpRow };
}

function statRows(baselineRaw, candidateRaw) {
  const rows = [];
  for (const [key, label, field, isPct] of CORE_ROWS) {
    const r = makeDeltaRow({ key, label, cur: num(baselineRaw, field), cand: num(candidateRaw, field), isPercentPoint: isPct });
    if (r && Math.abs(r.absolute_delta) >= (isPct ? 0.5 : 1)) rows.push(r);
  }
  for (const spec of DETAIL_ROWS) {
    const scaled = (v) => (v === null ? null : v * (spec.scale ?? 1));
    const r = makeDeltaRow({
      key: spec.key,
      label: spec.label,
      cur: scaled(num(baselineRaw, spec.field)),
      cand: scaled(num(candidateRaw, spec.field)),
      isPercentPoint: !!spec.isPct,
      lowerIsBetter: !!spec.lowerIsBetter,
    });
    if (!r) continue;
    const visible = spec.isPct ? Math.abs(r.absolute_delta) >= spec.minAbs : r.percent_delta !== null && Math.abs(r.percent_delta) >= spec.minPct;
    if (visible) rows.push(r);
  }
  return rows;
}

/** Resistance rows that moved or crossed the cap, with the verdict's own cap states. */
function resistRows(resists) {
  const rows = [];
  for (const r of resists) {
    const row = makeDeltaRow({ key: `${r.key}_res`, label: `${ELEMENT_TO_POB[r.key]} Res`, cur: r.cur, cand: r.cand, isPercentPoint: true, capState: r.state });
    if (row && (Math.abs(row.absolute_delta) >= 0.5 || r.state === 'CAP_LOST' || r.state === 'CAP_REACHED')) rows.push(row);
  }
  return rows;
}

/**
 * One compared slot -> the card: verdict, score, rows (damage, EHP, max hit, stats, resistances) and warnings.
 * slot: { slot, label, equipped: { name, base } | null, baseline, candidate }; item: the compared item's summary.
 */
export function evaluateSlot({ buildInfo, item, slot }) {
  const judged = judgeSlot({ buildInfo, baselineRaw: slot.baseline, candidateRaw: slot.candidate, item });
  const head = headlineRows(slot.baseline, slot.candidate, judged.primaryField);
  const resists = judged.resists.filter((r) => r.cur !== null && r.cand !== null);
  return {
    slot: slot.slot, label: slot.label, equipped: slot.equipped ?? null,
    verdict: judged.verdict, score: judged.score, primaryField: judged.primaryField, warnings: judged.warnings, resists,
    rows: [...head.rows, ...statRows(slot.baseline, slot.candidate), ...resistRows(resists)],
    // ExileLens ranking: verdict first, then the score, then the raw gain
    rank: [PUBLIC_VERDICT_ORDER[judged.verdict] ?? 99, -judged.score, -((head.dpsRow?.absolute_delta ?? 0) + (head.ehpRow?.absolute_delta ?? 0) * 0.001)],
  };
}

function compareRankKeys(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Every slot of a compare_item answer, best first (the first one is the recommendation). */
export function evaluateAll(res) {
  const out = (res?.slots ?? []).map((slot) => (slot.error ? { slot: slot.slot, label: slot.label, equipped: slot.equipped ?? null, verdict: 'NOT_EVALUATED', score: null, rows: [], resists: [], warnings: [], error: slot.error, rank: [Infinity] }
    : evaluateSlot({ buildInfo: res.build, item: res.item, slot })));
  return out.sort((a, b) => compareRankKeys(a.rank, b.rank));
}

// ---------------------------------------------------------------- player-facing text and layout
// Ported from Guia do Exilado 0.7.0 (MIT: renderer/src/web/compare/compare-text.ts and compare-view.ts).
// `t(key, params)` is the app's translator; `locale` the number format.

const ROW_KEYS = new Set(['primary_offense', 'ehp', 'worst_max_hit', 'life', 'energy_shield', 'spirit', 'mana', 'armour', 'evasion', 'movement_speed', 'fire_res', 'cold_res', 'lightning_res', 'chaos_res', 'speed', 'crit_chance', 'crit_multi', 'block', 'mana_cost']);
const SLOT_KEYS = { 'Weapon 1': 'weapon1', 'Weapon 2': 'weapon2', 'Weapon 1 Swap': 'weapon1Swap', 'Weapon 2 Swap': 'weapon2Swap', Helmet: 'helmet', 'Body Armour': 'body', Gloves: 'gloves', Boots: 'boots', Amulet: 'amulet', 'Ring 1': 'ring1', 'Ring 2': 'ring2', 'Ring 3': 'ring3', Belt: 'belt' };

export const rowLabel = (t, row) => (ROW_KEYS.has(row.key) ? t('compare.row.' + row.key) : row.label);

export function slotLabel(t, label) {
  const key = SLOT_KEYS[label];
  if (key) return t('compare.slot.' + key);
  const socket = /^Socket (\d+)$/.exec(label);
  if (socket) return t('compare.slot.socket', { n: socket[1] });
  return label;
}

function compact(n, locale) {
  const abs = Math.abs(n);
  if (abs < 100 && !Number.isInteger(n)) return n.toLocaleString(locale, { maximumFractionDigits: abs < 10 ? 2 : 1 });
  if (abs < 10_000) return Math.round(n).toLocaleString(locale);
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 3 }).format(n);
}
const signed = (text, n) => (n > 0 ? '+' + text : n < 0 ? '−' + text : text);
const POINT_KEYS = new Set(['movement_speed', 'crit_chance', 'crit_multi', 'block']);
const isPoints = (row) => row.key.endsWith('_res') || POINT_KEYS.has(row.key);

/** Main value of a row: the percent change, or points for resistances, movement, crit and block. */
export function rowDelta(row, locale) {
  const abs = row.absolute_delta ?? 0;
  if (isPoints(row)) return signed(`${compact(Math.abs(abs), locale)}%`, abs);
  const pct = row.percent_delta;
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return signed(compact(Math.abs(abs), locale), abs);
  return signed(`${Math.abs(pct).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`, pct);
}

export function rowValues(row, locale) {
  if (row.cur === undefined || row.cand === undefined) return { cur: '', cand: '' };
  const unit = isPoints(row) ? '%' : '';
  return { cur: compact(row.cur, locale) + unit, cand: compact(row.cand, locale) + unit };
}

export function warningText(t, w) {
  const v = w.values ?? {};
  const round = (n) => String(Math.round(n ?? 0));
  if ((w.code === 'RES_CAP_LOST' || w.code === 'RES_DEFICIT_WORSENED') && w.metric) return t('compare.warn.' + w.code, { res: t('compare.row.' + w.metric), cur: round(v.cur), cand: round(v.cand), cap: round(v.cap) });
  if (w.code === 'RESOURCE_FAILURE') return t('compare.warn.RESOURCE_FAILURE', { cand: round(v.cand), cap: round(v.cap) });
  if (w.code === 'MAIN_SKILL_INVALID') return t('compare.warn.MAIN_SKILL_INVALID');
  if (w.code === 'ATTRIBUTE_REQUIREMENT_LOST' || w.code === 'EQUIP_REQUIREMENT_NOT_MET') {
    const params = { cand: round(v.cand), cap: round(v.cap) };
    if (w.metric === 'level') return t('compare.warn.EQUIP_LEVEL', params);
    return t('compare.warn.' + w.code, { ...params, attr: t('compare.attr.' + w.metric) });
  }
  return w.text || w.detail || '';
}

/** "Name, Base" -> "Name"; any other name is kept as is. */
export const stripBase = (name, base) => (base && name.endsWith(', ' + base) ? name.slice(0, -(base.length + 2)) : name);

/** Rare and unique names come as "Name, Base": the name alone when the base is shown below it. */
export function itemTitle(item) {
  const name = item?.name || '';
  const base = item?.base || '';
  if (base && name.endsWith(', ' + base)) return { name: stripBase(name, base), base };
  if (base && name === base) return { name, base: '' };
  return { name, base };
}

const OFFENSE = new Set(['primary_offense', 'speed', 'crit_chance', 'crit_multi', 'mana_cost']);
const UTILITY = new Set(['spirit', 'mana', 'movement_speed']);
export const GROUP_ORDER = ['offense', 'defense', 'utility'];
export const rowGroup = (key) => (OFFENSE.has(key) ? 'offense' : UTILITY.has(key) ? 'utility' : 'defense');

// what matters most for each kind of item ('res' = any resistance), in priority order
const SLOT_PRIORITY = [
  [/^Weapon/, ['primary_offense', 'crit_chance', 'speed', 'mana_cost', 'block', 'ehp']],
  [/^Body Armour/, ['ehp', 'worst_max_hit', 'life', 'energy_shield', 'armour', 'evasion']],
  [/^Helmet/, ['ehp', 'life', 'energy_shield', 'res', 'worst_max_hit']],
  [/^Gloves/, ['primary_offense', 'speed', 'ehp', 'res']],
  [/^Boots/, ['movement_speed', 'ehp', 'res']],
  [/^(Amulet|Ring)/, ['primary_offense', 'res', 'spirit', 'mana', 'ehp']],
  [/^Belt/, ['life', 'res', 'ehp']],
];
const DEFAULT_PRIORITY = ['primary_offense', 'ehp', 'res'];
const ALWAYS = ['primary_offense', 'ehp'];
const COMPACT_ROWS = 3;

/** A resistance worth flagging: elemental below its cap, chaos only when negative. */
export const isResLow = (key, value, cap = 75) => (key === 'chaos' ? value < 0 : value < cap - 0.5);

export function isChanged(row) {
  if (row.cap_state === 'CAP_LOST' || row.cap_state === 'CAP_REACHED') return true;
  if (row.percent_delta !== null && row.percent_delta !== undefined && Number.isFinite(row.percent_delta)) return Math.abs(row.percent_delta) >= 0.05;
  return Math.abs(row.absolute_delta ?? 0) >= 0.5;
}

/** The few rows shown before "full comparison": what matters for this slot, changed first. */
export function compactRows(rows, slot) {
  const priority = SLOT_PRIORITY.find(([re]) => re.test(slot))?.[1] ?? DEFAULT_PRIORITY;
  const keys = [...priority, ...ALWAYS].flatMap((k) => (k === 'res' ? ['fire_res', 'cold_res', 'lightning_res', 'chaos_res'] : [k]));
  const picked = [];
  for (const key of keys) {
    const row = rows.find((r) => r.key === key);
    if (!row || picked.includes(row)) continue;
    if (isChanged(row) || ALWAYS.includes(key)) picked.push(row);
    if (picked.length >= COMPACT_ROWS) break;
  }
  return picked;
}

/** The change shown big next to the verdict: damage when it really moved, otherwise effective HP. */
export function headlineRow(rows) {
  const dps = rows.find((r) => r.key === 'primary_offense') ?? null;
  const ehp = rows.find((r) => r.key === 'ehp') ?? null;
  if (dps && Math.abs(dps.percent_delta ?? 0) >= OFFENSE_NOISE_FLOOR_PCT) return dps;
  if (ehp && isChanged(ehp)) return ehp;
  return dps ?? ehp;
}

export function rowTone(row) {
  if (row.cap_state === 'CAP_LOST' || row.cap_state === 'BELOW_CAP_WORSENED') return 'neg';
  if (!isChanged(row)) return 'neu';
  return row.direction === 'positive' ? 'pos' : row.direction === 'negative' ? 'neg' : 'neu';
}

/** One plain sentence: "Loses damage and evasion, but gains energy shield." */
export function summaryText(t, rows) {
  const meaningful = rows.filter((r) => isChanged(r) && r.key !== 'worst_max_hit');
  const noun = (r) => t('compare.noun.' + r.key);
  const join = (list) => (list.length <= 1 ? list[0] ?? '' : list.slice(0, -1).join(', ') + t('compare.sum.and') + list[list.length - 1]);
  const gain = join([...new Set(meaningful.filter((r) => rowTone(r) === 'pos').map(noun))].slice(0, 3));
  const lose = join([...new Set(meaningful.filter((r) => rowTone(r) === 'neg').map(noun))].slice(0, 3));
  if (gain && lose) return t('compare.sum.both', { gain, lose });
  if (gain) return t('compare.sum.gain', { gain });
  if (lose) return t('compare.sum.lose', { lose });
  return '';
}

/** ExileLens's public verdicts and their colours. */
export const VERDICT_TONE = { MEANINGFUL_UPGRADE: 'good', MINOR_UPGRADE: 'good', SIDEGRADE: 'mid', UNCERTAIN: 'mid', NOT_EVALUATED: 'mid', MINOR_DOWNGRADE: 'bad', MEANINGFUL_DOWNGRADE: 'bad', NOT_VIABLE: 'bad' };

/** Engine error ("COMPARE:<code>" or any text) -> i18n code shown to the player. */
export function errorCode(e) {
  const m = /COMPARE:([A-Z_]+)/.exec(String(e?.message ?? e ?? ''));
  return m ? m[1] : 'generic';
}
