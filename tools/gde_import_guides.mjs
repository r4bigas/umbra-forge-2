// Imports Guia do Exilado's guides (content/guides/<id>/pt.json, en.json and images, MIT) into the Guias tab:
//   node tools/gde_import_guides.mjs <path to a guia-do-exilado checkout>
// Writes forge/js/gde/guides-content.js (both languages, the authors' working notes left out) and copies each guide's
// cover and pictures to assets/gde/guides/<id>/. "craft-basico" is skipped: the app keeps its own copy in
// guides-data.js, with the craft simulator inside the guide. Creators keep only their display name. The text names this
// app instead of GdE where it describes a feature both have (Regex, Campanha, the F6 menu, GdE's Loot Filter tab, which
// is Ferramentas → Filtro de itens here and writes UmbraForge.filter).
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src || !existsSync(join(src, 'content', 'guides'))) { console.error('usage: node tools/gde_import_guides.mjs <guia-do-exilado checkout>'); process.exit(1); }
const root = fileURLToPath(new URL('../', import.meta.url));
const SKIP = new Set(['craft-basico']);
// [pattern, replacement] applied to every text, in order
const TEXT_EDITS = [
  // GdE's Loot Filter tab is a tool here (forge/js/gde/lootfilter.js), the folder is pasted, and the update notice is a banner
  [/na aba Filtro do Guia do Exilado/g, 'em Ferramentas → Filtro de itens'],
  [/a aba Filtro do Guia do Exilado/g, 'o Filtro de itens do Umbra Forge'],
  [/um \*\*ponto laranja\*\* aparece na aba \*\*Filtro\*\*/g, 'aparece um aviso no topo de **Ferramentas → Filtro de itens**'],
  [/Abra a aba \*\*Filtro\*\*/g, 'Abra **Ferramentas → Filtro de itens**'],
  [/Como funciona a aba Filtro\?/g, 'Como funciona o Filtro de itens?'],
  [/Como fazer na aba Filtro/g, 'Como fazer no Filtro de itens'],
  [/Abrir a aba Filtro/g, 'Abrir o Filtro de itens'],
  [/está no OneDrive\), use \*\*Escolher pasta\*\*/g, 'está no OneDrive), cole o caminho da pasta e use **Escolher pasta**'],
  [/in the Loot Filter tab of Guia do Exilado/g, 'in Tools → Loot filter'],
  [/the Loot Filter tab of Guia do Exilado/g, "Umbra Forge's Loot filter tool"],
  [/an \*\*orange dot\*\* appears on the \*\*Loot Filter\*\* tab/g, 'a notice shows at the top of **Tools → Loot filter**'],
  [/Open the \*\*Loot Filter\*\* tab/g, 'Open **Tools → Loot filter**'],
  [/How does the Loot Filter tab work\?/g, 'How does the Loot filter tool work?'],
  [/How to do it in the Loot Filter tab/g, 'How to do it in the Loot filter tool'],
  [/Open the Loot Filter tab/g, 'Open the Loot filter tool'],
  [/is on OneDrive\), use \*\*Choose folder\*\*/g, 'is on OneDrive), paste the folder path and use **Choose folder**'],
  [/GuiaDoExilado/g, 'UmbraForge'],
  [/Guia do Exilado/g, 'Umbra Forge'],
  [/\b(o|do|pelo) Guia\b/g, '$1 app'],
  [/\bthe Guide\b/g, 'the app'],
  [/\bThe Guide\b/g, 'The app'],
];
const edit = (text) => TEXT_EDITS.reduce((t, [re, to]) => t.replace(re, to), text);
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

const creators = {};
const cdir = join(src, 'content', 'creators');
for (const f of existsSync(cdir) ? readdirSync(cdir) : []) if (f.endsWith('.json')) { const c = json(join(cdir, f)); creators[c.id] = c.name; }

/** Image blocks and covers point at assets/gde/guides/<id>/<file>. */
function rewrite(o, id) {
  if (Array.isArray(o)) return o.map((x) => rewrite(x, id));
  if (typeof o === 'string') return edit(o);
  if (!o || typeof o !== 'object') return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) out[k] = rewrite(v, id);
  if (out.t === 'image' && typeof out.src === 'string' && !out.src.includes('/')) out.src = `guides/${id}/${out.src}`;
  if (out.t === 'video' && typeof out.thumb === 'string' && !out.thumb.includes('/')) out.thumb = `guides/${id}/${out.thumb}`;
  return out;
}

const guides = [];
for (const id of readdirSync(join(src, 'content', 'guides')).sort()) {
  if (SKIP.has(id)) continue;
  const dir = join(src, 'content', 'guides', id);
  const out = { id, order: 0, creator: '', pt: null, en: null };
  for (const lang of ['pt', 'en']) {
    const g = json(join(dir, `${lang}.json`));
    if (g.id !== id) throw new Error(`${id}/${lang}.json has id ${g.id}`);
    out.order = g.order ?? 999;
    out.creator = creators[g.creator] ?? g.creator ?? '';
    const { format, order, notes, creator, ...rest } = g;
    out[lang] = rewrite({ ...rest, cover: g.cover ? `guides/${id}/${g.cover}` : '' }, id);
  }
  const files = readdirSync(dir).filter((f) => !f.endsWith('.json'));
  mkdirSync(join(root, 'assets', 'gde', 'guides', id), { recursive: true });
  for (const f of files) copyFileSync(join(dir, f), join(root, 'assets', 'gde', 'guides', id, f));
  guides.push(out);
}
guides.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

const version = (() => { try { return json(join(src, 'package.json')).version; } catch { return '?'; } })();
writeFileSync(join(root, 'forge', 'js', 'gde', 'guides-content.js'),
  `// Guides of the Guias tab from Guia do Exilado ${version} (content/guides, MIT), in Portuguese (pt) and English (en).\n`
  + '// Generated by tools/gde_import_guides.mjs: do not edit by hand, import again. Block types: see guides.js.\n'
  + `export const GDE_GUIDES = ${JSON.stringify(guides, null, 1)};\n`);
console.log(`imported ${guides.length} guides from Guia do Exilado ${version}`);
