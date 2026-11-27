// Path of Building build codes: base64url(zlib(xml)). Uses the browser's native (De)CompressionStream.

function b64ToBytes(s) {
  s = s.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export async function decodeCode(code) {
  code = code.trim();
  if (code.startsWith('<')) return code; // raw XML pasted
  let bytes;
  try { bytes = b64ToBytes(code); } catch { throw new Error('O código não é base64 válido. Cole o código exportado pelo PoB (Import/Export Build → Generate).'); }
  try { return new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate'))); }
  catch { throw new Error('Não consegui descompactar o código. Ele pode estar incompleto — copie de novo pelo botão "Copy" do PoB.'); }
}

export async function encodeCode(xml) {
  return bytesToB64(await pipe(new TextEncoder().encode(xml), new CompressionStream('deflate')));
}

// Parse the parts of a PoB XML the planner understands. Unknown parts are preserved in `doc` for export.
export function parseBuild(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || !doc.querySelector('PathOfBuilding')) throw new Error('O conteúdo não é um build do Path of Building.');
  const build = doc.querySelector('Build');
  const tree = doc.querySelector('Tree');
  const active = Number(tree?.getAttribute('activeSpec') || 1);
  const specs = [...(tree?.querySelectorAll('Spec') || [])];
  const spec = specs[active - 1] || specs[0];
  const stats = {};
  for (const ps of build?.querySelectorAll('PlayerStat') || []) stats[ps.getAttribute('stat')] = Number(ps.getAttribute('value'));

  const skillSet = doc.querySelector('Skills SkillSet') || doc.querySelector('Skills');
  const skills = [...(skillSet?.querySelectorAll(':scope > Skill') || [])].map((s) => ({
    label: s.getAttribute('label') || '',
    slot: s.getAttribute('slot') || '',
    enabled: s.getAttribute('enabled') !== 'false',
    gems: [...s.querySelectorAll('Gem')].map((g) => ({
      name: g.getAttribute('nameSpec') || g.getAttribute('skillId') || '?',
      level: Number(g.getAttribute('level') || 0),
      quality: Number(g.getAttribute('quality') || 0),
      enabled: g.getAttribute('enabled') !== 'false',
      support: /Support/.test(g.getAttribute('gemId') || g.getAttribute('skillId') || ''),
    })),
  }));
  const mainGroup = Number(build?.getAttribute('mainSocketGroup') || 1);

  const itemsEl = doc.querySelector('Items');
  const itemSet = itemsEl?.querySelector('ItemSet') || itemsEl;
  const items = new Map();
  for (const it of itemsEl?.querySelectorAll('Item') || []) items.set(it.getAttribute('id'), parseItem(it.textContent));
  const slots = [...(itemSet?.querySelectorAll(':scope > Slot') || [])]
    .filter((s) => s.getAttribute('itemId') !== '0')
    .map((s) => ({ slot: s.getAttribute('name'), item: items.get(s.getAttribute('itemId')) }))
    .filter((s) => s.item);

  const mastery = new Map();
  for (const m of (spec?.getAttribute('masteryEffects') || '').matchAll(/\{(\d+),(\d+)\}/g)) mastery.set(m[1], m[2]);

  return {
    doc,
    level: Number(build?.getAttribute('level') || 90),
    className: build?.getAttribute('className') || '',
    ascendName: build?.getAttribute('ascendClassName') || '',
    classIndex: Number(spec?.getAttribute('classId') || 0),
    ascIndex: Number(spec?.getAttribute('ascendClassId') || 0),
    treeVersion: spec?.getAttribute('treeVersion') || '',
    nodes: (spec?.getAttribute('nodes') || '').split(',').filter(Boolean),
    mastery,
    stats,
    skills,
    mainGroup,
    slots,
    notes: doc.querySelector('Notes')?.textContent.trim() || '',
    bandit: build?.getAttribute('bandit') || '',
    pantheon: [build?.getAttribute('pantheonMajorGod'), build?.getAttribute('pantheonMinorGod')].filter((x) => x && x !== 'None'),
  };
}

export function parseItem(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const item = { rarity: 'NORMAL', name: '', base: '', mods: [], implicits: [] };
  let i = 0;
  if (/^Rarity:/i.test(lines[0])) { item.rarity = lines[0].split(':')[1].trim().toUpperCase(); i = 1; }
  item.name = lines[i++] || '';
  if (item.rarity === 'RARE' || item.rarity === 'UNIQUE' || item.rarity === 'RELIC') item.base = lines[i++] || '';
  item.flags = [];
  // PoB writes every header line (ilvl, sockets, influences, cluster data...) before "Implicits: N".
  const impAt = lines.findIndex((l, k) => k >= i && /^Implicits:\s*\d+/.test(l));
  const header = impAt >= 0 ? lines.slice(i, impAt) : [];
  item.sockets = header.map((l) => l.match(/^Sockets:\s*(.+)/)?.[1]).find(Boolean) || '';
  const variant = header.map((l) => l.match(/^Selected Variant:\s*(\d+)/)?.[1]).find(Boolean);
  if (impAt >= 0) i = impAt;
  let implicitCount = 0;
  for (; i < lines.length; i++) {
    const l = lines[i];
    const m = l.match(/^Implicits:\s*(\d+)/);
    if (m) { implicitCount = Number(m[1]); continue; }
    if (impAt < 0 && /^(Unique ID|Item Level|LevelReq|Sockets|Quality|Variant|Selected Variant|Has Alt Variant|Prefix|Suffix|Crafted|Catalyst|Talisman Tier|League|Radius|Limited to|[A-Z][a-z]+( [A-Z][a-z]+)? Item$|Armour|Evasion|Energy Shield|Ward|Requires|Intangibility|Cluster Jewel)/.test(l)) continue;
    if (/^(Corrupted|Mirrored|Split|Unmodifiable|[A-Z][a-z]+( [A-Z][a-z]+)? Item)$/.test(l)) { item.flags.push(l); continue; }
    const vm = l.match(/\{variant:([\d,]+)\}/);
    if (vm && variant && !vm[1].split(',').includes(variant)) { if (implicitCount > 0) implicitCount--; continue; }
    const clean = l.replace(/\{[^}]*\}/g, '').trim();
    if (!clean) continue;
    if (implicitCount > 0) { item.implicits.push(clean); implicitCount--; } else item.mods.push(clean);
  }
  return item;
}

// Write the planner's tree back into the build document (or a fresh one) and return the XML string.
export function serializeBuild(base, state, tree) {
  let doc = base?.doc;
  if (!doc) {
    doc = new DOMParser().parseFromString('<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding><Build/><Tree activeSpec="1"><Spec/></Tree></PathOfBuilding>', 'application/xml');
  } else doc = doc.cloneNode(true);
  const cls = tree.classes[state.classIndex];
  const asc = tree.ascendancyList(state.classIndex)[state.ascIndex - 1];
  const build = doc.querySelector('Build');
  build.setAttribute('level', String(state.level));
  build.setAttribute('className', cls.name);
  build.setAttribute('ascendClassName', asc ? asc.name : 'None');
  if (!build.getAttribute('targetVersion')) build.setAttribute('targetVersion', '3_0');
  const treeEl = doc.querySelector('Tree');
  const specs = treeEl.querySelectorAll('Spec');
  const spec = specs[Number(treeEl.getAttribute('activeSpec') || 1) - 1] || specs[0];
  spec.setAttribute('treeVersion', tree.version.replace('.', '_'));
  spec.setAttribute('classId', String(tree.classId(state.classIndex)));
  spec.setAttribute('ascendClassId', String(state.ascIndex));
  // Cluster-jewel nodes (ids >= 65536) live outside the base tree; keep them so the export round-trips.
  const extra = base && base.classIndex === state.classIndex ? base.nodes.filter((id) => !tree.nodes.has(id)) : [];
  const start = tree.classStart.get(state.classIndex)?.id;
  spec.setAttribute('nodes', [...(start ? [start] : []), ...state.alloc, ...extra].join(','));
  spec.setAttribute('masteryEffects', [...state.mastery].filter(([id]) => state.alloc.has(id)).map(([n, e]) => `{${n},${e}}`).join(','));
  spec.querySelector('URL')?.remove(); // stale GGG URL would override our node list
  return new XMLSerializer().serializeToString(doc);
}

// Compact share link: class, ascendancy, level, node ids and mastery picks as uint16s.
// v2 adds one byte per node: weapon set (bits 0-1) and attribute choice (bits 2-3: 1 Str, 2 Dex, 3 Int).
const SHARE_ATTRS = ['', 'Str', 'Dex', 'Int'];
export function packShare(state) {
  const nodes = [...state.alloc].filter((id) => Number(id) < 65536); // cluster-jewel nodes don't fit (and need PoB)
  const mast = [...state.mastery].filter(([id]) => state.alloc.has(id));
  const n = nodes.length, buf = new DataView(new ArrayBuffer(6 + n * 3 + mast.length * 4));
  buf.setUint8(0, 2); buf.setUint8(1, state.classIndex); buf.setUint8(2, state.ascIndex); buf.setUint8(3, state.level);
  buf.setUint16(4, n);
  nodes.forEach((id, i) => {
    buf.setUint16(6 + i * 2, Number(id));
    buf.setUint8(6 + n * 2 + i, (state.ws?.get(id) || 0) | (Math.max(0, SHARE_ATTRS.indexOf(state.attr?.get(id) || '')) << 2));
  });
  mast.forEach(([id, e], i) => { buf.setUint16(6 + n * 3 + i * 4, Number(id)); buf.setUint16(8 + n * 3 + i * 4, Number(e)); });
  let bin = ''; new Uint8Array(buf.buffer).forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Returns the planner's snapshot JSON; reads v1 (no weapon sets or attributes) and v2 links.
export function unpackShare(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const buf = new DataView(Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer);
  const ver = buf.getUint8(0);
  if (ver !== 1 && ver !== 2) throw new Error('versão de link desconhecida');
  const count = buf.getUint16(4);
  const n = [], m = [], w = [], t = [];
  for (let i = 0; i < count; i++) {
    const id = String(buf.getUint16(6 + i * 2));
    n.push(id);
    if (ver === 2) {
      const f = buf.getUint8(6 + count * 2 + i);
      if (f & 3) w.push([id, f & 3]);
      if (f >> 2) t.push([id, SHARE_ATTRS[f >> 2]]);
    }
  }
  for (let o = 6 + count * (ver === 2 ? 3 : 2); o + 4 <= buf.byteLength; o += 4) m.push([String(buf.getUint16(o)), String(buf.getUint16(o + 2))]);
  return JSON.stringify({ c: buf.getUint8(1), a: buf.getUint8(2), l: buf.getUint8(3), n, m, w, t });
}
