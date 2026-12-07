// Guias tab logic without the DOM (ported from Guia do Exilado 0.8.0: guides-index.ts, guide-code, guides.state).
// The library joins the app's own "Craft básico" (guides-data.js, with the simulator) with the guides imported from
// GdE (guides-content.js, Portuguese and English), in GdE's order.
import { GUIDES } from './guides-data.js';
import { GDE_GUIDES } from './guides-content.js';

/** GdE's order of the guides the app keeps in guides-data.js (content/guides/<id>/pt.json "order"). */
const OWN_ORDER = { 'craft-basico': 40 };

/**
 * Guide list for the interface language ('en' uses GdE's English text; "Craft básico" stays in Portuguese). A guide
 * with "about" blocks starts with an "about" chapter (GdE's step 00) holding its description and those blocks.
 */
export function guidesFor(lang, aboutTitle = 'Sobre') {
  const own = GUIDES.map((g) => ({ ...g, order: OWN_ORDER[g.id] ?? 0, creator: g.creator ?? '' }));
  const gde = GDE_GUIDES.map((x) => {
    const g = x[lang === 'en' ? 'en' : 'pt'];
    const about = Array.isArray(g.about) && g.about.length
      ? [{ id: 'about', title: aboutTitle, intro: g.desc, blocks: g.about }] : [];
    return { ...g, order: x.order, creator: x.creator, chapters: [...about, ...g.chapters] };
  });
  return [...own, ...gde].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/**
 * A "goto" route of GdE (e.g. '/regex?type=tablet') as a place in this app: { view, cat?, tool? }, or null when the
 * app has no such screen, so the button is not drawn.
 */
export function parseRoute(route) {
  const [path, query = ''] = String(route ?? '').split('?');
  const q = new URLSearchParams(query);
  if (path === '/regex') {
    const type = q.get('type');
    if (type === 'maps') return { view: 'maps' }; // the waystone search lives in the Mapas tab here
    if (!type) return { view: 'regex' };
    return ['tablet', 'relic', 'base', 'vendor'].includes(type) ? { view: 'regex', cat: type } : { view: 'regex' };
  }
  if (path === '/ferramentas') {
    const tab = q.get('tab');
    return { view: 'tools', ...(tab ? { tool: tab } : {}) };
  }
  if (path === '/filtro') return { view: 'tools', tool: 'lootfilter' }; // GdE's Loot Filter tab is a tool here
  if (path === '/campanha') return { view: 'campaign' };
  if (path === '/mapas') return { view: 'maps' };
  if (path === '/economia') return { view: 'economy' };
  if (path === '/builds') return { view: 'builds' };
  return null;
}

/**
 * Sites the app may open in the browser: the same prefixes as the native open_url allowlist
 * (app/src-tauri/src/native/price.rs), which stays the authority. A guide link outside it is shown as text only.
 */
export const LINK_PREFIXES = ['https://www.pathofexile.com/trade2/', 'https://poe.ninja/poe2/', 'https://www.poe2wiki.net/index.php?search=',
  'https://poe2db.tw/us/', 'https://www.craftofexile.com/?game=poe2', 'https://mobalytics.gg/', 'https://maxroll.gg/',
  'https://www.youtube.com/', 'https://www.twitch.tv/', 'https://github.com/r4bigas/umbra-forge-2'];
export const linkAllowed = (url) => typeof url === 'string' && LINK_PREFIXES.some((p) => url.startsWith(p))
  && [...url].every((c) => c > ' ' && c <= '~' && c !== '"' && c !== "'" && c !== '`');

/**
 * Search of a "code" block for the game client's language: the Portuguese client needs patternPt; '' means GdE has
 * no Portuguese version yet (null: the reader says so instead of a search that would not match).
 */
export function codePattern(b, client) {
  if (client !== 'pt' || b.patternPt === undefined) return b.pattern;
  return b.patternPt || null;
}
