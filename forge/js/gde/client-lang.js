// Game client language (GdE 0.6.6 "Idioma do jogo"): the game's search box and the copied item text follow the
// client's language, not the app's. Searches (vendor, library, tablets/relics/bases, waystones) are built in the client
// language, and items copied on a Portuguese client are translated to English before they are read (item-lang.js).
// The player's choice wins; without one, the first Portuguese item copied in the game sets it ("detected"), and before
// that the app's mode 'pt' suggests Portuguese. Kept in localStorage, shared by the main window and the overlays.
import { load, save } from './store.js';
import { getLang } from '../i18n.js';
import { buildDicts, buildNameMap, buildStatMap, isPtItemText, translateItemText } from './item-lang.js';

export const CLIENT_LANGS = ['en', 'pt'];
/** 'en' | 'pt': the language the searches are built for. */
export function clientLang() {
  const chosen = load('client.lang', '');
  if (CLIENT_LANGS.includes(chosen)) return chosen;
  const seen = load('client.detected', '');
  if (CLIENT_LANGS.includes(seen)) return seen;
  return getLang() === 'pt' ? 'pt' : 'en';
}
export const clientLangChosen = () => CLIENT_LANGS.includes(load('client.lang', ''));
export function setClientLang(v) { save('client.lang', CLIENT_LANGS.includes(v) ? v : ''); }

/** A copied item tells the client language (only remembered while the player has not chosen one). */
export function noticeItem(raw) {
  const pt = isPtItemText(raw ?? '');
  if (/^Item Class: /m.test(raw ?? '') || pt) save('client.detected', pt ? 'pt' : 'en');
  return pt;
}

// ---------------------------------------------------------------- Portuguese item text -> English
let dicts = null;
let loading = null;
/** Loads the dictionaries once (trade site lists in English and Portuguese, poe2db names); returns an error or null. */
export function loadPtDicts(native) {
  if (dicts) return Promise.resolve(null);
  loading ??= (async () => {
    try {
      const [en, pt, names] = await Promise.all([
        native.call('price_data'),
        native.call('price_data_pt'),
        fetch('../assets/gde/names-pt.json').then((r) => r.json()).catch(() => ({})),
      ]);
      const tradeNames = buildNameMap(en.items ?? [], pt.items ?? [], en.static ?? [], pt.static ?? []);
      dicts = buildDicts(names, buildStatMap(pt.stats ?? [], en.stats ?? []), tradeNames);
      return null;
    } catch (e) {
      return String(e?.message || e);
    } finally {
      loading = null;
    }
  })();
  return loading;
}
export const ptReady = () => !!dicts;
/** English text right away when the dictionaries are ready (else the text as it came). */
export const toEnglish = (raw) => (dicts && isPtItemText(raw) ? translateItemText(raw, dicts) : raw);
/** English text, loading the dictionaries first when the item is Portuguese. { text, pt, error } */
export async function toEnglishAsync(raw, native) {
  const pt = noticeItem(raw);
  if (!pt) return { text: raw, pt: false, error: null };
  const error = await loadPtDicts(native);
  return { text: toEnglish(raw), pt: true, error };
}
/** For tests: dictionaries built elsewhere. */
export function _setDicts(d) { dicts = d; }
