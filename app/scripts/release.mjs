// Publishes a new version on GitHub in one command:
//   node app/scripts/release.mjs 0.2.0            (from the repository root or anywhere)
//   node app/scripts/release.mjs 0.2.0 --dry      (everything local, nothing pushed or published)
// Steps: CHANGELOG.md must have a "## 0.2.0" section (its text becomes the release notes); the version goes into
// tauri.conf.json and Cargo.toml; checks run (selfcheck, cargo test); the installer is built (installer.mjs) and copied
// to UmbraForge2-Setup-<version>.exe; a commit "release: v<version>" and the tag v<version> are pushed; the GitHub
// release is created with the installer attached (GitHub CLI, `gh auth login` once).
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [version, ...flags] = process.argv.slice(2);
const dry = flags.includes('--dry');
if (!/^\d+\.\d+\.\d+$/.test(version || '')) { console.error('usage: node app/scripts/release.mjs <x.y.z> [--dry]'); process.exit(1); }

const root = fileURLToPath(new URL('../../', import.meta.url));
const app = join(root, 'app');
const run = (cmd, cwd = root) => { console.log('>', cmd); execSync(cmd, { cwd, stdio: 'inherit' }); };
const out = (cmd) => execSync(cmd, { cwd: root, encoding: 'utf8' }).trim();
const gh = process.env.GH || 'gh';

// 1. clean tree (untracked files are fine) and release notes
if (out('git status --porcelain --untracked-files=no')) { console.error('commit or stash your changes first'); process.exit(1); }
if (out(`git tag --list v${version}`)) { console.error(`tag v${version} already exists`); process.exit(1); }
const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const section = log.split(/^## /m).find((s) => s.startsWith(version + ' ') || s.startsWith(version + '\n'));
if (!section) { console.error(`CHANGELOG.md has no "## ${version}" section`); process.exit(1); }
const notes = section.split('\n').slice(1).join('\n').trim();

// 2. version in the app
const conf = join(app, 'src-tauri', 'tauri.conf.json');
writeFileSync(conf, readFileSync(conf, 'utf8').replace(/"version": "[^"]+"/, `"version": "${version}"`));
const cargo = join(app, 'src-tauri', 'Cargo.toml');
writeFileSync(cargo, readFileSync(cargo, 'utf8').replace(/^version = "[^"]+"/m, `version = "${version}"`));

// 3. checks, 4. installer
run('node tools/selfcheck.mjs');
run('cargo test --lib', join(app, 'src-tauri'));
run('node scripts/installer.mjs', app);
const built = join(app, 'src-tauri', 'target', 'release', 'bundle', 'nsis', `Umbra Forge 2_${version}_x64-setup.exe`);
const asset = join(app, 'src-tauri', 'target', 'release', 'bundle', 'nsis', `UmbraForge2-Setup-${version}.exe`);
copyFileSync(built, asset);

// 5. commit, tag, push, release
run(`git add "${conf}" "${cargo}" app/src-tauri/Cargo.lock`);
// nothing to commit when the app already had this version
if (out(`git diff --cached --name-only`)) run(`git commit -m "release: v${version}"`);
run(`git tag -a v${version} -m "Umbra Forge 2 v${version}"`);
if (dry) { console.log(`dry run: installer at ${asset}; commit and tag v${version} made locally, nothing pushed`); process.exit(0); }
run('git push');
run(`git push origin v${version}`);
const notesFile = join(mkdtempSync(join(tmpdir(), 'umbra-release-')), 'notes.md');
writeFileSync(notesFile, notes + '\n');
run(`"${gh}" release create v${version} "${asset}" --title "Umbra Forge 2 v${version}" --notes-file "${notesFile}"`);
console.log(`released v${version}`);
