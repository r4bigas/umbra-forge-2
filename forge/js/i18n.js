// App language for Umbra Forge 2 (build planner, Exilado tabs, overlays). Three modes, saved in localStorage
// 'umbra-forge:lang':
//   'en'     English UI, English game terms
//   'pt'     Portuguese UI, Portuguese game terms where poe2db has the official pt-BR name (assets/gde/names-pt.json)
//   'pt-en'  Portuguese UI, English game terms (default: most Brazilian players run the English client)
// PoB2 engine text (calc labels, stat lines, PoB popups) is English in every mode; only Umbra's own text follows this.
//
// API:
//   t(key, vars)          UI string from i18n/en.js (mode 'en') or i18n/pt.js; '{name}' is replaced by vars.name.
//                         Unknown key: returns the key (console.warn once on a dev host). Strings may hold HTML:
//                         escape vars before passing them into such keys.
//   tp(key, n, vars)      plural: key.one when n === 1, else key.other; vars.n = n
//   gameName(en, kind)    game name (item, base, unique, area, class, monster) as the game shows it in this mode
//   term(key, fallback)   rarity / category / class / element / attribute term (i18n/terms.js)
//   localize(text)        free text: swaps the game names it cites to pt in mode 'pt'
//   onLangChange(fn)      fn(mode) after a change (and after names-pt.json arrives); returns an unsubscribe
//   applyI18n(root)       fills [data-i18n] (text), [data-i18n-html], [data-i18n-title], [data-i18n-aria],
//                         [data-i18n-ph] (placeholder), [data-i18n-content] (meta) from t()
// Key naming: '<area>.<name>' in camelCase. main.js owns app./lang./bar./nav./view./side./tree./tip./pop./toast./
// import./builds./save./common./boot./build.; Task 2 views use 'v.<view>.<name>' (v.items.*, v.calcs.*...),
// Task 3 Exilado tabs keep Guia do Exilado's own keys (regex.*, maps.*, economy.*, guides.*, tools.*...).
import PT from './i18n/pt.js';
import EN from './i18n/en.js';
import { GAME_TERMS } from './i18n/terms.js';
import { resolveGameMarkers } from './i18n/game-markers.js';

export const LANGS = ['en', 'pt', 'pt-en'];
// each mode labelled in its own language
export const LANG_NAMES = { en: 'English', pt: 'Português', 'pt-en': 'Português (termos do jogo em inglês)' };
export const DEFAULT_LANG = 'pt-en';
const KEY = 'umbra-forge:lang';
const NAME_KINDS = ['classes', 'bases', 'uniques', 'areas', 'items', 'monsters'];
const hasDoc = typeof document !== 'undefined';
const DEV = typeof location === 'undefined' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

let mode = DEFAULT_LANG;
try { const s = localStorage.getItem(KEY); if (LANGS.includes(s)) mode = s; } catch { /* storage unavailable (node, private mode) */ }
let names = null, pairs = null, loading = null;
const listeners = new Set();
const warned = new Set();

export const getLang = () => mode;
export const uiLang = () => (mode === 'en' ? 'en' : 'pt');
export const locale = () => (mode === 'en' ? 'en-US' : 'pt-BR');

export async function setLang(m) {
  if (!LANGS.includes(m)) throw new Error('unknown language mode: ' + m);
  mode = m;
  try { localStorage.setItem(KEY, m); } catch { /* storage unavailable */ }
  if (m === 'pt') await loadNames();
  if (hasDoc) applyI18n();
  emit();
}

export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { for (const fn of listeners) { try { fn(mode); } catch (e) { console.error(e); } } }

export function t(key, vars) {
  let s = (mode === 'en' ? EN : PT)[key];
  if (s === undefined) {
    if (DEV && !warned.has(key)) { warned.add(key); console.warn('i18n: missing key', key); }
    s = key;
  }
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  // GdE 0.6 sentences carry game terms as {g:key:forms} and item names as {n:English name}
  return s.includes('{g:') || s.includes('{n:') ? resolveGameMarkers(s, mode === 'pt' ? 'pt' : 'en', mode === 'en' ? 'en' : 'pt-BR', (en) => gameName(en)) : s;
}
export const tp = (key, n, vars) => t(`${key}.${n === 1 ? 'one' : 'other'}`, { ...vars, n });

export function term(key, fallback = key) {
  const g = GAME_TERMS[key];
  return g ? (mode === 'pt' ? g.pt : g.en) : fallback;
}

export function gameName(en, kind) {
  if (mode !== 'pt' || !names || !en) return en;
  if (kind) return names[kind]?.[en] ?? en;
  return names.uniques[en] ?? names.items[en] ?? names.monsters[en] ?? names.bases[en] ?? names.classes[en] ?? names.areas[en] ?? en;
}

export function localize(text) {
  if (!text || mode !== 'pt' || !names) return text;
  if (!pairs) {
    // longest names first, whole words only (GdE DataService.localize)
    const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    pairs = [];
    for (const d of [names.areas, names.monsters, names.items, names.uniques])
      for (const [en, pt] of Object.entries(d)) if (en.length > 3 && pt && pt !== en) pairs.push([en, pt]);
    pairs = pairs.sort((a, b) => b[0].length - a[0].length)
      .map(([en, pt]) => ({ en, pt, re: new RegExp('(^|[^\\p{L}])' + rx(en) + '(?![\\p{L}])', 'gu') }));
  }
  let out = text;
  for (const { en, pt, re } of pairs) if (out.includes(en)) out = out.replace(re, (_m, pre) => pre + pt);
  return out;
}

// names-pt.json (poe2db pt-BR names) is only fetched in mode 'pt'
export function setNames(n) {
  names = Object.fromEntries(NAME_KINDS.map((k) => [k, n?.[k] ?? {}]));
  pairs = null;
}
function loadNames() {
  if (names) return Promise.resolve();
  return (loading ||= fetch(new URL('../../assets/gde/names-pt.json', import.meta.url))
    .then((r) => r.json()).then(setNames)
    .catch((e) => { loading = null; console.warn('i18n: names-pt.json unavailable, game names stay English', e); }));
}

export function applyI18n(root = document) {
  if (root === document) document.documentElement.lang = mode === 'en' ? 'en' : 'pt-BR';
  for (const el of root.querySelectorAll('[data-i18n]')) {
    // keep child elements (icons, <code>): replace the element's own text node
    const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    const v = t(el.dataset.i18n);
    if (tn) tn.textContent = v; else if (el.children.length) el.append(v); else el.textContent = v;
  }
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const [prop, sel, attr] of [['i18nTitle', 'title', 'title'], ['i18nAria', 'aria', 'aria-label'], ['i18nPh', 'ph', 'placeholder'], ['i18nContent', 'content', 'content']])
    for (const el of root.querySelectorAll(`[data-i18n-${sel}]`)) el.setAttribute(attr, t(el.dataset[prop]));
}

if (hasDoc) document.documentElement.lang = mode === 'en' ? 'en' : 'pt-BR';
if (mode === 'pt') loadNames().then(emit);
