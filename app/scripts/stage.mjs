// Copies the UI (forge/) and the assets it loads into app/dist, the folder Tauri embeds in the release build.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const p of ['forge', 'assets/tree', 'assets/web', 'assets/icons', 'assets/gde']) cpSync(join(root, p), join(dist, p), { recursive: true });
console.log('staged UI into', dist);
// Patch-day overrides ship only when active-capable (a VERSION file). Staged to app/overrides (git-ignored);
// the portable/release must place that folder beside umbra-forge-2.exe, where default_overrides_dir looks.
const overrides = fileURLToPath(new URL('../engine/overrides/', import.meta.url));
const staged = fileURLToPath(new URL('../overrides/', import.meta.url));
rmSync(staged, { recursive: true, force: true });
if (existsSync(join(overrides, 'VERSION'))) { cpSync(overrides, staged, { recursive: true }); console.log('staged overrides into', staged); }
