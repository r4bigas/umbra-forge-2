// Saved settings for the Exilado tools (ported from Guia do Exilado's ConfigService): JSON in localStorage,
// keys prefixed "gde.". Storage can be missing or full (private window, blocked site data): reads fall back,
// writes are dropped.
const PREFIX = 'gde.';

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
    return true;
  } catch {
    return false;
  }
}
