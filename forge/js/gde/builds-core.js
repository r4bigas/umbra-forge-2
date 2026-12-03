// Builds prontas catalog logic (ported from Guia do Exilado 0.6.6, MIT: features/builds/builds.service.ts and the
// component's filter). Kept apart so tools/gde_builds_check.mjs can test it in node.
export const PURPOSES = ['league-start', 'endgame'];
export const LANGS = ['pt-BR', 'en'];
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const str = (v, max = 200) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const url = (v) => { const s = str(v, 400); return /^https:\/\/[^\s"'`<>]+$/.test(s) ? s : ''; };
const list = (v, allowed) => (Array.isArray(v) ? v.filter((x) => allowed.includes(x)) : []);

/** Checks and cleans the catalog (GdE BuildsService.parse). */
export function parseCatalog(raw) {
  const r = raw ?? {};
  const creators = (Array.isArray(r.creators) ? r.creators : []).map((c) => ({
    id: str(c?.id, 40), name: str(c?.name, 60), youtube: url(c?.youtube), twitch: url(c?.twitch), mobalytics: url(c?.mobalytics), maxroll: url(c?.maxroll),
  }));
  const builds = (Array.isArray(r.builds) ? r.builds : []).map((o) => {
    const links = (Array.isArray(o?.links) ? o.links : [])
      .map((x) => ({ type: x?.type, label: str(x?.label, 60), labelEn: str(x?.labelEn, 60) || undefined, url: url(x?.url) }))
      .filter((l) => ['mobalytics', 'maxroll', 'video', 'pob'].includes(l.type) && l.url).slice(0, 8);
    const image = str(o?.image, 120);
    const status = o?.status;
    return {
      id: str(o?.id, 60), name: str(o?.name, 80), class: str(o?.class, 40), ascendancy: str(o?.ascendancy, 60), skill: str(o?.skill, 80),
      summary: str(o?.summary, 240), summaryEn: str(o?.summaryEn, 240) || undefined,
      purposes: list(o?.purposes, PURPOSES), languages: list(o?.languages, LANGS), creator: str(o?.creator, 40),
      // images only from inside the app (relative path), never an external address
      image: /^[\w\-./]+$/.test(image) && !image.includes('..') ? image : '',
      status: ['current', 'waiting', 'old'].includes(status) ? status : undefined,
      league: str(o?.league, 60) || undefined, playstyle: str(o?.playstyle, 60) || undefined, damage: str(o?.damage, 60) || undefined,
      investment: str(o?.investment, 60) || undefined, difficulty: str(o?.difficulty, 60) || undefined, difficultyEn: str(o?.difficultyEn, 60) || undefined,
      links,
      // optional Path of Building code shipped with the catalog: imported straight into the planner (no network)
      pob: typeof o?.pob === 'string' && /^[A-Za-z0-9_\-+/=]{20,200000}$/.test(o.pob.trim()) ? o.pob.trim() : undefined,
    };
  }).filter((b) => b.id && b.name);
  return { creators, builds };
}

/** Filters (GdE BuildsComponent.filtered). */
export function filterBuilds(builds, f, creatorName = () => '') {
  const words = norm(f.query.trim()).split(/\s+/).filter(Boolean);
  return builds.filter((b) => {
    if (f.onlyFavs && !f.favs.includes(b.id)) return false;
    if (f.cls && b.class !== f.cls) return false;
    if (f.asc && b.ascendancy !== f.asc) return false;
    if (f.purpose && !b.purposes.includes(f.purpose)) return false;
    if (f.lang && !b.languages.includes(f.lang)) return false;
    const text = norm([b.name, b.class, b.ascendancy, b.skill, b.summary, creatorName(b.creator)].join(' '));
    return words.every((w) => text.includes(w));
  });
}
