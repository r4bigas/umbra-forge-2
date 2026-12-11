// Loot filter editing without DOM or files (Filtro tab), ported from Guia do Exilado 0.8.0 (MIT:
// main/src/lootfilter/filter-parser.cjs, filter-intents.cjs, filter-view.cjs, filter-paths.cjs readHeader and
// lootfilter-ipc.cjs intentKey / edit). The parts below the "GdE" sections are kept as in GdE so later releases diff.
// Changes are "intents" tied to `$type/$tier` tags, replayed on every new version of the online filter; the online
// filter itself is never changed (native/lootfilter.rs writes only the app's own copy). Tested by tools/gde_lootfilter_check.mjs.

// ---------------------------------------------------------------- GdE filter-parser.cjs
// Every line keeps its own text and line ending, so an unedited filter round-trips byte for byte (even mixed CRLF/LF).
// Generated filters tag blocks as `Show # $type->currency $tier->t1`; switched-off blocks have every line commented out.

const ACTION_KEYS = new Set([
  'SetTextColor',
  'SetBorderColor',
  'SetBackgroundColor',
  'SetFontSize',
  'PlayAlertSound',
  'PlayAlertSoundPositional',
  'CustomAlertSound',
  'CustomAlertSoundOptional',
  'PlayEffect',
  'MinimapIcon',
  'DisableDropSound',
  'EnableDropSound',
  'DisableDropSoundIfAlertSound',
  'EnableDropSoundIfAlertSound',
]);

// A switched-off block is only switched on when all its lines use these.
const KNOWN_KEYS = new Set([
  ...ACTION_KEYS,
  'Continue',
  'AlwaysShow',
  'AreaLevel',
  'ItemLevel',
  'DropLevel',
  'Quality',
  'Rarity',
  'Class',
  'BaseType',
  'Sockets',
  'SocketGroup',
  'Height',
  'Width',
  'StackSize',
  'GemLevel',
  'Identified',
  'Corrupted',
  'Mirrored',
  'Fractured',
  'Synthesised',
  'AnyEnchantment',
  'HasEnchantment',
  'HasExplicitMod',
  'HasImplicitMod',
  'BaseArmour',
  'BaseEvasion',
  'BaseEnergyShield',
  'BaseWard',
  'WaystoneTier',
  'MapTier',
  'UnidentifiedItemTier',
  'TwiceCorrupted',
  'IsVaalUnique',
  'HasVaalUniqueMod',
  'CorruptedMods',
  'EnchantmentPassiveNum',
]);

const OPERATOR_RE = /^(==|!=|<=|>=|<|>|=|!)(?=\s|$)/;
const HEADER_RE = /^([ \t]*)(#?)(Show|Hide|Minimal)(?=\s|#|$)/;
const LINE_PREFIX_RE = /^(#?[ \t]*)/;

function splitLines(text) {
  const lines = [];
  let start = 0;
  while (start < text.length) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      lines.push(Object.freeze({ text: text.slice(start), eol: '' }));
      break;
    }
    const cr = nl > start && text[nl - 1] === '\r';
    lines.push(Object.freeze({ text: text.slice(start, cr ? nl - 1 : nl), eol: cr ? '\r\n' : '\n' }));
    start = nl + 1;
  }
  return lines;
}

function headerOf(text) {
  const m = HEADER_RE.exec(text);
  if (!m) return null;
  return { enabled: m[2] === '', visibility: m[3], rest: text.slice(m[0].length) };
}

function isBodyLine(text, enabled) {
  if (!text.trim() || headerOf(text)) return false;
  // Free comments also start with `# `, but generated filters always leave a blank line after a block.
  if (!enabled) return /^#[ \t]/.test(text);
  return !text.startsWith('#');
}

// Values end at an unquoted `#` (trailing comment).
function tokenize(rest) {
  const values = [];
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === ' ' || ch === '\t') {
      i++;
    } else if (ch === '#') {
      return { values, trail: rest.slice(i) };
    } else if (ch === '"') {
      const end = rest.indexOf('"', i + 1);
      values.push(end === -1 ? rest.slice(i + 1) : rest.slice(i + 1, end));
      i = end === -1 ? rest.length : end + 1;
    } else {
      let end = i;
      while (end < rest.length && !/[\s#"]/.test(rest[end])) end++;
      values.push(rest.slice(i, end));
      i = end;
    }
  }
  return { values, trail: '' };
}

function parseBodyLine(text, enabled) {
  const body = (enabled ? text : text.replace(/^#/, '')).trim();
  const keyMatch = /^([A-Za-z]+)(?=\s|$)/.exec(body);
  if (!keyMatch) return null;
  let rest = body.slice(keyMatch[0].length).trim();
  const opMatch = OPERATOR_RE.exec(rest);
  const op = opMatch ? opMatch[1] : '';
  if (opMatch) rest = rest.slice(opMatch[0].length);
  const { values, trail } = tokenize(rest);
  return { key: keyMatch[1], op, values, trail };
}

function parseTag(comment) {
  const type = /\$type->(\S+)/.exec(comment);
  const tier = /\$tier->(\S+)/.exec(comment);
  return type && tier ? Object.freeze({ type: type[1], tier: tier[1] }) : null;
}

// `fragile`: never edited (filter lines after its end, or a tag shared with another block).
function makeBlock(lines, fragile = false) {
  const head = headerOf(lines[0].text);
  const conditions = [];
  const actions = [];
  let hasContinue = false;
  for (let i = 1; i < lines.length; i++) {
    const parsed = parseBodyLine(lines[i].text, head.enabled);
    if (!parsed) continue;
    if (parsed.key === 'Continue') hasContinue = true;
    else if (ACTION_KEYS.has(parsed.key)) actions.push({ key: parsed.key, values: parsed.values, line: i });
    else conditions.push({ key: parsed.key, op: parsed.op, values: parsed.values, line: i });
  }
  return Object.freeze({
    kind: 'block',
    lines: Object.freeze(lines.slice()),
    enabled: head.enabled,
    visibility: head.visibility,
    tag: parseTag(head.rest),
    conditions: Object.freeze(conditions),
    actions: Object.freeze(actions),
    hasContinue,
    fragile,
  });
}

function isStrayFilterLine(text, blockEnabled) {
  if (!text.trim()) return false;
  if (blockEnabled && text.startsWith('#')) return false;
  if (!blockEnabled && !/^#[ \t]/.test(text)) return false;
  const parsed = parseBodyLine(text, blockEnabled);
  return !!parsed && KNOWN_KEYS.has(parsed.key);
}

function markFragile(chunks) {
  const tagCount = new Map();
  for (const c of chunks) {
    if (c.kind === 'block' && c.tag) {
      const key = c.tag.type + '|' + c.tag.tier;
      tagCount.set(key, (tagCount.get(key) || 0) + 1);
    }
  }
  return chunks.map((c, i) => {
    if (c.kind !== 'block') return c;
    const next = chunks[i + 1];
    const stray = !!next && next.kind === 'text' && next.lines.some((l) => isStrayFilterLine(l.text, c.enabled));
    const shared = !!c.tag && tagCount.get(c.tag.type + '|' + c.tag.tier) > 1;
    return stray || shared ? makeBlock(c.lines, true) : c;
  });
}

function makeText(lines) {
  return Object.freeze({ kind: 'text', lines: Object.freeze(lines.slice()) });
}

function makeFilter(chunks) {
  const frozen = Object.freeze(chunks.slice());
  return Object.freeze({ chunks: frozen, blocks: Object.freeze(frozen.filter((c) => c.kind === 'block')) });
}

function parseFilter(text) {
  const lines = splitLines(String(text || ''));
  const chunks = [];
  let pending = [];
  const flushText = () => {
    if (pending.length) chunks.push(makeText(pending));
    pending = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const head = headerOf(lines[i].text);
    if (!head) {
      pending.push(lines[i]);
      continue;
    }
    flushText();
    const blockLines = [lines[i]];
    while (i + 1 < lines.length && isBodyLine(lines[i + 1].text, head.enabled)) blockLines.push(lines[++i]);
    chunks.push(makeBlock(blockLines));
  }
  flushText();
  return makeFilter(markFragile(chunks));
}

function serializeFilter(filter) {
  let out = '';
  for (const chunk of filter.chunks) for (const line of chunk.lines) out += line.text + line.eol;
  return out;
}

function findTier(filter, type, tier) {
  return filter.chunks.findIndex((c) => c.kind === 'block' && c.tag && c.tag.type === type && c.tag.tier === tier);
}

function replaceChunk(filter, index, chunk) {
  const chunks = filter.chunks.slice();
  chunks[index] = chunk;
  return makeFilter(chunks);
}

const ONLINE_HEADER_RE = /^﻿?#(Online Item Filter|[A-Za-z]+:)/;

// With the online header, `/itemfilter` refuses the local file (the options menu still loads it).
function stripOnlineHeader(filter) {
  const first = filter.chunks[0];
  if (!first || first.kind !== 'text') return filter;
  let count = 0;
  while (count < first.lines.length && ONLINE_HEADER_RE.test(first.lines[count].text)) count++;
  if (!count) return filter;
  const bom = first.lines[0].text.startsWith('﻿') ? '﻿' : '';
  const rest = first.lines.slice(count);
  if (!rest.length) return makeFilter(filter.chunks.slice(1));
  const lines = bom ? [Object.freeze({ text: bom + rest[0].text, eol: rest[0].eol }), ...rest.slice(1)] : rest;
  return replaceChunk(filter, 0, makeText(lines));
}

function formatValue(value, quote) {
  return quote || /\s/.test(value) ? `"${value}"` : value;
}

function formatLine(prefix, key, op, values, quote, trail = '') {
  const parts = [key];
  if (op) parts.push(op);
  for (const v of values) parts.push(formatValue(v, quote));
  return prefix + parts.join(' ') + (trail ? ' ' + trail.trimStart() : '');
}

// ---------------------------------------------------------------- GdE filter-intents.cjs
// Intents are tied to `$type/$tier` tags, not line numbers, so they replay on newer online versions; misfits are reported, never guessed.

const NAME_RE = /^[A-Za-z0-9_.\-<>]{1,80}$/;
const BASE_MAX = 80;
const VISIBILITIES = new Set(['Show', 'Hide']);
const THRESHOLD_KEYS = new Set([
  'StackSize',
  'Quality',
  'AreaLevel',
  'ItemLevel',
  'DropLevel',
  'WaystoneTier',
  'UnidentifiedItemTier',
  'GemLevel',
  'Sockets',
  'Height',
  'Width',
  'BaseArmour',
  'BaseEvasion',
  'BaseEnergyShield',
]);
const THRESHOLD_OPS = new Set(['>=', '<=', '>', '<', '==', '=']);
const THRESHOLD_MAX = 100000;
const WORD_RE = /^[A-Za-z]{1,20}$/;
const byte = (v) => /^\d{1,3}$/.test(v) && Number(v) <= 255;
const intIn = (min, max) => (v) => /^\d{1,6}$/.test(v) && Number(v) >= min && Number(v) <= max;

const ACTION_RULES = {
  SetTextColor: (v) => (v.length === 3 || v.length === 4) && v.every(byte),
  SetBorderColor: (v) => (v.length === 3 || v.length === 4) && v.every(byte),
  SetBackgroundColor: (v) => (v.length === 3 || v.length === 4) && v.every(byte),
  SetFontSize: (v) => v.length === 1 && intIn(1, 100)(v[0]),
  PlayAlertSound: (v) => (v.length === 1 || v.length === 2) && intIn(1, 16)(v[0]) && (v.length === 1 || intIn(0, 300)(v[1])),
  PlayEffect: (v) => (v.length === 1 || (v.length === 2 && v[1] === 'Temp')) && WORD_RE.test(v[0]),
  // `-1` switches off an icon an earlier block with Continue gave the item (GdE 0.8.2).
  MinimapIcon: (v) => (v.length === 1 && v[0] === '-1') || (v.length === 3 && intIn(0, 2)(v[0]) && WORD_RE.test(v[1]) && WORD_RE.test(v[2])),
};

// ---- alert sounds (GdE 0.8.1 set-sound): one per tier, a game sound 1–16 or a file next to the filter
const SOUND_KEYS = ['PlayAlertSound', 'PlayAlertSoundPositional', 'CustomAlertSound', 'CustomAlertSoundOptional'];
const SOUND_IDS = 16;
const VOLUME_MAX = 300;
// the game looks for custom sounds next to the filter: a plain file name, never a path
const SOUND_FILE_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,100}\.(mp3|wav|ogg)$/i;
export const isSoundFile = (f) => typeof f === 'string' && SOUND_FILE_RE.test(f) && !f.startsWith('.') && f.trim() === f;
const volumeOk = (v) => Number.isInteger(v) && v >= 0 && v <= VOLUME_MAX;
function cleanSound(raw) {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || !volumeOk(raw.volume)) return undefined;
  if (raw.kind === 'game' && Number.isInteger(raw.id) && raw.id >= 1 && raw.id <= SOUND_IDS) return { kind: 'game', id: raw.id, volume: raw.volume };
  if (raw.kind === 'custom' && isSoundFile(raw.file)) return { kind: 'custom', file: raw.file, volume: raw.volume, ...(raw.optional === true ? { optional: true } : {}) };
  return undefined;
}

const isName = (v) => typeof v === 'string' && NAME_RE.test(v);
const cleanTarget = (t) => (t && typeof t === 'object' && isName(t.type) && isName(t.tier) ? { type: t.type, tier: t.tier } : null);
const cleanBase = (b) =>
  typeof b === 'string' && b.trim() && b.length <= BASE_MAX && !/["\u0000-\u001f\u007f]/.test(b) ? b.trim() : null;

function validateIntent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const target = cleanTarget(raw.target);
  if (!target) return null;
  switch (raw.type) {
    case 'set-visibility':
      return VISIBILITIES.has(raw.visibility) ? { type: raw.type, target, visibility: raw.visibility } : null;
    case 'set-enabled':
      return typeof raw.enabled === 'boolean' ? { type: raw.type, target, enabled: raw.enabled } : null;
    case 'add-base':
    case 'remove-base': {
      const base = cleanBase(raw.base);
      return base ? { type: raw.type, target, base } : null;
    }
    case 'move-base': {
      const base = cleanBase(raw.base);
      return base && isName(raw.from) ? { type: raw.type, target, from: raw.from, base } : null;
    }
    case 'set-threshold': {
      const ok =
        THRESHOLD_KEYS.has(raw.condition) &&
        THRESHOLD_OPS.has(raw.operator) &&
        Number.isInteger(raw.value) &&
        raw.value >= 0 &&
        raw.value <= THRESHOLD_MAX;
      return ok ? { type: raw.type, target, condition: raw.condition, operator: raw.operator, value: raw.value } : null;
    }
    case 'set-action': {
      // Own keys only: inherited names like "constructor" must not pass as an action.
      const rule = typeof raw.action === 'string' && Object.hasOwn(ACTION_RULES, raw.action) ? ACTION_RULES[raw.action] : null;
      const values = Array.isArray(raw.values) ? raw.values.map(String) : null;
      if (!rule || !values || (values.length && !rule(values))) return null;
      return { type: raw.type, target, action: raw.action, values };
    }
    case 'set-sound': {
      const sound = cleanSound(raw.sound);
      return sound === undefined ? null : { type: raw.type, target, sound };
    }
    default:
      return null;
  }
}

const prefixOf = (text) => LINE_PREFIX_RE.exec(text)[1];
const blockEol = (block) => (block.lines.find((l) => l.eol) || { eol: '\n' }).eol;
const newLinePrefix = (block) => (block.lines[1] ? prefixOf(block.lines[1].text) : block.enabled ? '\t' : '#\t');

function rewriteLine(block, index, key, op, values, quote) {
  const old = block.lines[index];
  const parsed = parseBodyLine(old.text, block.enabled);
  const text = formatLine(prefixOf(old.text), key, op, values, quote, parsed ? parsed.trail : '');
  const lines = block.lines.slice();
  lines[index] = { text, eol: old.eol };
  return makeBlock(lines);
}

function insertLine(block, index, text) {
  const lines = block.lines.slice();
  if (index >= lines.length && lines[lines.length - 1].eol === '') {
    // Inserting after the very last line of the file: the old last line now needs a line break.
    lines[lines.length - 1] = { text: lines[lines.length - 1].text, eol: blockEol(block) };
    lines.push({ text, eol: '' });
  } else {
    lines.splice(index, 0, { text, eol: blockEol(block) });
  }
  return makeBlock(lines);
}

function removeLine(block, index) {
  const lines = block.lines.slice();
  const [removed] = lines.splice(index, 1);
  if (index === lines.length) lines[lines.length - 1] = { text: lines[lines.length - 1].text, eol: removed.eol };
  return makeBlock(lines);
}

// Never switched on with an empty base list (it would catch every item).
function setEnabled(block, enabled) {
  if (block.enabled === enabled) return block;
  if (enabled) {
    const safe = block.lines.slice(1).every((l) => {
      const parsed = parseBodyLine(l.text, false);
      return parsed && KNOWN_KEYS.has(parsed.key) && (parsed.key !== 'BaseType' || parsed.values.length > 0);
    });
    if (!safe) return null;
    return makeBlock(block.lines.map((l, i) => ({ text: i ? l.text.replace(/^#/, '') : l.text.replace(/^([ \t]*)#/, '$1'), eol: l.eol })));
  }
  // The header's `#` goes after its indentation, right before Show/Hide (where the parser looks for it).
  return makeBlock(block.lines.map((l, i) => ({ text: i ? '#' + l.text : l.text.replace(/^([ \t]*)/, '$1#'), eol: l.eol })));
}

// Lists that exclude (`!=`) are left alone.
const baseLineOf = (block, base) =>
  block.conditions.find(
    (c) => c.key === 'BaseType' && (c.op === '' || c.op === '==' || c.op === '=') && (base === undefined || c.values.includes(base)),
  );

function withoutBase(block, base) {
  const cond = baseLineOf(block, base);
  if (!cond) return block;
  const values = cond.values.filter((v) => v !== base);
  const next = rewriteLine(block, cond.line, 'BaseType', cond.op, values, true);
  // An active empty BaseType line would catch every item: the emptied block is switched off.
  return values.length ? next : setEnabled(next, false);
}

function withBase(block, base) {
  const cond = baseLineOf(block);
  if (!cond) return null;
  if (cond.values.includes(base)) return block;
  const next = rewriteLine(block, cond.line, 'BaseType', cond.op, [...cond.values, base], true);
  // A tier that was switched off because its last base left gets switched on again when a base comes back.
  if (!block.enabled && cond.values.length === 0) return setEnabled(next, true) || next;
  return next;
}

// Two tiers with the same rules catch the same items.
const rulesOf = (block) =>
  block.conditions
    .filter((c) => c.key !== 'BaseType')
    .map((c) => `${c.key}${c.op}${c.values.join('|')}`)
    .sort()
    .join(';');

// Generated filters repeat items in a hiding tier further down ("exhide"); the first one in the file wins.
// Tiers with different rules catch different drops, so that case is reported instead of guessed.
function sourceOfBase(filter, intent, targetIndex) {
  const holds = (c) => c.kind === 'block' && c.enabled && !!baseLineOf(c, intent.base);
  const from = findTier(filter, intent.target.type, intent.from);
  if (from >= 0 && from !== targetIndex && holds(filter.chunks[from])) return { index: from };
  // Already in the target tier: taking it from elsewhere would drop the "exhide" copy.
  if (holds(filter.chunks[targetIndex])) return { index: -1 };
  const found = [];
  filter.chunks.forEach((c, i) => {
    if (i !== targetIndex && c.kind === 'block' && c.tag && c.tag.type === intent.target.type && holds(c)) found.push(i);
  });
  if (found.length > 1 && new Set(found.map((i) => rulesOf(filter.chunks[i]))).size > 1) return { ambiguous: true };
  return { index: found.length ? found[0] : -1 };
}

function applyOne(filter, intent) {
  const index = findTier(filter, intent.target.type, intent.target.tier);
  if (index < 0) return { reason: 'tier-missing' };
  const block = filter.chunks[index];
  if (block.fragile) return { reason: 'unsafe-block' };
  const put =(next) => (next ? { filter: next === block ? filter : replaceChunk(filter, index, next) } : null);

  switch (intent.type) {
    case 'set-visibility': {
      const head = block.lines[0];
      const text = head.text.replace(/^([ \t]*#?)(Show|Hide|Minimal)/, `$1${intent.visibility}`);
      const lines = block.lines.slice();
      lines[0] = { text, eol: head.eol };
      return put(makeBlock(lines));
    }
    case 'set-enabled':
      return put(setEnabled(block, intent.enabled)) || { reason: 'unsafe-block' };
    case 'add-base':
      return put(withBase(block, intent.base)) || { reason: 'no-base-list' };
    case 'remove-base':
      return baseLineOf(block, intent.base) ? put(withoutBase(block, intent.base)) : { reason: 'base-missing' };
    case 'move-base': {
      const added = withBase(block, intent.base);
      if (!added) return { reason: 'no-base-list' };
      const source = sourceOfBase(filter, intent, index);
      if (source.ambiguous) return { reason: 'ambiguous' };
      if (source.index >= 0 && filter.chunks[source.index].fragile) return { reason: 'unsafe-block' };
      let next = replaceChunk(filter, index, added);
      if (source.index >= 0) next = replaceChunk(next, source.index, withoutBase(next.chunks[source.index], intent.base));
      return { filter: next };
    }
    case 'set-threshold': {
      const cond = block.conditions.find((c) => c.key === intent.condition);
      if (!cond) return { reason: 'no-condition' };
      return put(rewriteLine(block, cond.line, intent.condition, intent.operator, [String(intent.value)], false));
    }
    case 'set-action': {
      const action = block.actions.find((a) => a.key === intent.action);
      if (!intent.values.length) return put(action ? removeLine(block, action.line) : block);
      if (action) return put(rewriteLine(block, action.line, intent.action, '', intent.values, false));
      const continueAt = block.lines.findIndex((l, i) => i > 0 && (parseBodyLine(l.text, block.enabled) || {}).key === 'Continue');
      const at = continueAt > 0 ? continueAt : block.lines.length;
      return put(insertLine(block, at, formatLine(newLinePrefix(block), intent.action, '', intent.values, false)));
    }
    case 'set-sound':
      return put(withSound(block, intent.sound));
    default:
      return { reason: 'unknown' };
  }
}

/** One alert per tier: every sound line goes and the chosen one takes the place of the first (positional stays positional). */
function withSound(block, sound) {
  const found = block.actions.filter((a) => SOUND_KEYS.includes(a.key));
  let next = block;
  for (const a of [...found].sort((x, y) => y.line - x.line)) next = removeLine(next, a.line);
  if (!sound) return next;
  const positional = found.length > 0 && found[0].key === 'PlayAlertSoundPositional';
  const line = sound.kind === 'game'
    ? formatLine(newLinePrefix(next), positional ? 'PlayAlertSoundPositional' : 'PlayAlertSound', '', [String(sound.id), String(sound.volume)], false)
    : formatLine(newLinePrefix(next), sound.optional ? 'CustomAlertSoundOptional' : 'CustomAlertSound', '', [sound.file], true) + ' ' + sound.volume;
  const continueAt = next.lines.findIndex((l, i) => i > 0 && (parseBodyLine(l.text, next.enabled) || {}).key === 'Continue');
  const at = found.length ? Math.min(found[0].line, next.lines.length) : continueAt > 0 ? continueAt : next.lines.length;
  return insertLine(next, at, line);
}

function applyIntents(filter, intents) {
  let current = filter;
  const unresolved = [];
  (intents || []).forEach((intent, index) => {
    const result = applyOne(current, intent);
    if (result.filter) current = result.filter;
    else unresolved.push({ index, intent, reason: result.reason });
  });
  return { filter: current, unresolved };
}

// ---------------------------------------------------------------- GdE 0.8.2 filter-overrides.cjs
// The game uses the first rule that fits; only area and stack rules are reported, other conditions pick special items.
const SITUATIONS = new Set(['AreaLevel', 'StackSize']);
const ALLOWED_OV = new Set(['BaseType', 'Class', ...SITUATIONS]);
// lists that exclude (`!=`) name items the rule does not take
const valuesOf = (block, key) => block.conditions.filter((c) => c.key === key && c.op !== '!=').flatMap((c) => c.values);
const numberConditions = (block, key) =>
  block.conditions.filter((c) => c.key === key && /^\d+$/.test(c.values[0] || '')).map((c) => ({ key, op: c.op || '=', value: Number(c.values[0]) }));
function rangeOf(conditions) {
  let min = 0;
  let max = Infinity;
  for (const { op, value } of conditions) {
    if (op === '>=') min = Math.max(min, value);
    else if (op === '>') min = Math.max(min, value + 1);
    else if (op === '<=') max = Math.min(max, value);
    else if (op === '<') max = Math.min(max, value - 1);
    else if (op === '=' || op === '==') [min, max] = [Math.max(min, value), Math.min(max, value)];
  }
  return [min, max];
}
const canMeet = (a, b) => [...SITUATIONS].every((key) => { const [min, max] = rangeOf([...numberConditions(a, key), ...numberConditions(b, key)]); return min <= max; });
function sameClass(a, b) {
  const x = valuesOf(a, 'Class');
  const y = valuesOf(b, 'Class');
  return !x.length || !y.length || x.some((v) => y.some((w) => v.includes(w) || w.includes(v)));
}
// a rule with only these conditions takes every drop of its items in its situations
const isPlainRule = (block) => block.enabled && !block.hasContinue && block.conditions.every((c) => ALLOWED_OV.has(c.key));
const isSituational = (block) => !!block.tag && block.conditions.some((c) => SITUATIONS.has(c.key));
function ruleOf(block, position) {
  const lists = block.conditions.filter((c) => c.key === 'BaseType' && c.op !== '!=');
  const exact = new Set(lists.filter((c) => c.op === '==').flatMap((c) => c.values));
  const partial = lists.filter((c) => c.op !== '==').flatMap((c) => c.values);
  return { block, position, takes: (base) => exact.has(base) || partial.some((v) => base.includes(v)), when: [...SITUATIONS].flatMap((key) => numberConditions(block, key)) };
}
// true when an even earlier rule takes this item in every situation where `rule` could have taken it from the tier
function neverReached(plain, rule, tier, base) {
  const classes = [...valuesOf(rule.block, 'Class'), ...valuesOf(tier, 'Class')];
  return plain.slice(0, rule.position).some((first) => {
    if (!first.takes(base)) return false;
    const own = valuesOf(first.block, 'Class');
    if (own.length && !own.some((v) => classes.some((w) => v.includes(w) || w.includes(v)))) return false;
    return [...SITUATIONS].every((key) => {
      const [low, high] = rangeOf(numberConditions(first.block, key));
      const [min, max] = rangeOf([...numberConditions(rule.block, key), ...numberConditions(tier, key)]);
      return low <= min && high >= max;
    });
  });
}
/** For each block (by its position), the earlier rules that get some of its items first ({ type, tier, visibility, bases, when }). */
export function overridesFor(blocks) {
  const plain = [];
  const earlier = [];
  return blocks.map((block) => {
    const bases = [...new Set(valuesOf(block, 'BaseType'))];
    const found = [];
    for (const rule of bases.length ? earlier : []) {
      const { type, tier } = rule.block.tag;
      // same `$type`: a ladder the player sees side by side (gold piles), not a surprise
      if (type === block.tag?.type) continue;
      const matching = bases.filter(rule.takes);
      if (!matching.length || !sameClass(rule.block, block) || !canMeet(rule.block, block)) continue;
      const taken = matching.filter((base) => !neverReached(plain, rule, block, base));
      if (taken.length) found.push({ type, tier, visibility: rule.block.visibility, bases: taken, when: rule.when });
    }
    if (isPlainRule(block)) {
      const rule = ruleOf(block, plain.length);
      plain.push(rule);
      if (isSituational(block)) earlier.push(rule);
    }
    return found;
  });
}

// ---------------------------------------------------------------- GdE filter-view.cjs
const numbers = (values) => values.map(Number).filter((n) => Number.isFinite(n));

function styleOf(block) {
  const style = {};
  for (const a of block.actions) {
    const v = a.values;
    if (a.key === 'SetTextColor') style.text = numbers(v);
    else if (a.key === 'SetBorderColor') style.border = numbers(v);
    else if (a.key === 'SetBackgroundColor') style.background = numbers(v);
    else if (a.key === 'SetFontSize') style.fontSize = Number(v[0]);
    else if (a.key === 'PlayAlertSound' || a.key === 'PlayAlertSoundPositional')
      style.sound = { id: Number(v[0]), volume: v[1] === undefined ? null : Number(v[1]) };
    else if (a.key === 'CustomAlertSound' || a.key === 'CustomAlertSoundOptional')
      style.customSound = { file: String(v[0] || ''), volume: v[1] === undefined ? null : Number(v[1]), ...(a.key === 'CustomAlertSoundOptional' ? { optional: true } : {}) };
    else if (a.key === 'PlayEffect' && v[0] !== 'None') style.effect = { color: v[0], temp: v[1] === 'Temp' };
    else if (a.key === 'MinimapIcon' && v[0] !== '-1') style.minimap = { size: Number(v[0]), color: v[1], shape: v[2] };
  }
  return style;
}

function tierOf(block, order, overrides = []) {
  return {
    ...(overrides.length ? { overrides } : {}),
    order,
    type: block.tag.type,
    tier: block.tag.tier,
    visibility: block.visibility,
    enabled: block.enabled,
    editable: !block.fragile,
    bases: [...new Set(block.conditions.filter((c) => c.key === 'BaseType').flatMap((c) => c.values))],
    exactBases: block.conditions.some((c) => c.key === 'BaseType' && c.op === '=='),
    classes: block.conditions.filter((c) => c.key === 'Class').flatMap((c) => c.values),
    thresholds: block.conditions
      .filter((c) => THRESHOLD_KEYS.has(c.key) && c.values.length === 1 && /^\d+$/.test(c.values[0]))
      .map((c) => ({ key: c.key, op: c.op || '=', value: Number(c.values[0]) })),
    style: styleOf(block),
    hasContinue: block.hasContinue,
  };
}

function buildView(filter) {
  const byId = new Map();
  let untagged = 0;
  const overrides = overridesFor(filter.blocks);
  filter.blocks.forEach((block, order) => {
    if (!block.tag) {
      untagged++;
      return;
    }
    const id = block.tag.type.split('->')[0];
    if (!byId.has(id)) byId.set(id, { id, tiers: [] });
    byId.get(id).tiers.push(tierOf(block, order, overrides[order]));
  });
  return { categories: [...byId.values()], untagged };
}

// ---------------------------------------------------------------- GdE filter-paths.cjs (header only)
const HEADER_LINES = 30;
// NeverSink writes the strictness and style chosen on FilterBlade as `# TYPE:  2-SEMI-STRICT` and `# STYLE:  DEFAULT` (GdE 0.8.2).
const PICKS = { TYPE: 'strictness', STYLE: 'style' };
const PICK_RE = /^#\s*(TYPE|STYLE):\s*([A-Za-z0-9-]{1,30})\s*$/;
function readHeader(text) {
  const header = { name: '', realm: '', version: '', strictness: '', style: '' };
  const lines = String(text || '').split('\n', HEADER_LINES);
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    const m = /^#(name|realm|version):(.*)$/.exec(line);
    if (m && !header[m[1]]) header[m[1]] = m[2].trim();
    const p = PICK_RE.exec(line);
    if (p && !header[PICKS[p[1]]]) header[PICKS[p[1]]] = p[2].toUpperCase();
  }
  // other authors may write their own `# TYPE:`; only NeverSink's numbered strictness (and its style) is shown
  if (!/^\d-/.test(header.strictness)) { header.strictness = ''; header.style = ''; }
  return header;
}

// ---------------------------------------------------------------- GdE lootfilter-ipc.cjs (edit rules)
// Same tier and setting replaces the older change, so toggling does not pile up.
function intentKey(i) {
  const at = `${i.target.type}|${i.target.tier}`;
  switch (i.type) {
    case 'move-base':
      return `move|${i.target.type}|${i.base}`;
    case 'add-base':
    case 'remove-base':
      return `${i.type}|${at}|${i.base}`;
    case 'set-threshold':
      return `threshold|${at}|${i.condition}`;
    case 'set-action':
      return `action|${at}|${i.action}`;
    case 'set-sound':
      return `sound|${at}`;
    default:
      return `${i.type}|${at}`;
  }
}

/** Most changes the app keeps for one filter (GdE MAX_INTENTS). */
export const MAX_INTENTS = 2000;

/**
 * The change list after one more change: the same tier and setting replaces the older change, and a change that leaves
 * the online filter as it is just undoes the older one (GdE edit / backToOriginal). Null when the change is not valid.
 */
export function editIntents(base, intents, raw) {
  const intent = validateIntent(raw);
  if (!intent) return null;
  const key = intentKey(intent);
  const kept = (intents || []).filter((i) => intentKey(i) !== key);
  const { filter, unresolved } = applyIntents(base, [intent]);
  const same = unresolved.length === 0 && serializeFilter(filter) === serializeFilter(base);
  const next = same ? kept : [...kept, intent];
  return next.length > MAX_INTENTS ? null : next;
}

/** A short stable key of a change list (GdE changesKey: sha1 of the JSON; any stable hash serves the "pending" mark). */
export function changesKey(list) {
  const s = JSON.stringify(list || []);
  let h1 = 0x811c9dc5; let h2 = 0;
  for (let i = 0; i < s.length; i++) { h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0; h2 = (h2 * 31 + s.charCodeAt(i)) >>> 0; }
  return h1.toString(16) + h2.toString(16) + ':' + s.length;
}

/** Saved intents cleaned up (storage edited by hand or an old version never breaks the tab). */
export const cleanIntents = (list) => (Array.isArray(list) ? list.map(validateIntent).filter(Boolean).slice(-MAX_INTENTS) : []);

// ---------------------------------------------------------------- GdE filter-store.cjs / lootfilter-ipc.cjs (followed filter)
// Saved state (gde.lootfilter.v1): { gameDir, active: { file, name } | null, intents: { [name]: [] }, applied: { [name]: { hash, at, changes } } }
export const EMPTY_STORE = Object.freeze({ gameDir: '', active: null, intents: {}, applied: {} });
const cleanName = (v) => (typeof v === 'string' && v.trim() && v.length <= 200 && !/[\r\n]/.test(v) ? v : null);
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** An edited or old saved state never breaks the tab (GdE normalize). */
export function cleanStore(raw) {
  if (!plain(raw)) return { ...EMPTY_STORE };
  const intents = {};
  for (const [name, list] of Object.entries(plain(raw.intents) ? raw.intents : {})) if (cleanName(name) && Array.isArray(list)) intents[name] = cleanIntents(list);
  const applied = {};
  for (const [name, a] of Object.entries(plain(raw.applied) ? raw.applied : {})) {
    if (cleanName(name) && plain(a) && typeof a.hash === 'string') applied[name] = { hash: a.hash, at: Number(a.at) || 0, changes: typeof a.changes === 'string' ? a.changes : '' };
  }
  const active = plain(raw.active) && cleanName(raw.active.file) && cleanName(raw.active.name) ? { file: raw.active.file, name: raw.active.name } : null;
  return { gameDir: typeof raw.gameDir === 'string' ? raw.gameDir : '', active, intents, applied };
}

/** The followed filter was renamed or downloaded again: its changes and "applied" mark follow it (GdE followActive). */
export function followActive(st, file, name) {
  const from = st.active ? st.active.name : '';
  if (!from || (st.active.file === file && from === name)) return st;
  // what was kept under the new name belongs to another filter followed before: replaced (or dropped) here
  const move = (map) => {
    if (from === name) return map;
    const { [from]: moved, [name]: _stale, ...rest } = map;
    return moved ? { ...rest, [name]: moved } : rest;
  };
  return { ...st, active: { file, name }, intents: move(st.intents), applied: move(st.applied) };
}

/** The followed filter in the listed ones: by file first (`#name:` changed on the site), else by name (GdE findActive). */
export function findActive(st, list) {
  if (!st.active) return { st, found: null };
  const found = list.find((f) => f.file === st.active.file) || list.find((f) => f.name === st.active.name) || null;
  return { st: found ? followActive(st, found.file, found.name) : st, found };
}

/** What the tab shows about the followed filter (GdE status). */
export function filterStatus(st, list) {
  const r = findActive(st, list);
  const cur = r.found;
  const s = r.st;
  const intents = cur ? s.intents[cur.name] ?? [] : [];
  const applied = cur ? s.applied[cur.name] : null;
  return {
    st: s, active: cur, activeMissing: !!s.active && !cur, changes: s.active ? (s.intents[s.active.name] ?? []).length : 0,
    appliedAt: applied ? applied.at : null, updateAvailable: !!applied && !!cur && applied.hash !== cur.hash,
    pending: !!cur && (applied ? applied.changes !== changesKey(intents) : intents.length > 0),
  };
}

// ---------------------------------------------------------------- GdE renderer lootfilter-groups.ts / lootfilter-text.ts / state
// Screen order only: the file the game reads keeps its own order (the first matching block wins).
const GROUPS = [
  { id: 'currency', section: 'rewards', icon: 'coins', subs: ['main'] },
  { id: 'specialcur', section: 'rewards', icon: 'gift', subs: ['campaigncur', 'emotions', 'catalysts', 'omens', 'essences'] },
  { id: 'sockets', section: 'rewards', icon: 'spark', subs: ['main'] },
  { id: 'gems', section: 'rewards', icon: 'gem', subs: ['lineage', 'uncut', 'othergems'] },
  { id: 'uniques', section: 'rewards', icon: 'star', subs: ['main'] },
  { id: 'newleague', section: 'rewards', icon: 'bolt', subs: ['unknown', 'verisium', 'legacy'] },
  { id: 'gold', section: 'rewards', icon: 'bag', subs: ['main'] },
  { id: 'maps', section: 'endgame', icon: 'map', subs: ['waystones', 'fragments', 'splinters', 'keys'] },
  { id: 'chancing', section: 'endgame', icon: 'target', subs: ['chancing', 'egsalvage', 'campsalvage'] },
  { id: 'rares', section: 'endgame', icon: 'diamond', subs: ['hiders', 'decorators', 'economy', 'jewellery', 'gear', 'exceptional'] },
  { id: 'flasks', section: 'endgame', icon: 'drop', subs: ['jewels', 'flasks', 'charms'] },
  { id: 'campaign', section: 'campaign', icon: 'steps', subs: ['progression', 'campgear', 'campflasks'] },
  { id: 'misc', section: 'other', icon: 'scroll', subs: ['special', 'relics', 'technical'] },
];

// '$type' equal to the key or starting with "key->"; the first rule wins, so specific ones come first.
const RULES = [
  ['currency->leveling', 'specialcur', 'campaigncur'], ['currency->emotions', 'specialcur', 'emotions'], ['currency->catalysts', 'specialcur', 'catalysts'],
  ['currency->omen', 'specialcur', 'omens'], ['currency->essence', 'specialcur', 'essences'], ['currency->splinter', 'maps', 'splinters'],
  ['currency', 'currency', 'main'], ['sockets', 'sockets', 'main'], ['gems->lineage', 'gems', 'lineage'], ['gems->uncut', 'gems', 'uncut'],
  ['gems', 'gems', 'othergems'], ['uniques', 'uniques', 'main'], ['xenotiering', 'newleague', 'unknown'], ['verisium', 'newleague', 'verisium'],
  ['legacytemp', 'newleague', 'legacy'], ['gold', 'gold', 'main'], ['waystones', 'maps', 'waystones'], ['waystone', 'maps', 'waystones'],
  ['fragments', 'maps', 'fragments'], ['maplike', 'maps', 'keys'], ['miscmapitemsextra', 'maps', 'keys'], ['chancing', 'chancing', 'chancing'],
  ['endgame->salvagable', 'chancing', 'egsalvage'], ['rare->salvagable', 'chancing', 'egsalvage'], ['leveling->salvagable', 'chancing', 'campsalvage'],
  ['endgame->conditionalhiders', 'rares', 'hiders'], ['conditionalhide', 'rares', 'hiders'], ['hidelayer', 'rares', 'hiders'],
  ['lowstrictnessshowlayer', 'rares', 'hiders'], ['decorators->rareeg', 'rares', 'decorators'], ['endgame->normalcraft->economy', 'rares', 'economy'],
  ['rr->jewellery', 'rares', 'jewellery'], ['rr->jewelleryeg', 'rares', 'jewellery'], ['endgame->jewellery', 'rares', 'jewellery'], ['rr', 'rares', 'gear'],
  ['endgame->normalcraft', 'rares', 'gear'], ['exotic', 'rares', 'exceptional'], ['exoticmods', 'rares', 'exceptional'], ['ut', 'rares', 'exceptional'],
  ['jewels', 'flasks', 'jewels'], ['endgame->flasks', 'flasks', 'flasks'], ['endgame->charms', 'flasks', 'charms'],
  ['leveling->progressivehide', 'campaign', 'progression'], ['leveling->firstlevelsmagic', 'campaign', 'progression'],
  ['leveling->firstlevelsnormal', 'campaign', 'progression'], ['leveling->flasks', 'campaign', 'campflasks'], ['leveling->charms', 'campaign', 'campflasks'],
  ['leveling', 'campaign', 'campgear'], ['decorators->leveling', 'campaign', 'campgear'], ['anyremaining', 'campaign', 'campgear'],
  ['relics', 'misc', 'relics'], ['special', 'misc', 'technical'], ['exoticbases', 'misc', 'special'], ['questlikeexception', 'misc', 'special'],
  ['artifact', 'misc', 'special'],
];

function placeOf(type) {
  for (const [key, group, sub] of RULES) if (type === key || type.startsWith(key + '->')) return { group, sub, unknown: false };
  return { group: 'misc', sub: 'raw:' + type, unknown: true };
}

/** i18n key of the category a '$type' is shown in. */
export const groupLabelKey = (type) => `lf.cat.${placeOf(type).group}`;

/** The view's tiers in the screen's categories and sub-groups (GdE buildGroups). */
export function buildGroups(view) {
  const parts = new Map();
  const types = new Map();
  const all = (view?.categories ?? []).flatMap((c) => c.tiers).sort((a, b) => a.order - b.order);
  for (const t of all) {
    const place = placeOf(t.type);
    const subs = parts.get(place.group) ?? new Map();
    const sub = subs.get(place.sub) ?? (place.unknown ? { id: place.sub, label: '', text: t.type, tiers: [] } : { id: place.sub, label: 'lf.sub.' + place.sub, tiers: [] });
    subs.set(place.sub, { ...sub, tiers: [...sub.tiers, t] });
    parts.set(place.group, subs);
    types.set(place.group, (types.get(place.group) ?? new Set()).add(t.type));
  }
  return GROUPS.filter((g) => parts.has(g.id)).map((g) => {
    const found = parts.get(g.id);
    const known = g.subs.map((id) => found.get(id)).filter(Boolean);
    const unknown = [...found.values()].filter((s) => !g.subs.includes(s.id));
    const subs = [...known, ...unknown];
    return { id: g.id, label: 'lf.cat.' + g.id, icon: g.icon, section: 'lf.sec.' + g.section, types: [...(types.get(g.id) ?? [])], subs, tiers: subs.flatMap((s) => s.tiers) };
  });
}

export const tierId = (t) => t.type + '|' + t.tier;

export function tierName(type, tier) {
  const sub = String(type).split('->').slice(1).join(' › ');
  return sub ? sub + ' › ' + tier : tier;
}

/** i18n key and parameters that describe one change (GdE describeIntent). */
export function describeIntent(i) {
  switch (i.type) {
    case 'set-visibility': return { key: i.visibility === 'Hide' ? 'lf.chg.hide' : 'lf.chg.show', params: {} };
    case 'set-enabled': return { key: i.enabled ? 'lf.chg.on' : 'lf.chg.off', params: {} };
    case 'move-base': return { key: 'lf.chg.move', params: { base: i.base, from: i.from } };
    case 'remove-base': return { key: 'lf.chg.remove', params: { base: i.base } };
    case 'add-base': return { key: 'lf.chg.add', params: { base: i.base } };
    case 'set-threshold': return { key: 'lf.chg.threshold', params: { cond: i.condition, op: i.operator, value: String(i.value) } };
    case 'set-action': return { key: lookChangeKey(i.action, i.values), params: { value: i.values[0] ?? '' } };
    case 'set-sound':
      if (!i.sound) return { key: 'lf.chg.soundOff', params: {} };
      return i.sound.kind === 'game'
        ? { key: 'lf.chg.soundGame', params: { n: String(i.sound.id), vol: String(i.sound.volume) } }
        : { key: 'lf.chg.soundCustom', params: { file: i.sound.file, vol: String(i.sound.volume) } };
    default: return { key: 'lf.chg.look', params: {} };
  }
}

function lookChangeKey(action, values) {
  switch (action) {
    case 'SetTextColor': return 'lf.chg.textColor';
    case 'SetBorderColor': return 'lf.chg.borderColor';
    case 'SetBackgroundColor': return 'lf.chg.backgroundColor';
    case 'SetFontSize': return values.length ? 'lf.chg.fontSize' : 'lf.chg.look';
    case 'PlayEffect': return !values.length || values[0] === 'None' ? 'lf.chg.beamOff' : 'lf.chg.beam';
    case 'MinimapIcon': return !values.length || values[0] === '-1' ? 'lf.chg.iconOff' : 'lf.chg.icon';
    default: return 'lf.chg.look';
  }
}

/** A condition of an earlier rule, as a sentence key ({ key, n }). The campaign ends at area level 64 (GdE 0.8.2). */
export function situationOf(w) {
  const upTo = w.op === '<=' || w.op === '<';
  const from = w.op === '>=' || w.op === '>';
  const not = w.op === '!=' || w.op === '!';
  const n = w.op === '<' ? w.value - 1 : w.op === '>' ? w.value + 1 : w.value;
  const side = upTo ? 'UpTo' : from ? 'From' : not ? 'Not' : 'Exact';
  if (w.key === 'StackSize') return { key: 'lf.ov.stack' + side, n };
  return { key: upTo && n === 64 ? 'lf.ov.campaign' : 'lf.ov.area' + side, n };
}

// ---------------------------------------------------------------- GdE 0.8.2 lootfilter-look.ts (appearance panel)
export const GAME_SOUNDS = Array.from({ length: 16 }, (_, i) => i + 1);
/** Same three steps as the Exile-UI volume buttons; the game goes up to 300. */
export const VOLUMES = [100, 200, 300];
export const DEFAULT_VOLUME = 300;
export const FONT_MIN = 18;
export const FONT_MAX = 45;
/** What the game uses when a tier sets no size. */
export const FONT_DEFAULT = 32;
export const COLOR_PARTS = [
  { part: 'text', action: 'SetTextColor', labelKey: 'lf.look.text', fallback: [200, 200, 200, 255] },
  { part: 'border', action: 'SetBorderColor', labelKey: 'lf.look.border', fallback: [200, 200, 200, 255] },
  { part: 'background', action: 'SetBackgroundColor', labelKey: 'lf.look.background', fallback: [0, 0, 0, 180] },
];
export const MINIMAP_SIZES = [0, 1, 2];
const clampByte = (n) => Math.max(0, Math.min(255, Math.round(n)));
export const toHex = (color) => '#' + color.slice(0, 3).map((n) => clampByte(n).toString(16).padStart(2, '0')).join('');
export const toPercent = (color) => Math.round(((color[3] ?? 255) / 255) * 100);
export const alphaOf = (percent) => clampByte((percent / 100) * 255);
export function colorValues(hex, alpha) {
  const rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return [...rgb, clampByte(alpha)].map(String);
}
export const effectValues = (effect) => (effect ? (effect.temp ? [effect.color, 'Temp'] : [effect.color]) : ['None']);
export const minimapValues = (icon) => (icon ? [String(icon.size), icon.color, icon.shape] : ['-1']);
/** The tier's alert as a set-sound value, or null. */
export function soundOf(style, defaultVolume = DEFAULT_VOLUME) {
  if (style.sound) return { kind: 'game', id: style.sound.id, volume: style.sound.volume ?? defaultVolume };
  const custom = style.customSound;
  if (!custom) return null;
  return { kind: 'custom', file: custom.file, volume: custom.volume ?? defaultVolume, ...(custom.optional ? { optional: true } : {}) };
}
// the online filter may use sounds the app cannot write back (other ids, files in folders)
const writableSound = (s) => !s || (s.kind === 'game' ? Number.isInteger(s.id) && s.id >= 1 && s.id <= 16 : isSoundFile(s.file));
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Pasting one tier's look on another: only what differs; a setting neither tier has is never written. */
export function pasteIntents(source, tier) {
  const target = { type: tier.type, tier: tier.tier };
  const current = tier.style || {};
  const action = (name, values) => ({ type: 'set-action', target, action: name, values });
  const out = [];
  for (const { part, action: name } of COLOR_PARTS) if (!sameJson(source[part], current[part])) out.push(action(name, (source[part] ?? []).map(String)));
  if (source.fontSize !== current.fontSize) out.push(action('SetFontSize', source.fontSize ? [String(source.fontSize)] : []));
  if (!sameJson(source.effect, current.effect)) out.push(action('PlayEffect', effectValues(source.effect)));
  if (!sameJson(source.minimap, current.minimap)) out.push(action('MinimapIcon', minimapValues(source.minimap)));
  const sound = soundOf(source);
  if (writableSound(sound) && !sameJson(sound, soundOf(current))) out.push({ type: 'set-sound', target, sound });
  return out;
}
const LOOK_TYPES = new Set(['set-action', 'set-sound']);
/** The changes without this tier's look (GdE withoutLook: "back to the filter's look"). */
export const withoutLook = (list, target) => (list || []).filter((i) => !(LOOK_TYPES.has(i.type) && i.target.type === target.type && i.target.tier === target.tier));

const rgba = (c, fallback) => (Array.isArray(c) && c.length >= 3 ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c.length > 3 ? (c[3] / 255).toFixed(2) : 1})` : fallback);

/** Inline CSS of the in-game label preview (text, background, border). */
export function lookOf(style) {
  return `color:${rgba(style?.text, '#c8c8c8')};background:${rgba(style?.background, 'rgba(0, 0, 0, 0.7)')};border-color:${rgba(style?.border, 'transparent')}`;
}

/** The game goes from 18 to 45; the app only uses its own text sizes. */
export function sizeClass(style) {
  const s = style?.fontSize ?? 32;
  return s <= 24 ? 'fs-xs' : s <= 32 ? 'fs-sm' : s <= 38 ? 'fs-md' : s <= 42 ? 'fs-lg' : 'fs-xl';
}

export const GAME_COLORS = { Red: '#ff4a3d', Green: '#55d66b', Blue: '#4f8dff', Brown: '#a8743f', White: '#f2f2f2', Yellow: '#ffd84a', Cyan: '#45e0e6', Grey: '#9a9a9a', Orange: '#ff9a3c', Pink: '#ff6fb5', Purple: '#b26bff' };
export const MINIMAP_SHAPES = { Circle: '●', Diamond: '◆', Hexagon: '⬢', Square: '■', Star: '★', Triangle: '▲', Cross: '✚', Moon: '☾', Raindrop: '⬮', Kite: '⬥', Pentagon: '⬟', UpsideDownHouse: '⯆' };

/** Other tiers of the same kind that can take a base: a tier without a list of names cannot (adding one would narrow it). */
export function moveTargets(groups, tier) {
  const id = tierId(tier);
  return groups.flatMap((g) => g.tiers).filter((t) => t.type === tier.type && tierId(t) !== id && t.editable && t.bases.length > 0);
}

/** The changes without the ones of these kinds (no kinds: all of them). GdE reset. */
export const resetIntents = (intents, types) => (types && types.length ? (intents || []).filter((i) => !types.includes(i.target.type)) : []);

export {
  KNOWN_KEYS, LINE_PREFIX_RE, parseFilter, serializeFilter, parseBodyLine, findTier, makeBlock, replaceChunk, stripOnlineHeader, formatLine,
  validateIntent, applyIntents, THRESHOLD_KEYS, buildView, readHeader, intentKey,
};
