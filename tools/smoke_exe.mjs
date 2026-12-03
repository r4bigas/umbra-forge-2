// Smoke test of the built app (release exe): starts it with WebView2 remote debugging on 127.0.0.1:9333, opens every
// tab of both groups and the help center, and fails on page exceptions, console errors or a wrong version. Closes the
// app at the end. Used by the update agent before publishing (docs/automation/RUNBOOK.md).
//   node tools/smoke_exe.mjs [expectedVersion]
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const exe = join(root, 'app', 'src-tauri', 'target', 'release', 'umbra-forge-2.exe');
const expected = process.argv[2] || '';
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const app = spawn(exe, [], { cwd: join(root, 'app', 'src-tauri'), env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` }, stdio: 'ignore' });
let failed = false;
const fail = (m) => { failed = true; console.error('FAIL', m); };

try {
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ }
  }
  if (!target) throw new Error('the app did not open a debuggable page in 30 s');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const run = async (js) => (await send('Runtime.evaluate', { expression: `(async () => { ${js} })()`, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send('Runtime.enable');
  await sleep(4000); // engine boot

  const res = await run(`
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = { tabs: [], empty: [] };
    for (const g of ['build', 'gde']) {
      document.querySelector('[data-tabgroup="' + g + '"]')?.click(); await wait(300);
      for (const b of document.querySelectorAll('.tabs [data-goto]')) {
        if (b.offsetParent === null) continue; // hidden in this mode or group
        b.click(); await wait(700);
        const v = document.getElementById('view-' + b.dataset.goto);
        out.tabs.push(b.dataset.goto);
        if (v && !v.textContent.trim() && !v.querySelector('canvas')) out.empty.push(b.dataset.goto);
      }
    }
    document.getElementById('help-btn')?.click(); await wait(1500);
    out.foot = document.querySelector('.hp-foot')?.textContent ?? '';
    document.getElementById('help-dialog')?.close();
    return out;`);
  console.log(`tabs opened: ${res?.tabs?.join(', ')}`);
  if (!res?.tabs?.length) fail('no tab could be opened');
  if (res?.empty?.length) fail('empty tabs: ' + res.empty.join(', '));
  if (expected && !res?.foot?.includes(expected)) fail(`help center shows "${res?.foot}", expected version ${expected}`);
  for (const e of errors) fail('page error: ' + String(e).split('\n')[0]);
  ws.close();
} catch (e) {
  fail(e.message);
} finally {
  app.kill();
  await sleep(500);
}
console.log(failed ? 'smoke test FAILED' : 'smoke test ok');
process.exit(failed ? 1 : 0);
