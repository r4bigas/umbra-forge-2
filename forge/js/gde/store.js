// Saved settings for the Exilado tools (ported from Guia do Exilado's ConfigService): JSON in localStorage,
// keys prefixed "gde.". Storage can be missing or full (private window, blocked site data): reads fall back,
// writes are dropped.
const PREFIX = 'gde.';
// lists the overlays mirrored to OBS read (native/obs.rs WHITELIST): a change goes to the local OBS stream too
export const OBS_KEYS = ['macros.v1', 'regex.saved', 'regex.quick', 'mapinfo'];
export function obsPush(fullKey, value) {
  const tauri = globalThis.__TAURI__;
  if (tauri) tauri.core.invoke('native', { cmd: 'obs_store', args: JSON.stringify({ key: fullKey, value }) }).catch(() => {});
}

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const v = JSON.parse(raw);
    // corrupt or old data of another shape falls back instead of breaking the tab
    const kind = (x) => (x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x);
    return fallback == null || kind(v) === kind(fallback) ? v : fallback;
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    if (OBS_KEYS.includes(key)) obsPush(PREFIX + key, value);
    return true;
  } catch {
    return false;
  }
}
