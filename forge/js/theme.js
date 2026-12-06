// App colour theme (forge/themes.css), saved in localStorage 'umbra-forge:theme'. Applied as <html data-theme>,
// with no attribute for the default dark theme. index.html sets it before first paint; overlay windows import this
// module and follow changes made in the main window through the 'storage' event.
const KEY = 'umbra-forge:theme';
// [id, i18n key of its name, swatch colours (ground, accent) for the menu]
export const THEMES = [
  ['dark', 'theme.dark', ['oklch(15% 0.002 286)', 'oklch(96.2% 0.003 286)']],
  ['light', 'theme.light', ['oklch(97.6% 0.008 65)', 'oklch(43.3% 0.075 267)']],
  ['wraeclast', 'theme.wraeclast', ['oklch(29.5% 0.042 258)', 'oklch(76% 0.09 72)']],
  ['abyss', 'theme.abyss', ['oklch(14.5% 0.016 168)', 'oklch(74% 0.09 107)']],
  ['breach', 'theme.breach', ['oklch(16% 0.03 278)', 'oklch(77% 0.08 20)']],
  ['ritual', 'theme.ritual', ['oklch(15% 0.02 340)', 'oklch(68% 0.1 27)']],
];
const IDS = new Set(THEMES.map(([id]) => id));
const listeners = new Set();

export function getTheme() {
  try { const v = localStorage.getItem(KEY); return IDS.has(v) ? v : 'dark'; } catch { return 'dark'; }
}

function apply(id) {
  if (id === 'dark') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = id;
}

export function setTheme(id) {
  if (!IDS.has(id)) return;
  try { localStorage.setItem(KEY, id); } catch { /* storage unavailable: this session only */ }
  apply(id);
  for (const fn of listeners) fn(id);
}

/** fn(id) after a theme change; returns an unsubscribe. */
export function onThemeChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

apply(getTheme());
window.addEventListener('storage', (e) => { if (e.key === KEY) { apply(getTheme()); for (const fn of listeners) fn(getTheme()); } });
