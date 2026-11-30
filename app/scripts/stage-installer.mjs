// Prepares what the installer ships besides the exe (app/bundle, git-ignored), from the PoB2 install on this machine:
//  - bundle/runtime: the DLLs the exe needs to start: PoB2's LuaJIT (lua51.dll, linked at load time) and the Visual C++
//    runtime it was built with (vcruntime140*, msvcp140*), deployed app-locally so no VC++ Redistributable is needed;
//  - bundle/pob2: a copy of Path of Building Community (PoE2) (MIT, LICENSE.md kept) for machines without PoB2. The engine
//    uses it only when %APPDATA%\Path of Building Community (PoE2) is missing (engine.rs default_pob_dir). Left out: the
//    passive tree art (png/jpg/dds textures, ~350 MB; the engine is headless) and PoB's own executables.
// Run by scripts/installer.mjs. POB_DIR points at another PoB2 folder.
import { cpSync, rmSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, extname, relative } from 'node:path';

const pob = process.env.POB_DIR || join(process.env.APPDATA || '', 'Path of Building Community (PoE2)');
if (!existsSync(join(pob, 'Launch.lua'))) { console.error('PoB2 not found in', pob); process.exit(1); }
const out = fileURLToPath(new URL('../bundle/', import.meta.url));
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'runtime'), { recursive: true });

const RUNTIME = ['lua51.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'concrt140.dll'];
for (const f of RUNTIME) {
  if (!existsSync(join(pob, f))) { console.error('missing', f, 'in', pob); process.exit(1); }
  cpSync(join(pob, f), join(out, 'runtime', f));
}

const SKIP_EXT = new Set(['.exe']);
const TREE_ART = new Set(['.png', '.jpg', '.jpeg', '.zst', '.dds', '.webp']);
let files = 0, bytes = 0;
cpSync(pob, join(out, 'pob2'), {
  recursive: true,
  filter: (src) => {
    const rel = relative(pob, src).replace(/\\/g, '/');
    if (!rel) return true;
    if (statSync(src).isDirectory()) return rel !== 'Builds';
    const ext = extname(src).toLowerCase();
    if (SKIP_EXT.has(ext)) return false;
    if (rel.startsWith('TreeData/') && TREE_ART.has(ext)) return false;
    files += 1; bytes += statSync(src).size;
    return true;
  },
});
const count = (d) => readdirSync(d).length;
console.log(`staged runtime (${count(join(out, 'runtime'))} DLLs) and pob2 (${files} files, ${(bytes / 1048576).toFixed(1)} MB) into ${out}`);
