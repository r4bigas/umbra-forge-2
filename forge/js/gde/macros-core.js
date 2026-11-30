// Chat macros and quick regex data shared by the Ferramentas tab, the settings and the in-game menus (overlays), ported
// from Guia do Exilado (MIT: config.service.ts macros / regex.quick, core/macro-icons.ts). Kept in localStorage
// (store.js), which the overlay windows share with the main window.
import { load, save } from './store.js';
import { t } from '../i18n.js';

export const MAX_MACROS = 9;
/** Icons a player may pick for a macro (icons.js names). */
export const MACRO_ICONS = ['house', 'logout', 'bellOff', 'moon', 'timer', 'skull', 'chat', 'star', 'sword', 'heart', 'gem', 'compass'];
/** GdE defaults; labels in the UI language at first use (then they are the player's data). */
const defaults = () => [
  { id: 'm-hideout', label: 'Hideout', command: '/hideout' },
  { id: 'm-exit', label: t('mac.x.exit'), command: '/exit' },
  { id: 'm-dnd', label: t('mac.x.dnd'), command: '/dnd' },
  { id: 'm-afk', label: 'AFK', command: '/afk' },
  { id: 'm-played', label: t('mac.x.played'), command: '/played' },
  { id: 'm-deaths', label: t('mac.x.deaths'), command: '/deaths' },
];

export function getMacros() {
  const raw = load('macros.v1', null);
  if (!raw || !Array.isArray(raw.items)) { const items = defaults(); save('macros.v1', { items }); return items; }
  return raw.items.filter((m) => m && typeof m.command === 'string' && m.command.trim()).slice(0, MAX_MACROS);
}
export const setMacros = (items) => save('macros.v1', { items: items.slice(0, MAX_MACROS) });

/** Macro icon: the chosen one or a guess from the command (/hideout, /exit, /dnd...). */
export function macroIcon(m) {
  if (m.icon) return m.icon;
  const c = (m.command || '').trim().toLowerCase();
  if (/^\/hideout/.test(c)) return 'house';
  if (/^\/(exit|kick|logout)/.test(c)) return 'logout';
  if (/^\/dnd/.test(c)) return 'bellOff';
  if (/^\/afk/.test(c)) return 'moon';
  if (/^\/(played|age)/.test(c)) return 'timer';
  if (/^\/deaths?/.test(c)) return 'skull';
  return 'chat';
}
const KNOWN = ['/hideout', '/exit', '/dnd', '/afk', '/played', '/deaths'];
/** Description: the player's or a default one for known commands (GdE macros.d.*). */
export function macroDesc(m) {
  if (m.desc) return m.desc;
  const c = (m.command || '').trim().toLowerCase();
  return KNOWN.includes(c) ? t('macros.d.' + c) : '';
}

export const QUICK_DEFAULTS = { onlyFavorites: true, closeAfter: true, remember: true, autoPaste: true, lastId: null };
export const quickCfg = () => ({ ...QUICK_DEFAULTS, ...load('regex.quick', {}) });
export const setQuick = (patch) => save('regex.quick', { ...quickCfg(), ...patch });

/** Quick menu entries: saved searches (favourites only when that is on and there are any), up to 9 (GdE regexItems). */
export function quickItems() {
  const q = quickCfg();
  let list = load('regex.saved', []).filter((s) => s && Array.isArray(s.variants) && s.variants.some((v) => typeof v === 'string' && v));
  if (q.onlyFavorites) { const favs = list.filter((s) => s.fav); if (favs.length) list = favs; }
  return list.slice(0, 9).map((s) => ({ id: String(s.id), name: String(s.name || '').slice(0, 60), variants: s.variants.filter((v) => typeof v === 'string' && v).slice(0, 10).map((v) => v.slice(0, 500)) }));
}
