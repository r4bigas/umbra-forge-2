// Builds the Windows installer (NSIS): stages the PoB2 runtime and VC++ DLLs (stage-installer.mjs), then runs the
// Tauri build with src-tauri/tauri.installer.json over tauri.conf.json (UI staging runs as beforeBuildCommand).
// Output: app/src-tauri/target/release/bundle/nsis/Umbra Forge 2_<version>_x64-setup.exe
// The installer carries the app, PoB2's LuaJIT + the Visual C++ runtime, a PoB2 copy (used only without PoB2 installed)
// and the WebView2 offline installer (run only when WebView2 is missing). The first build downloads NSIS and the
// WebView2 offline installer (Tauri CLI).
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
execSync('node scripts/stage-installer.mjs', { cwd: app, stdio: 'inherit' });
execSync('npx --yes @tauri-apps/cli@2 build --bundles nsis --config src-tauri/tauri.installer.json', { cwd: app, stdio: 'inherit' });
