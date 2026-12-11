// Live search: the trade site's own "Live" for up to 3 searches, ported from Guia do Exilado 0.8.1 (MIT:
// main/src/trade/trade-live.cjs and trade-live-ipc.cjs). The app's native side opens the socket and passes the new
// listing ids (native/live.rs); this class keeps each search's state, retries, the 30-minute run (a click renews it)
// and the rows of the card. It only warns; buying is always a player click. Pure: the socket, the fetch, the login
// check and the timers are given. Tests: tools/gde_live_check.mjs.

export const MAX_SEARCHES = 3;
export const RUN_MS = 30 * 60 * 1000;
export const WARN_MS = 2 * 60 * 1000;
export const RETRY_MS = [5_000, 15_000, 30_000, 60_000];
export const MAX_RETRIES = 6;
// a socket open this long counts as healthy: the next drop starts the retries again
const STABLE_MS = 2 * 60 * 1000;
const SEEN_MAX = 300;
const FETCH_BATCH = 10;
const MAX_PUSH_IDS = 30;
// failed fetches in a row before the search pauses (the site restricts access after many errors)
export const MAX_FETCH_FAILS = 3;
const NAME_MAX = 60;
export const MAX_FOUND = 60;
// a listing with no hideout token stays on the card this long
export const CARD_ROW_MS = 3 * 60 * 1000;

const LINK_RE = /^https:\/\/(?:www\.)?pathofexile\.com\/trade2\/search\/poe2\/([^/?#]{1,80})(?:\/([A-Za-z0-9_-]{4,16000}={0,2}))?(?:\/live)?\/?(?:\?([^#]*))?(?:#.*)?$/i;
export const SEARCH_ID_RE = /^[A-Za-z0-9_-]{4,16000}$/;
// links made by PoB and the site's share button carry the whole query, gzipped and base64url ("H4sI" = gzip header)
const PACKED_PREFIX = 'H4sI';
const QUERY_MAX_CHARS = 50_000;

/** A trade link → { league, searchId } (a saved search), { league, query } (the query in ?q=) or { league, packed }
 * (the gzipped query in the path: unpack with unpackQuery, then withQuery). null when it is not a trade2 search. */
export function parseLink(url) {
  const m = LINK_RE.exec(String(url ?? '').trim());
  if (!m) return null;
  try {
    const league = decodeURIComponent(m[1]).trim();
    if (!league) return null;
    const [, , id, params] = m;
    if (id && id.startsWith(PACKED_PREFIX)) return { league, packed: id.replace(/=+$/, '') };
    if (id) return SEARCH_ID_RE.test(id) ? { league, searchId: id } : null;
    const q = new URLSearchParams(params ?? '').get('q');
    return q ? withQuery(league, JSON.parse(q)) : null;
  } catch {
    return null;
  }
}

/** The link may hold the full request body or only its "query" part. */
export function withQuery(league, obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const body = obj.query && typeof obj.query === 'object' ? obj : { query: obj, sort: { price: 'asc' } };
  return JSON.stringify(body).length <= QUERY_MAX_CHARS ? { league, query: body } : null;
}

/** base64url gzip → the query object (the browser's DecompressionStream; capped size). */
export async function unpackQuery(packed) {
  const b64 = packed.replace(/-/g, '+').replace(/_/g, '/');
  const bin = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  if (text.length > QUERY_MAX_CHARS) throw new Error('too big');
  return JSON.parse(text);
}

export const searchUrl = (league, searchId) => `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}/${searchId}`;

/** The price check's query with a maximum price (the site filters by it). */
export function withMaxPrice(body, maxPrice) {
  if (!maxPrice || !(Number(maxPrice.amount) > 0) || !maxPrice.currency) return body;
  const q = JSON.parse(JSON.stringify(body));
  q.query ??= {};
  q.query.filters ??= {};
  q.query.filters.trade_filters ??= { filters: {} };
  q.query.filters.trade_filters.filters ??= {};
  q.query.filters.trade_filters.filters.price = { ...(q.query.filters.trade_filters.filters.price ?? {}), max: Number(maxPrice.amount), option: String(maxPrice.currency) };
  return q;
}

export class LiveError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export class LiveSearches {
  /** open(s) asks the native side for the socket (its events come back through onSocket); close(id) drops it;
   * fetchNew(s, { ids } | { token }) returns listings; canSign() the trade login (true/false, throws when unknown). */
  constructor({ open, close, fetchNew, canSign, onChange = () => {}, onFound = () => {}, onWarn = () => {}, now = Date.now, timers = { set: setTimeout, clear: clearTimeout }, jitter = () => Math.random() }) {
    Object.assign(this, { open, close, fetchNew, canSign, onChange, onFound, onWarn, now, timers, jitter });
    this.searches = new Map();
    this.seq = 0;
  }

  list() {
    return [...this.searches.values()].map((s) => ({ id: s.id, name: s.name, league: s.league, searchId: s.searchId, url: searchUrl(s.league, s.searchId),
      status: s.status, reason: s.reason, expiresAt: s.expiresAt, found: s.found, maxPrice: s.maxPrice }));
  }

  get(id) { return this.searches.get(id) ?? null; }

  async add({ league, searchId, name = '', maxPrice = null }) {
    if (!league || !SEARCH_ID_RE.test(String(searchId))) throw new LiveError('invalid');
    if (this.searches.size >= MAX_SEARCHES) throw new LiveError('full');
    if ([...this.searches.values()].some((s) => s.searchId === searchId && s.league === league)) throw new LiveError('duplicate');
    const id = `s${++this.seq}`;
    const s = { id, league: String(league), searchId: String(searchId), name: String(name).trim().slice(0, NAME_MAX), maxPrice, status: 'connecting', reason: '', expiresAt: 0,
      found: 0, retryTimer: null, endTimer: null, warnTimer: null, retries: 0, openedAt: 0, open: false, seen: new Set(), inflight: new Set(), fails: 0, gen: 0 };
    this.searches.set(id, s);
    await this.start(s);
    return id;
  }

  async renew(id) {
    const s = this.searches.get(id);
    if (!s) throw new LiveError('missing');
    // a running search only gets its 30 minutes back
    if (s.status !== 'paused') { this.arm(s); return this.changed(); }
    s.retries = 0;
    s.fails = 0;
    await this.start(s);
  }

  remove(id) {
    const s = this.searches.get(id);
    if (!s) return;
    this.halt(s);
    this.searches.delete(id);
    this.changed();
  }

  /** The game closed or the player signed out: every running search stops until renewed. */
  pauseAll(reason) {
    let any = false;
    for (const s of this.searches.values()) { if (s.status !== 'paused') { this.pause(s, reason, false); any = true; } }
    if (any) this.changed();
  }

  stopAll() {
    for (const s of this.searches.values()) this.halt(s);
    this.searches.clear();
  }

  async start(s) {
    this.halt(s);
    s.status = 'connecting';
    s.reason = '';
    const gen = s.gen;
    const signed = await this.signedIn();
    if (!this.searches.has(s.id) || s.gen !== gen) return;
    if (signed === null) return this.pause(s, 'failed');
    if (!signed) return this.pause(s, 'login');
    this.arm(s);
    await this.connect(s);
  }

  arm(s) {
    for (const t of ['endTimer', 'warnTimer']) if (s[t]) this.timers.clear(s[t]);
    s.expiresAt = this.now() + RUN_MS;
    s.warnTimer = this.timers.set(() => { s.warnTimer = null; this.onWarn(s.id); }, RUN_MS - WARN_MS);
    s.endTimer = this.timers.set(() => { s.endTimer = null; this.pause(s, 'time'); }, RUN_MS);
  }

  async connect(s) {
    if (!this.searches.has(s.id) || s.status === 'paused') return;
    s.status = 'connecting';
    this.changed();
    const gen = s.gen;
    try {
      await this.open(s);
    } catch (err) {
      if (!this.searches.has(s.id) || s.gen !== gen) return;
      const code = String(err?.code ?? err?.message ?? err);
      if (/login/.test(code)) return this.pause(s, 'login');
      if (/full|invalid/.test(code)) return this.pause(s, 'failed');
      return this.retry(s);
    }
    if (s.gen === gen) s.open = true;
  }

  /** An event of the native socket: { id, state: 'live' | 'closed' | 'login' } or { id, ids } or { id, token }. */
  onSocket(ev) {
    const s = this.searches.get(ev?.id);
    if (!s || !s.open || s.status === 'paused') return;
    if (ev.state === 'live') { s.status = 'live'; s.openedAt = this.now(); this.changed(); return; }
    if (ev.state === 'login') return this.pause(s, 'login');
    if (ev.state === 'closed') {
      s.open = false;
      if (s.openedAt && this.now() - s.openedAt >= STABLE_MS) s.retries = 0;
      s.openedAt = 0;
      return this.retry(s);
    }
    if (typeof ev.token === 'string') return this.fetchBatch(s, null, ev.token);
    if (Array.isArray(ev.ids)) return this.pushIds(s, ev.ids);
  }

  retry(s) {
    if (!this.searches.has(s.id) || s.status === 'paused') return;
    if (s.retries >= MAX_RETRIES) return this.pause(s, 'failed');
    // up to 20% more, so several searches do not reconnect at the same moment
    const wait = Math.round(RETRY_MS[Math.min(s.retries, RETRY_MS.length - 1)] * (1 + 0.2 * this.jitter()));
    s.retries++;
    s.status = 'retrying';
    this.changed();
    s.retryTimer = this.timers.set(() => { s.retryTimer = null; this.reconnect(s); }, wait);
  }

  async reconnect(s) {
    const gen = s.gen;
    const signed = await this.signedIn();
    if (!this.searches.has(s.id) || s.gen !== gen) return;
    if (signed === null) return this.pause(s, 'failed');
    if (!signed) return this.pause(s, 'login');
    await this.connect(s);
  }

  async signedIn() {
    try { return !!(await this.canSign()); } catch { return null; }
  }

  async pushIds(s, list) {
    // the site fetches at most 10 per request: a bigger push goes in batches instead of losing the rest
    const ids = list.filter((x) => typeof x === 'string' && !s.seen.has(x) && !s.inflight.has(x)).slice(0, MAX_PUSH_IDS);
    for (const x of ids) s.inflight.add(x);
    try {
      for (let i = 0; i < ids.length; i += FETCH_BATCH) {
        if (!this.searches.has(s.id) || s.status === 'paused') return;
        await this.fetchBatch(s, ids.slice(i, i + FETCH_BATCH), null);
      }
    } finally {
      for (const x of ids) s.inflight.delete(x);
    }
  }

  async fetchBatch(s, ids, token) {
    let listings;
    try {
      listings = await this.fetchNew(s, ids ? { ids } : { token });
      s.fails = 0;
    } catch (err) {
      // the batch is lost (its token dies in seconds); the next push brings the new ones
      this.fetchFailed(s, err);
      return;
    }
    if (!this.searches.has(s.id) || s.status === 'paused') return;
    const fresh = (Array.isArray(listings) ? listings : []).filter((r) => r && typeof r.id === 'string' && !s.seen.has(r.id));
    if (!fresh.length) return;
    for (const r of fresh) s.seen.add(r.id);
    if (s.seen.size > SEEN_MAX) s.seen = new Set([...s.seen].slice(-SEEN_MAX / 2));
    s.found += fresh.length;
    this.changed();
    this.onFound(s.id, fresh);
  }

  /** Blocked, rate limited or erroring: the search stops instead of asking again on every push. */
  fetchFailed(s, err) {
    if (!this.searches.has(s.id) || s.status === 'paused') return;
    const m = String(err?.code ?? err?.message ?? err);
    if (/login/i.test(m)) return this.pause(s, 'login');
    if (/forbidden|limit:|status:4(03|29)/.test(m)) return this.pause(s, 'failed');
    // our own wait between requests: nothing reached the site
    if (/^wait:/.test(m)) return;
    if (++s.fails >= MAX_FETCH_FAILS) this.pause(s, 'failed');
  }

  pause(s, reason, notify = true) {
    this.halt(s);
    s.status = 'paused';
    s.reason = reason;
    s.expiresAt = 0;
    if (notify) this.changed();
  }

  halt(s) {
    s.gen++;
    for (const t of ['retryTimer', 'endTimer', 'warnTimer']) { if (s[t]) this.timers.clear(s[t]); s[t] = null; }
    s.openedAt = 0;
    if (s.open) { s.open = false; try { this.close(s.id); } catch { /* already closed */ } }
  }

  changed() { this.onChange(this.list()); }
}

// ---------------------------------------------------------------- rows of the card and the tab

/** Expiry of a hideout token (its JWT "exp"), 0 when unreadable. */
export function tokenExp(token) {
  try {
    const part = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return Number(JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))).exp) * 1000 || 0;
  } catch { return 0; }
}

const SAFE_WHISPER = (w) => typeof w === 'string' && /^@\S+ \S/.test(w) && !/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/.test(w);

/** One listing of the site → a row (the whisper and the hideout token stay for the player's click). */
export function toRow(search, r, at) {
  const l = r.listing || {};
  const it = r.item || {};
  const travel = typeof l.hideout_token === 'string' ? l.hideout_token : '';
  return {
    key: String(r.id), searchId: search.id, searchName: search.name || search.league, at,
    name: String(it.name || '').slice(0, 80), typeLine: String(it.typeLine || it.baseType || '').slice(0, 80), rarity: String(it.rarity || ''),
    icon: /^https:\/\/web\.poecdn\.com\//.test(it.icon || '') ? it.icon : '', ilvl: Number(it.ilvl) || 0,
    price: l.price && Number.isFinite(Number(l.price.amount)) ? { amount: Number(l.price.amount), currency: String(l.price.currency || '') } : null,
    seller: String(l.account?.lastCharacterName || l.account?.name || '').slice(0, 40), online: !!l.account?.online,
    travel, tokenExp: tokenExp(travel), whisper: SAFE_WHISPER(l.whisper) ? l.whisper.split(/\r?\n/)[0].slice(0, 256) : '',
  };
}

/** A hideout token lasts until its own expiry; without one (or unreadable) the row stays CARD_ROW_MS. */
export const onCard = (r, now) => (r.travel && r.tokenExp ? r.tokenExp > now : now - r.at < CARD_ROW_MS);

/** Newest first, no repeats, at most MAX_FOUND. */
export const mergeFound = (rows, found) => {
  const keys = new Set(rows.map((r) => r.key));
  return [...rows, ...found.filter((r) => !keys.has(r.key))].slice(0, MAX_FOUND);
};

/** i18n key of a search's state: the pause reason when paused. */
export const statusKey = (s) => (s.status === 'paused' ? 'live.reason.' + (s.reason || 'time') : 'live.status.' + s.status);

/** m:ss for the time left. */
export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
