// Bridge to Path of Building's own engine, available when running inside the Umbra Forge desktop app (Tauri).
// In the browser `engine` is null and the planner falls back to its tree-only estimates.
// Dev server (cargo run --example serve, port 8741) exposes the same engine over HTTP.
const httpInvoke = location.port === '8741' && (async (_, { method, args }) => {
  const r = await fetch('/pob', { method: 'POST', body: JSON.stringify({ method, args }) });
  if (!r.ok) throw new Error(await r.text());
  return r.text();
});
const invoke = window.__TAURI__?.core?.invoke || httpInvoke;

// Calls are serialised: the engine is single-threaded and later calls depend on earlier ones.
let chain = Promise.resolve();
// Calls given a `latest` key are dropped (resolve null) if a newer call with the same key was queued
// before their turn, so fast hovering or clicking never piles stale work in front of the current one.
const newest = new Map();

export const engine = invoke ? {
  call(method, args = {}, latest) {
    const ticket = {};
    if (latest) newest.set(latest, ticket);
    const p = chain.then(() => (latest && newest.get(latest) !== ticket ? 'null'
      : invoke('pob', { method, args: JSON.stringify(args) }))).then((res) => JSON.parse(res));
    chain = p.catch(() => {});
    return p;
  },
} : null;
