// Checks the upstreams of Umbra Forge 2 (docs/automation/upstreams.json) for new releases. Used by the scheduled
// update agent (docs/automation/RUNBOOK.md) and by hand:
//   node tools/upstream_check.mjs                 report; exit 0 = nothing new, 2 = something to do, 1 = error
//   node tools/upstream_check.mjs --json          the same report as JSON
//   node tools/upstream_check.mjs --mark gde=0.6.7   record a version as ported (edits upstreams.json)
//   node tools/upstream_check.mjs --lock | --unlock  one agent run at a time (.auto/lock, stale after 4 h)
// Reads only: GitHub release metadata (gh CLI when logged in, else the public API), the version in the local PoB2
// install's manifest.xml and the thread lists of the official PoE2 forums (kind "news": patch notes and announcements,
// public pages, generic User-Agent, no cookies). It never writes to the PoB2 install.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, appendFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const FILE = join(root, 'docs', 'automation', 'upstreams.json');
const AUTO = join(root, '.auto');
const LOCK = join(AUTO, 'lock');
const args = process.argv.slice(2);

const clean = (v) => String(v ?? '').trim().replace(/^v/i, '');
/** Compares dotted versions numerically (1.10 > 1.9); a missing part counts as 0. */
export function cmpVersion(a, b) {
  const pa = clean(a).split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  const pb = clean(b).split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

function latestRelease(repo) {
  try {
    const out = execFileSync('gh', ['api', `repos/${repo}/releases/latest`, '--jq', '[.tag_name, .published_at, .html_url] | @tsv'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const [tag, date, url] = out.split('\t');
    if (tag) return { tag, version: clean(tag), date, url };
  } catch { /* gh missing or not logged in: public API below */ }
  return null;
}
async function latestReleasePublic(repo) {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'umbra-forge-2-upstream-check' } });
  if (!r.ok) throw new Error(`${repo}: GitHub API ${r.status}`);
  const j = await r.json();
  return { tag: j.tag_name, version: clean(j.tag_name), date: j.published_at, url: j.html_url };
}
function installedPob2() {
  const dir = process.env.POB_DIR || join(process.env.APPDATA || '', 'Path of Building Community (PoE2)');
  try { return readFileSync(join(dir, 'manifest.xml'), 'utf8').match(/<Version number="([^"]+)"/)?.[1] ?? null; } catch { return null; }
}

/** Thread list of an official forum page: [{id, title, date (yyyy-mm-dd), url}]. Exported for the checks. */
export function parseForum(html) {
  const out = [];
  const re = /class="title">\s*<a href="\/forum\/view-thread\/(\d+)">\s*([^<]+?)\s*<\/a>[\s\S]*?post_date">,\s*([^<]+)</g;
  for (let m; (m = re.exec(html));) {
    const t = new Date(m[3].trim() + ' UTC');
    if (Number.isNaN(+t)) continue;
    out.push({ id: m[1], title: m[2].replace(/&amp;/g, '&').replace(/&#039;|&apos;/g, "'").replace(/&quot;/g, '"'), date: t.toISOString().slice(0, 10), url: `https://www.pathofexile.com/forum/view-thread/${m[1]}` });
  }
  return out;
}
async function forumNews(u) {
  const posts = [];
  for (const f of u.forums) {
    const r = await fetch(`https://www.pathofexile.com/forum/view-forum/${f.id}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Accept: 'text/html' } });
    const html = r.ok ? await r.text() : '';
    const list = parseForum(html);
    if (!list.length) throw new Error(`${u.id}: forum ${f.id} unreadable (HTTP ${r.status}${/cloudflare/i.test(html) ? ', Cloudflare challenge' : ''})`);
    for (const p of list) posts.push({ ...p, forum: f.name });
  }
  const fresh = posts.filter((p) => p.date > u.ported).sort((a, b) => b.date.localeCompare(a.date));
  const latest = posts.reduce((a, p) => (p.date > a ? p.date : a), u.ported);
  return { latest, fresh };
}

function lock() {
  mkdirSync(AUTO, { recursive: true });
  if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 4 * 3600e3) { console.log('locked: another update run is active (' + readFileSync(LOCK, 'utf8').trim() + ')'); process.exit(3); }
  writeFileSync(LOCK, new Date().toISOString());
  console.log('lock taken');
}

async function main() {
  if (args[0] === '--lock') return lock();
  if (args[0] === '--unlock') { rmSync(LOCK, { force: true }); console.log('lock released'); return; }
  const data = JSON.parse(readFileSync(FILE, 'utf8'));
  if (args[0] === '--mark') {
    const [id, version] = String(args[1] ?? '').split('=');
    const u = data.upstreams.find((x) => x.id === id);
    if (!u || !version) { console.error('usage: --mark <id>=<version>; ids: ' + data.upstreams.map((x) => x.id).join(', ')); process.exit(1); }
    u.ported = clean(version);
    writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n');
    console.log(`${id} marked as ported at ${u.ported}`);
    return;
  }
  const report = [];
  for (const u of data.upstreams) {
    if (u.kind === 'news') {
      try {
        const { latest, fresh } = await forumNews(u);
        report.push({ id: u.id, name: u.name, kind: u.kind, ported: u.ported, latest, url: u.url, status: fresh.length ? 'news' : 'up-to-date', posts: fresh });
      } catch (e) {
        // the site sits behind Cloudflare: a blocked read is reported, not fatal for the other upstreams
        report.push({ id: u.id, name: u.name, kind: u.kind, ported: u.ported, latest: '?', url: u.url, status: 'unreachable', error: String(e.message) });
      }
      continue;
    }
    const rel = latestRelease(u.repo) ?? await latestReleasePublic(u.repo);
    const row = { id: u.id, name: u.name, repo: u.repo, kind: u.kind, ported: u.ported, latest: rel.version, date: rel.date, url: rel.url, status: 'up-to-date' };
    if (u.kind === 'engine') {
      row.installed = installedPob2();
      // the engine comes from the local install, which only PoB2 itself updates (the player opens PoB2)
      if (row.installed && cmpVersion(row.installed, u.ported) > 0) row.status = 'engine-ready';
      else if (cmpVersion(rel.version, row.installed ?? u.ported) > 0) row.status = 'install-behind';
    } else if (cmpVersion(rel.version, u.ported) > 0) row.status = 'new';
    report.push(row);
  }
  const todo = report.filter((r) => r.status !== 'up-to-date' && r.status !== 'unreachable');
  mkdirSync(AUTO, { recursive: true });
  appendFileSync(join(AUTO, 'checks.log'), `${new Date().toISOString()} ${report.map((r) => `${r.id}=${r.status}:${r.latest}`).join(' ')}\n`);
  if (args.includes('--json')) console.log(JSON.stringify({ todo: todo.length, report }, null, 2));
  else for (const r of report) {
    console.log(`${r.status.padEnd(14)} ${r.name}: ported ${r.ported}, latest ${r.latest}${r.installed ? `, installed ${r.installed}` : ''}${r.status !== 'up-to-date' ? `  ${r.url}` : ''}`);
    for (const p of r.posts ?? []) console.log(`               ${p.date} [${p.forum}] ${p.title}  ${p.url}`);
    if (r.error) console.log(`               ${r.error}`);
  }
  process.exitCode = todo.length ? 2 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
