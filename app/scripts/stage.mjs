// Copies the UI (forge/) and the assets it loads into app/dist, the folder Tauri embeds in the release build.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const p of ['forge', 'assets/tree', 'assets/atlas', 'assets/web', 'assets/icons']) cpSync(join(root, p), join(dist, p), { recursive: true });
console.log('staged UI into', dist);
// Patch-day overrides ship only when active-capable (a VERSION file); Task 12 copies them next to the exe.
const overrides = fileURLToPath(new URL('../engine/overrides/', import.meta.url));
if (existsSync(join(overrides, 'VERSION'))) { cpSync(overrides, join(dist, '../overrides'), { recursive: true }); console.log('staged overrides'); }
