// Saved settings for the Exilado tools (ported from Guia do Exilado's ConfigService): JSON in localStorage,
// keys prefixed "gde.". Storage can be missing or full (private window, blocked site data): reads fall back,
// writes are dropped.
const PREFIX = 'gde.';

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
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
