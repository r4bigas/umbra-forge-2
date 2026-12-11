// Price check network: GGG's trade site and poe.ninja (ported from Guia do Exilado, MIT: electron/trade.cjs, which
// follows Exiled Exchange 2 / Awakened PoE Trade).
//
// Why here and not in the PoB engine's Lua `__host_http`: the trade site's limits come in response headers
// (X-Rate-Limit-*, Retry-After) and searches are POSTs; keeping it in Rust also keeps all of it behind one closed
// host list, next to the rest of the game integration.
//
// Rules: only www.pathofexile.com and poe.ninja; one search per player action (the UI calls it; Buscar upgrade, one
// click, may tune its minimum with up to 4 searches and fetch up to 5 pages; the price check's similar items estimate, one
// click, up to 3 searches and 5 pages; each request waiting for the gates); per-family rate
// gates synced from the server's headers (a wait over 1.5 s is reported, never queued); 429 honours Retry-After;
// 5 min cache for searches/fetches, 30 min for poe.ninja, 12 h for the site's data (on disk); a generic User-Agent,
// nothing about the player in any URL. Only the item search query is sent. The account session (POESESSID) goes only
// with search, fetch and exchange requests to www.pathofexile.com, and only after the player signed in on the site
// (native/trade_auth.rs: saved encrypted with DPAPI); without it every request is anonymous.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

const GGG: &str = "https://www.pathofexile.com";
/// GGG's own Brazilian site: only its data lists (Portuguese modifier and item texts) are read, to translate items
/// copied on a Portuguese game client (GdE 0.6.6 statsPt). No search, fetch or exchange ever goes there.
const GGG_PT: &str = "https://br.pathofexile.com";
const NINJA: &str = "https://poe.ninja";
const ALLOWED_HOSTS: [&str; 3] = ["www.pathofexile.com", "br.pathofexile.com", "poe.ninja"];
const MAX_WAIT: Duration = Duration::from_millis(1500);
const CACHE_TTL: Duration = Duration::from_secs(5 * 60);
const NINJA_TTL: Duration = Duration::from_secs(30 * 60);
const LEAGUES_TTL: Duration = Duration::from_secs(30 * 60);
const DATA_TTL: Duration = Duration::from_secs(12 * 60 * 60);
/** poe.ninja types with exchange prices (the trade site's static group ids have the same names). */
const NINJA_TYPES: [&str; 13] = ["Currency", "Fragments", "Abyss", "UncutGems", "LineageSupportGems", "Essences", "SoulCores", "Idols", "Runes", "Ritual", "Expedition", "Delirium", "Breach"];

/// A trade error the UI shows as is; `retry` = seconds to wait when known.
#[derive(Debug)]
pub struct TradeError { pub message: String, pub retry: u64 }
impl TradeError {
    fn new(m: impl Into<String>) -> Self { Self { message: m.into(), retry: 0 } }
    pub fn to_json(&self) -> String { json!({ "tradeError": self.message, "retry": self.retry }).to_string() }
}

/// Limits of one request family. Each rule keeps ITS OWN hit list (Exiled Exchange 2 RateLimiter): one shared list
/// made hits the server counted in a long window look recent in the short ones and blocked for minutes.
pub struct Gate {
    rules: Vec<(u32, Duration, Vec<Instant>)>,
    blocked_until: Option<Instant>,
}

impl Gate {
    pub fn new(rules: &[(u32, u64)]) -> Self {
        Self { rules: rules.iter().map(|(m, p)| (*m, Duration::from_secs(*p), Vec::new())).collect(), blocked_until: None }
    }
    fn prune(r: &mut (u32, Duration, Vec<Instant>), now: Instant) { r.2.retain(|t| now.duration_since(*t) < r.1); }
    /// How long until one more request may go out.
    pub fn wait(&mut self, now: Instant) -> Duration {
        let mut wait = self.blocked_until.map_or(Duration::ZERO, |b| b.saturating_duration_since(now));
        for r in self.rules.iter_mut() {
            Self::prune(r, now);
            let n = r.0 as usize;
            if n > 0 && r.2.len() >= n {
                let oldest = r.2[r.2.len() - n];
                wait = wait.max((oldest + r.1).saturating_duration_since(now));
            }
        }
        wait
    }
    pub fn record(&mut self, at: Instant) { for r in self.rules.iter_mut() { r.2.push(at); } }
    /// Limits and counts as the server reports them ("5:10:60,15:60:300" and the state "1:10:0,1:60:0").
    pub fn sync(&mut self, header: &dyn Fn(&str) -> Option<String>, now: Instant) {
        let names: Vec<String> = header("x-rate-limit-rules").unwrap_or_default().split(',').map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).collect();
        if names.is_empty() { return; }
        let mut old: Vec<(u32, Duration, Vec<Instant>)> = std::mem::take(&mut self.rules);
        let mut next = Vec::new();
        for n in names {
            let limits = header(&format!("x-rate-limit-{n}")).unwrap_or_default();
            let states = header(&format!("x-rate-limit-{n}-state")).unwrap_or_default();
            let states: Vec<&str> = states.split(',').collect();
            for (i, part) in limits.split(',').enumerate() {
                let mut it = part.split(':').map(|x| x.trim().parse::<u64>().unwrap_or(0));
                let (max, period) = (it.next().unwrap_or(0), it.next().unwrap_or(0));
                if max == 0 || period == 0 { continue; }
                // 1 s of slack in the window for the clock difference between us and the server
                let per = Duration::from_secs(period + 1);
                let mut r = match old.iter().position(|o| o.0 == max as u32 && o.1 == per) { Some(k) => old.remove(k), None => (max as u32, per, Vec::new()) };
                Self::prune(&mut r, now);
                let mut st = states.get(i).copied().unwrap_or("").split(':').map(|x| x.trim().parse::<u64>().unwrap_or(0));
                let (hits, _, restricted) = (st.next().unwrap_or(0), st.next(), st.nth(0).unwrap_or(0));
                // the server also counts other programs on the same network: add what is missing, in this rule only
                while (r.2.len() as u64) < hits { r.2.push(now); }
                if restricted > 0 {
                    let until = now + Duration::from_secs(restricted);
                    self.blocked_until = Some(self.blocked_until.map_or(until, |b| b.max(until)));
                }
                next.push(r);
            }
        }
        self.rules = if next.is_empty() { old } else { next };
    }
}

struct State {
    gates: HashMap<&'static str, Gate>,
    cache: HashMap<String, (Instant, Value)>,
}

pub struct Trade {
    st: Mutex<State>,
    data_dir: PathBuf,
    agent: ureq::Agent,
    /// the trade site login (session saved encrypted); None = anonymous
    pub auth: super::trade_auth::TradeAuth,
}

fn host_of(url: &str) -> &str { url.strip_prefix("https://").unwrap_or("").split(['/', '?']).next().unwrap_or("") }

impl Trade {
    pub fn new(data_dir: PathBuf) -> Self {
        let gates = HashMap::from([
            ("search", Gate::new(&[(5, 10), (15, 60)])),
            ("fetch", Gate::new(&[(12, 4), (16, 12)])),
            ("exchange", Gate::new(&[(5, 15), (10, 90)])),
            // the site's "Travel to Hideout": one per click, never queued (GdE 0.8.1 trade.cjs)
            ("travel", Gate::new(&[(1, 5), (6, 60)])),
        ]);
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).build();
        let auth = super::trade_auth::TradeAuth::new(data_dir.clone());
        Self { st: Mutex::new(State { gates, cache: HashMap::new() }), data_dir, agent, auth }
    }

    fn cached(&self, key: &str, ttl: Duration) -> Option<Value> {
        self.st.lock().unwrap().cache.get(key).filter(|(at, _)| at.elapsed() < ttl).map(|(_, v)| v.clone())
    }
    fn remember(&self, key: String, v: Value) -> Value {
        let mut st = self.st.lock().unwrap();
        if st.cache.len() > 300 {
            if let Some(oldest) = st.cache.iter().min_by_key(|(_, (at, _))| *at).map(|(k, _)| k.clone()) { st.cache.remove(&oldest); }
        }
        st.cache.insert(key, (Instant::now(), v.clone()));
        v
    }

    fn http(&self, url: &str, body: Option<&Value>, gate: Option<&'static str>) -> Result<Value, TradeError> { self.http_as(url, body, gate, None) }

    /// `session`: the account session, sent as a cookie to www.pathofexile.com only.
    fn http_as(&self, url: &str, body: Option<&Value>, gate: Option<&'static str>, session: Option<&str>) -> Result<Value, TradeError> {
        if !ALLOWED_HOSTS.contains(&host_of(url)) { return Err(TradeError::new("host not allowed")); }
        let session = session.filter(|_| host_of(url) == "www.pathofexile.com");
        if let Some(g) = gate {
            let wait = {
                let mut st = self.st.lock().unwrap();
                let gate = st.gates.get_mut(g).unwrap();
                let now = Instant::now();
                let w = gate.wait(now);
                // as Exiled Exchange 2: a long wait is not queued, the player is told (a hideout trip never waits: its
                // token dies in seconds and the click was meant for now)
                if w > MAX_WAIT || (g == "travel" && !w.is_zero()) { return Err(TradeError { message: format!("wait:{}", w.as_secs_f64().ceil() as u64), retry: w.as_secs_f64().ceil() as u64 }); }
                gate.record(now + w);
                w
            };
            if !wait.is_zero() { std::thread::sleep(wait); }
        }
        let req = self.agent.request(if body.is_some() { "POST" } else { "GET" }, url)
            .set("Accept", "application/json")
            .set("User-Agent", concat!("UmbraForge/", env!("CARGO_PKG_VERSION"), " (price check)"));
        let req = match session { Some(s) => req.set("Cookie", &format!("POESESSID={s}")), None => req };
        let req = if gate == Some("travel") { req.set("X-Requested-With", "XMLHttpRequest") } else { req };
        let res = match body {
            Some(b) => req.set("Content-Type", "application/json").send_string(&b.to_string()),
            None => req.call(),
        };
        let (status, resp) = match res {
            Ok(r) => (r.status(), r),
            Err(ureq::Error::Status(code, r)) => (code, r),
            Err(_) => return Err(TradeError::new("offline")),
        };
        if let Some(g) = gate {
            let mut st = self.st.lock().unwrap();
            st.gates.get_mut(g).unwrap().sync(&|h| resp.header(h).map(String::from), Instant::now());
        }
        if status == 429 {
            let retry = resp.header("retry-after").and_then(|v| v.trim().parse().ok()).unwrap_or(10u64);
            if let Some(g) = gate {
                let mut st = self.st.lock().unwrap();
                st.gates.get_mut(g).unwrap().blocked_until = Some(Instant::now() + Duration::from_secs(retry));
            }
            return Err(TradeError { message: format!("limit:{retry}"), retry });
        }
        if session.is_some() && (status == 401 || status == 403) {
            // the site refused the session: the UI may try again without it
            self.auth.mark_maybe_expired();
            return Err(TradeError::new("loginExpired"));
        }
        let text = resp.into_string().unwrap_or_default();
        let json: Option<Value> = serde_json::from_str(&text).ok();
        match json {
            Some(j) if status < 400 && j.get("error").is_none() => Ok(j),
            Some(j) => Err(TradeError::new(j["error"]["message"].as_str().map(String::from).unwrap_or(format!("status:{status}")))),
            None => Err(TradeError::new(if status == 403 { "forbidden".to_string() } else { format!("status:{status}") })),
        }
    }

    /// Trade leagues and the suggested one (poe.ninja's current, non-hardcore league).
    pub fn leagues(&self) -> Result<Value, TradeError> {
        if let Some(v) = self.cached("leagues", LEAGUES_TTL) { return Ok(v); }
        let j = self.http(&format!("{GGG}/api/trade2/data/leagues"), None, None)?;
        let st = self.http(&format!("{NINJA}/poe2/api/data/index-state"), None, None).ok();
        let list: Vec<Value> = j["result"].as_array().cloned().unwrap_or_default().into_iter()
            .map(|l| json!({ "id": l["id"], "text": l["text"].as_str().or(l["id"].as_str()).unwrap_or("") })).collect();
        let has = |name: &str| list.iter().any(|x| x["id"] == name);
        let mut suggested = st.as_ref().and_then(|s| s["economyLeagues"].as_array()).and_then(|a| a.iter().find(|l| {
            l["indexed"].as_bool().unwrap_or(false) && !l["hardcore"].as_bool().unwrap_or(false) && l["name"] != "Standard" && l["name"].as_str().is_some_and(has)
        })).and_then(|l| l["name"].as_str()).unwrap_or("").to_string();
        if suggested.is_empty() {
            suggested = list.iter().filter_map(|l| l["id"].as_str()).find(|id| {
                let low = id.to_lowercase();
                !(low.starts_with("hc ") || low.starts_with("hardcore") || low.starts_with("standard") || low.starts_with("ssf"))
            }).or(list.first().and_then(|l| l["id"].as_str())).unwrap_or("Standard").to_string();
        }
        Ok(self.remember("leagues".into(), json!({ "list": list, "suggested": suggested })))
    }

    /// The site's data (stats, items, static) in English, kept on disk for 12 h.
    pub fn data(&self) -> Result<Value, TradeError> {
        if let Some(v) = self.cached("data", DATA_TTL) { return Ok(v); }
        let file = self.data_dir.join("trade-data-en.json");
        let fresh = std::fs::metadata(&file).ok().and_then(|m| m.modified().ok()).and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age < DATA_TTL);
        if fresh {
            if let Some(v) = std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) { return Ok(self.remember("data".into(), v)); }
        }
        let stats = self.http(&format!("{GGG}/api/trade2/data/stats"), None, None)?;
        let items = self.http(&format!("{GGG}/api/trade2/data/items"), None, None)?;
        let stat = self.http(&format!("{GGG}/api/trade2/data/static"), None, None)?;
        let data = json!({ "stats": stats["result"], "items": items["result"], "static": stat["result"] });
        let _ = std::fs::create_dir_all(&self.data_dir);
        let _ = std::fs::write(&file, data.to_string());
        Ok(self.remember("data".into(), data))
    }

    /// The same lists in Portuguese (same ids, same order), kept on disk for 12 h: the item translator links each
    /// Portuguese text to the English one by id.
    pub fn data_pt(&self) -> Result<Value, TradeError> {
        if let Some(v) = self.cached("data-pt", DATA_TTL) { return Ok(v); }
        let file = self.data_dir.join("trade-data-pt.json");
        let fresh = std::fs::metadata(&file).ok().and_then(|m| m.modified().ok()).and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age < DATA_TTL);
        if fresh {
            if let Some(v) = std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) { return Ok(self.remember("data-pt".into(), v)); }
        }
        let stats = self.http(&format!("{GGG_PT}/api/trade2/data/stats"), None, None)?;
        let items = self.http(&format!("{GGG_PT}/api/trade2/data/items"), None, None)?;
        let stat = self.http(&format!("{GGG_PT}/api/trade2/data/static"), None, None)?;
        let data = json!({ "stats": stats["result"], "items": items["result"], "static": stat["result"] });
        let _ = std::fs::create_dir_all(&self.data_dir);
        let _ = std::fs::write(&file, data.to_string());
        Ok(self.remember("data-pt".into(), data))
    }

    /// `anon`: never with the account session (Buscar upgrade falls back to it).
    pub fn search(&self, league: &str, query: &Value, anon: bool) -> Result<Value, TradeError> {
        let session = if anon { None } else { self.auth.session() };
        let key = format!("search:{}{league}{query}", if session.is_some() { "auth:" } else { "" });
        if let Some(v) = self.cached(&key, CACHE_TTL) { return Ok(v); }
        let j = self.http_as(&format!("{GGG}/api/trade2/search/poe2/{}", urlencode(league)), Some(query), Some("search"), session.as_deref())?;
        Ok(self.remember(key, json!({ "id": j["id"], "result": j["result"].as_array().cloned().unwrap_or_default(), "total": j["total"].as_u64().unwrap_or(0), "inexact": j["inexact"].as_bool().unwrap_or(false) })))
    }

    pub fn fetch(&self, ids: &[String], query_id: &str, anon: bool) -> Result<Value, TradeError> {
        if ids.is_empty() || ids.len() > 10 { return Err(TradeError::new("bad batch")); }
        let ok_q = !query_id.is_empty() && query_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if !ok_q || ids.iter().any(|i| i.is_empty() || !i.chars().all(|c| c.is_ascii_hexdigit())) { return Err(TradeError::new("bad query")); }
        let key = format!("fetch:{}", ids.join(","));
        if let Some(v) = self.cached(&key, CACHE_TTL) { return Ok(v); }
        let session = if anon { None } else { self.auth.session() };
        let j = self.http_as(&format!("{GGG}/api/trade2/fetch/{}?query={query_id}&realm=poe2", ids.join(",")), None, Some("fetch"), session.as_deref())?;
        let list: Vec<Value> = j["result"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| !x.is_null()).collect();
        Ok(self.remember(key, Value::Array(list)))
    }

    /// The live search's signed batch token (live.rs): it dies in seconds, so it is fetched once and never cached.
    pub fn fetch_live(&self, token: &str, query_id: &str) -> Result<Value, TradeError> {
        let ok_t = (16..=4096).contains(&token.len()) && token.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
        let ok_q = super::live::valid_search_id(query_id);
        if !ok_t || !ok_q { return Err(TradeError::new("bad query")); }
        let Some(session) = self.auth.session() else { return Err(TradeError::new("login")) };
        let j = self.http_as(&format!("{GGG}/api/trade2/fetch/{token}?query={query_id}&realm=poe2"), None, Some("fetch"), Some(&session))?;
        Ok(Value::Array(j["result"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| !x.is_null()).collect()))
    }

    /// The site's "Travel to Hideout" button for one listing (GdE 0.8.1): one request per player click, signed in only,
    /// never retried. The token comes from that listing (listing.hideout_token).
    pub fn travel(&self, token: &str) -> Result<Value, TradeError> {
        let ok = (16..=4096).contains(&token.len()) && token.chars().all(|c| c.is_ascii_alphanumeric() || "._~+/=-".contains(c));
        if !ok { return Err(TradeError::new("noTravel")); }
        let Some(session) = self.auth.session() else { return Err(TradeError::new("login")) };
        let j = self.http_as(&format!("{GGG}/api/trade2/whisper"), Some(&json!({ "token": token })), Some("travel"), Some(&session))
            // not in the seller's league: the token still works once the player joins it
            .map_err(|e| if e.message.to_lowercase().contains("same league") { TradeError::new("league") } else { e })?;
        Ok(json!({ "success": j["success"].as_bool().unwrap_or(false) }))
    }

    pub fn exchange(&self, league: &str, query: &Value, anon: bool) -> Result<Value, TradeError> {
        let session = if anon { None } else { self.auth.session() };
        let key = format!("exchange:{}{league}{query}", if session.is_some() { "auth:" } else { "" });
        if let Some(v) = self.cached(&key, CACHE_TTL) { return Ok(v); }
        let j = self.http_as(&format!("{GGG}/api/trade2/exchange/poe2/{}", urlencode(league)), Some(query), Some("exchange"), session.as_deref())?;
        let result: Vec<Value> = match &j["result"] { Value::Array(a) => a.clone(), Value::Object(o) => o.values().cloned().collect(), _ => Vec::new() };
        Ok(self.remember(key, json!({ "id": j["id"], "total": j["total"].as_u64().unwrap_or(0), "result": result })))
    }

    /// poe.ninja exchange prices of one type, in the primary currency (Divine).
    pub fn ninja(&self, league: &str, kind: &str) -> Result<Value, TradeError> {
        if !NINJA_TYPES.contains(&kind) { return Ok(Value::Null); }
        let key = format!("ninja:{league}:{kind}");
        if let Some(v) = self.cached(&key, NINJA_TTL) { return Ok(v); }
        let j = self.http(&format!("{NINJA}/poe2/api/economy/exchange/current/overview?league={}&type={}", urlencode(league), urlencode(kind)), None, None)?;
        let items: HashMap<String, &Value> = j["items"].as_array().map(|a| a.iter().filter_map(|i| i["id"].as_str().map(|id| (id.to_string(), i))).collect()).unwrap_or_default();
        let mut lines = serde_json::Map::new();
        for l in j["lines"].as_array().into_iter().flatten() {
            let Some(id) = l["id"].as_str() else { continue };
            let it = items.get(id);
            lines.insert(id.to_string(), json!({
                "name": it.and_then(|i| i["name"].as_str()).unwrap_or(id), "value": l["primaryValue"],
                "change": l["sparkline"]["totalChange"], "volume": l["volumePrimaryValue"],
                "detailsId": it.and_then(|i| i["detailsId"].as_str()).unwrap_or(""), "image": it.and_then(|i| i["image"].as_str()).unwrap_or(""),
                "spark": l["sparkline"]["data"].as_array().cloned().unwrap_or_default(),
            }));
        }
        // the primary currency (Divine) has no line of its own: value 1 for the converter and the cards
        let primary = j["core"]["primary"].as_str().unwrap_or("divine").to_string();
        if let Some(p) = items.get(&primary) {
            if !lines.contains_key(&primary) {
                lines.insert(primary.clone(), json!({ "name": p["name"], "value": 1, "change": null, "volume": null, "detailsId": p["detailsId"].as_str().unwrap_or(""), "image": p["image"].as_str().unwrap_or(""), "spark": [] }));
            }
        }
        Ok(self.remember(key, json!({ "rates": j["core"]["rates"], "primary": primary, "lines": lines })))
    }
}

fn urlencode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gate_limits_and_sync() {
        let t0 = Instant::now();
        let mut g = Gate::new(&[(2, 10)]);
        assert_eq!(g.wait(t0), Duration::ZERO);
        g.record(t0);
        g.record(t0 + Duration::from_secs(1));
        let w = g.wait(t0 + Duration::from_secs(2));
        assert_eq!(w, Duration::from_secs(8), "third request waits for the first to leave the window");
        assert_eq!(g.wait(t0 + Duration::from_secs(11)), Duration::ZERO);

        // the server says: rule 3 per 5 s with 3 hits already, and a 60 s restriction on the second rule
        let mut g = Gate::new(&[(5, 10)]);
        let headers = |h: &str| -> Option<String> {
            match h {
                "x-rate-limit-rules" => Some("Ip".into()),
                "x-rate-limit-ip" => Some("3:5:60,10:60:120".into()),
                "x-rate-limit-ip-state" => Some("3:5:0,1:60:60".into()),
                _ => None,
            }
        };
        g.sync(&headers, t0);
        assert_eq!(g.rules.len(), 2);
        assert_eq!(g.rules[0].0, 3);
        assert_eq!(g.rules[0].1, Duration::from_secs(6), "1 s of slack");
        assert_eq!(g.rules[0].2.len(), 3, "server hits counted");
        assert!(g.wait(t0) >= Duration::from_secs(59), "restricted for 60 s");
        // no rule headers: nothing changes
        let mut g2 = Gate::new(&[(5, 10)]);
        g2.sync(&|_| None, t0);
        assert_eq!(g2.rules.len(), 1);
    }
    #[test]
    fn hosts_and_encoding() {
        assert_eq!(host_of("https://www.pathofexile.com/api/x"), "www.pathofexile.com");
        assert_eq!(host_of("https://poe.ninja?x"), "poe.ninja");
        assert_eq!(host_of("http://poe.ninja/x"), "", "https only");
        assert_eq!(urlencode("Runes of Aldur"), "Runes%20of%20Aldur");
        let t = Trade::new(std::env::temp_dir());
        assert!(t.http("https://evil.example/x", None, None).is_err());
        assert!(t.fetch(&["zz".into()], "abc", true).is_err(), "ids must be hex");
        assert!(t.fetch(&["ab".into()], "a/b", true).is_err(), "query id is checked");
        assert_eq!(t.travel("short").unwrap_err().message, "noTravel", "the token is checked");
        assert_eq!(t.travel("bad token with spaces 1234567890").unwrap_err().message, "noTravel");
        assert_eq!(t.ninja("Standard", "Uniques").unwrap(), Value::Null, "types without exchange prices");
    }
}
