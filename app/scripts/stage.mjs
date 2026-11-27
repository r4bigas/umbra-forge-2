// Copies the UI (forge/) and the assets it loads into app/dist, the folder Tauri embeds in the release build.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const p of ['forge', 'assets/tree', 'assets/atlas', 'assets/web', 'assets/icons']) cpSync(join(root, p), join(dist, p), { recursive: true });
console.log('staged UI into', dist);
