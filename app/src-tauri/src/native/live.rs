// Live search socket (ported from Guia do Exilado 0.8.1, MIT: main/src/trade/trade-live.cjs). The same socket the trade
// site opens with its "Live" button: wss://www.pathofexile.com/api/trade2/live/poe2/<league>/<search id>, signed in
// only (the saved POESESSID, trade_auth.rs). It only passes the new listing ids (or the site's signed batch token) to the
// main window as `native:live`; the main window fetches them through the rate-limited trade API (trade.rs) and keeps the
// timers (30 minutes, then a click renews), retries and pauses (forge/js/gde/live-core.js). Buying is always a player
// click. At most MAX_SOCKETS at once.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime};
use tungstenite::client::IntoClientRequest;
use tungstenite::http::HeaderValue;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::Message;

const SITE: &str = "https://www.pathofexile.com";
const LIVE_URL: &str = "wss://www.pathofexile.com/api/trade2/live/poe2/";
pub const MAX_SOCKETS: usize = 3;
/// how often the reader wakes up to see whether it was told to stop
const TICK: Duration = Duration::from_secs(1);
const LEAGUE_MAX: usize = 80;
const SEARCH_ID_MAX: usize = 16000;

#[derive(Default)]
pub struct Live {
    /// search id (the main window's own) -> stop flag of its reader thread
    socks: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// The site's search id (now often the gzipped query itself, thousands of characters).
pub fn valid_search_id(s: &str) -> bool { (4..=SEARCH_ID_MAX).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') }
fn valid_league(s: &str) -> bool { !s.trim().is_empty() && s.len() <= LEAGUE_MAX && !s.chars().any(|c| c.is_control()) }
fn valid_key(s: &str) -> bool { !s.is_empty() && s.len() <= 16 && s.chars().all(|c| c.is_ascii_alphanumeric()) }

/// What one socket message asks for: listing ids, a signed batch token, or "sign in again".
pub fn read_message(text: &str) -> Option<Value> {
    let msg: Value = serde_json::from_str(text).ok()?;
    if msg.get("auth").and_then(Value::as_bool) == Some(false) { return Some(json!({ "state": "login" })); }
    if let Some(list) = msg.get("new").and_then(Value::as_array) {
        let ids: Vec<&str> = list.iter().filter_map(Value::as_str)
            .filter(|x| (16..=128).contains(&x.len()) && x.chars().all(|c| c.is_ascii_hexdigit())).collect();
        return if ids.is_empty() { None } else { Some(json!({ "ids": ids })) };
    }
    let token = msg.get("result").and_then(Value::as_str)?;
    let ok = (16..=4096).contains(&token.len()) && token.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    if ok { Some(json!({ "token": token })) } else { None }
}

fn url_encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

impl Live {
    pub fn open<R: Runtime>(&self, app: &AppHandle<R>, key: &str, league: &str, search_id: &str, session: Option<String>) -> Result<Value, String> {
        if !valid_key(key) || !valid_league(league) || !valid_search_id(search_id) { return Err("invalid".into()); }
        let Some(session) = session else { return Err("login".into()) };
        let mut socks = self.socks.lock().unwrap();
        if let Some(old) = socks.remove(key) { old.store(true, Ordering::SeqCst); }
        socks.retain(|_, stop| !stop.load(Ordering::SeqCst));
        if socks.len() >= MAX_SOCKETS { return Err("full".into()); }
        let stop = Arc::new(AtomicBool::new(false));
        socks.insert(key.to_string(), stop.clone());
        let url = format!("{LIVE_URL}{}/{search_id}", url_encode(league));
        let (app, key) = (app.clone(), key.to_string());
        std::thread::spawn(move || {
            let code = run(&app, &key, &url, &session, &stop);
            // a socket closed by the main window (stop) says nothing: the window already knows
            if !stop.swap(true, Ordering::SeqCst) { let _ = app.emit_to("main", "native:live", json!({ "id": key, "state": "closed", "code": code })); }
        });
        Ok(Value::Null)
    }

    pub fn close(&self, key: &str) {
        if let Some(stop) = self.socks.lock().unwrap().remove(key) { stop.store(true, Ordering::SeqCst); }
    }

    pub fn close_all(&self) {
        for (_, stop) in self.socks.lock().unwrap().drain() { stop.store(true, Ordering::SeqCst); }
    }
}

/// Reads one socket until it closes or the main window stops it. Returns the close code (0 = did not open).
fn run<R: Runtime>(app: &AppHandle<R>, key: &str, url: &str, session: &str, stop: &AtomicBool) -> u16 {
    let Ok(mut req) = url.into_client_request() else { return 0 };
    let h = req.headers_mut();
    h.insert("Origin", HeaderValue::from_static(SITE));
    h.insert("User-Agent", HeaderValue::from_static(concat!("UmbraForge/", env!("CARGO_PKG_VERSION"), " (price check)")));
    let Ok(cookie) = HeaderValue::from_str(&format!("POESESSID={session}")) else { return 0 };
    h.insert("Cookie", cookie);
    let Ok((mut ws, _)) = tungstenite::connect(req) else { return 0 };
    let tcp = match ws.get_ref() { MaybeTlsStream::Plain(s) => Some(s), MaybeTlsStream::Rustls(s) => Some(s.get_ref()), _ => None };
    if let Some(s) = tcp { let _ = s.set_read_timeout(Some(TICK)); }
    if stop.load(Ordering::SeqCst) { let _ = ws.close(None); return 1000; }
    let _ = app.emit_to("main", "native:live", json!({ "id": key, "state": "live" }));
    loop {
        if stop.load(Ordering::SeqCst) { let _ = ws.close(None); let _ = ws.flush(); return 1000; }
        match ws.read() {
            Ok(Message::Text(t)) => {
                if let Some(mut m) = read_message(t.as_str()) {
                    m["id"] = json!(key);
                    let _ = app.emit_to("main", "native:live", m);
                }
            }
            Ok(Message::Close(frame)) => return frame.map(|f| u16::from(f.code)).unwrap_or(1005),
            Ok(_) => {}
            // the read timeout: look at the stop flag again (pongs go out on the next flush)
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => { let _ = ws.flush(); }
            Err(_) => return 1006,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn messages_and_ids() {
        assert_eq!(read_message(r#"{"auth":false}"#).unwrap()["state"], "login");
        let ids = read_message(r#"{"new":["0123456789abcdef0123","bad id","zz"]}"#).unwrap();
        assert_eq!(ids["ids"].as_array().unwrap().len(), 1, "only hex listing ids");
        assert!(read_message(r#"{"new":["nothex!"]}"#).is_none());
        assert_eq!(read_message(r#"{"result":"abcdefghijklmnop.qrstu_v-w"}"#).unwrap()["token"], "abcdefghijklmnop.qrstu_v-w");
        assert!(read_message(r#"{"result":"short"}"#).is_none());
        assert!(read_message("not json").is_none());
        assert!(valid_search_id("aB3_-x"));
        assert!(!valid_search_id("a/b/c/d"));
        assert!(!valid_search_id("abc"));
        assert!(valid_league("Rise of the Abyssal"));
        assert!(!valid_league("  "));
        assert_eq!(url_encode("Rise of the Abyssal"), "Rise%20of%20the%20Abyssal");
        assert!(valid_key("s12") && !valid_key("../x"));
    }
}
