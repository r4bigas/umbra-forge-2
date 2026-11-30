// OBS mirror, ported from Guia do Exilado (MIT: electron/obs-server.cjs). A local page for an OBS Browser Source
// shows the same overlays the player sees over the game (HUD, item and waystone popup, macro and quick regex menus,
// alarm and pinned notes), each at its place on the screen and only while it is visible. Mirrored by DATA, never by
// images: the OBS page loads the overlay pages themselves and gets the same payloads the overlay windows get.
//
// Safety (as in GdE):
//  - off by default; listens on 127.0.0.1 only (never the network) and checks the Host header (DNS rebinding);
//  - the data stream needs the secret key (constant-time compare); the page and the app's own files do not;
//  - read only: OBS sends nothing to the app; nothing goes to the internet;
//  - storage mirror: only the few saved lists the mirrored overlays read (WHITELIST), never paths or account data.
// Not ported: GdE's rrweb replay of the whole app window opened with ESC over the game.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const DEFAULT_PORT: u16 = 47631;
/// Overlays mirrored to OBS. The price window is left out: it runs its own trade queries.
pub const MIRROR: &[&str] = &["hud", "item", "macros", "regex", "alarm", "note"];
/// localStorage keys the mirrored overlays read (same origin trick does not exist for the OBS page).
pub const WHITELIST: &[&str] = &["gde.macros.v1", "gde.regex.saved", "gde.regex.quick", "gde.mapinfo", "umbra-forge:lang"];

/// App files for the OBS page: (bytes, mime) of a path like "forge/overlay.html".
pub type Assets = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;

#[derive(Default)]
struct St {
    port: u16,
    key: String,
    running: bool,
    error: String,
    clients: Vec<TcpStream>,
    screen: Option<(i32, i32)>,
    layers: HashMap<String, Value>,
    last: HashMap<String, Value>,
    store: serde_json::Map<String, Value>,
}

#[derive(Clone)]
pub struct Obs {
    st: Arc<Mutex<St>>,
    gen: Arc<AtomicU64>,
    assets: Assets,
}

impl Obs {
    pub fn new(assets: Assets) -> Self { Obs { st: Arc::default(), gen: Arc::default(), assets } }

    /// Starts, restarts or stops the server from the config ({ obs: { enabled, port, key } }).
    pub fn sync(&self, cfg: &Value) {
        let c = &cfg["obs"];
        let key = c["key"].as_str().unwrap_or("").to_string();
        let want = c["enabled"].as_bool().unwrap_or(false) && key.len() >= 16;
        let port = c["port"].as_u64().filter(|p| (1024..=65535).contains(p)).unwrap_or(DEFAULT_PORT as u64) as u16;
        let mut st = self.st.lock().unwrap();
        if want && st.running && st.port == port && st.key == key { return; }
        if !want && !st.running { st.error.clear(); return; }
        // stop the old one (its accept loop sees the new generation) and drop its clients
        let gen = self.gen.fetch_add(1, Ordering::SeqCst) + 1;
        for c in st.clients.drain(..) { let _ = c.shutdown(std::net::Shutdown::Both); }
        st.running = false;
        st.error.clear();
        if !want { return; }
        st.port = port;
        st.key = key;
        match TcpListener::bind(("127.0.0.1", port)) {
            Ok(l) => {
                let _ = l.set_nonblocking(true);
                st.running = true;
                drop(st);
                let me = self.clone();
                std::thread::Builder::new().name("umbra-obs".into()).spawn(move || me.serve(l, gen)).ok();
            }
            Err(e) => st.error = if e.kind() == std::io::ErrorKind::AddrInUse { "port-in-use".into() } else { e.to_string() },
        }
    }

    pub fn state(&self) -> Value {
        let st = self.st.lock().unwrap();
        json!({ "running": st.running, "port": st.port, "error": st.error, "clients": st.clients.len() })
    }
    pub fn has_clients(&self) -> bool { let st = self.st.lock().unwrap(); st.running && !st.clients.is_empty() }

    /// A payload an overlay window got. "show"/state payloads come back to a source that connects later.
    pub fn publish(&self, kind: &str, payload: &Value) {
        if !MIRROR.contains(&kind) { return; }
        let mut st = self.st.lock().unwrap();
        if !st.running { return; }
        if payload["type"] != "key" { st.last.insert(kind.to_string(), payload.clone()); }
        let ev = sse("ov", &json!({ "kind": kind, "payload": payload }));
        broadcast(&mut st, &ev);
    }

    /// A saved list the mirrored overlays read changed (main window store.js).
    pub fn store(&self, key: &str, value: &Value) {
        if !WHITELIST.contains(&key) { return; }
        let mut st = self.st.lock().unwrap();
        st.store.insert(key.to_string(), value.clone());
        if !st.running { return; }
        let ev = sse("store", &json!({ key: value }));
        broadcast(&mut st, &ev);
    }

    /// Screen size (physical px) and where each mirrored overlay is (None = hidden). Sent only on change.
    pub fn set_screen(&self, w: i32, h: i32) {
        let mut st = self.st.lock().unwrap();
        if st.screen == Some((w, h)) { return; }
        st.screen = Some((w, h));
        let ev = sse("screen", &json!({ "w": w, "h": h }));
        broadcast(&mut st, &ev);
    }
    pub fn set_layer(&self, kind: &str, rect: Option<(i32, i32, u32, u32, f64)>) {
        let v = match rect {
            Some((x, y, w, h, sf)) => json!({ "kind": kind, "shown": true, "x": x, "y": y, "w": w, "h": h, "sf": sf }),
            None => json!({ "kind": kind, "shown": false }),
        };
        let mut st = self.st.lock().unwrap();
        let prev = st.layers.get(kind);
        if prev == Some(&v) || (prev.is_none() && rect.is_none()) { return; }
        st.layers.insert(kind.to_string(), v.clone());
        let ev = sse("layer", &v);
        broadcast(&mut st, &ev);
    }

    fn serve(self, l: TcpListener, gen: u64) {
        let mut ping = Instant::now();
        while self.gen.load(Ordering::SeqCst) == gen {
            match l.accept() {
                Ok((s, _)) => { let me = self.clone(); std::thread::spawn(move || me.handle(s)); }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(50)),
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
            if ping.elapsed() > Duration::from_secs(15) {
                ping = Instant::now();
                broadcast(&mut self.st.lock().unwrap(), ": ping\n\n");
            }
        }
    }

    fn handle(&self, mut s: TcpStream) {
        let _ = s.set_nonblocking(false);
        let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buf = Vec::new();
        let mut chunk = [0u8; 2048];
        while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
            match s.read(&mut chunk) { Ok(0) | Err(_) => return, Ok(n) => buf.extend_from_slice(&chunk[..n]) }
            if buf.len() > 16 * 1024 { return; }
        }
        let head = String::from_utf8_lossy(&buf).to_string();
        let mut lines = head.split("\r\n");
        let mut first = lines.next().unwrap_or("").split(' ');
        let (method, target) = (first.next().unwrap_or(""), first.next().unwrap_or("/"));
        let host = lines.find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("host")).map(|(_, v)| v.trim().to_string())).unwrap_or_default();
        let (port, key) = { let st = self.st.lock().unwrap(); (st.port, st.key.clone()) };
        if !host_ok(&host, port) || !(method == "GET" || method == "HEAD") { return reply(&mut s, 403, "text/plain", b"forbidden"); }
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        // the page and the app's own files (open source, read only); the data needs the key
        if path == "/" || path == "/index.html" { return self.file(&mut s, "forge/obs.html"); }
        if let Some(rel) = path.strip_prefix("/app/") {
            let rel = percent_decode(rel);
            if rel.contains("..") || rel.contains('\\') || !(rel.starts_with("forge/") || rel.starts_with("assets/")) { return reply(&mut s, 404, "text/plain", b"not found"); }
            return self.file(&mut s, &rel);
        }
        if !key_ok(&key, &query_get(query, "key")) { return reply(&mut s, 401, "text/plain", b"key"); }
        if path == "/obs-api/events" {
            let mut st = self.st.lock().unwrap();
            let mut out = String::from("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: keep-alive\r\n\r\n");
            // saved lists first: the overlay pages read them when a payload arrives
            out += &sse("store", &Value::Object(st.store.clone()));
            if let Some((w, h)) = st.screen { out += &sse("screen", &json!({ "w": w, "h": h })); }
            for v in st.layers.values() { out += &sse("layer", v); }
            for (k, p) in &st.last { out += &sse("ov", &json!({ "kind": k, "payload": p })); }
            if s.write_all(out.as_bytes()).is_ok() { let _ = s.set_write_timeout(Some(Duration::from_millis(150))); st.clients.push(s); }
            return;
        }
        reply(&mut s, 404, "text/plain", b"not found")
    }

    fn file(&self, s: &mut TcpStream, rel: &str) {
        match (self.assets)(rel) {
            Some((bytes, mime)) => reply(s, 200, &mime, &bytes),
            None => reply(s, 404, "text/plain", b"not found"),
        }
    }
}

fn broadcast(st: &mut St, text: &str) {
    st.clients.retain_mut(|c| c.write_all(text.as_bytes()).is_ok());
}
fn sse(event: &str, data: &Value) -> String { format!("event: {event}\ndata: {data}\n\n") }
fn reply(s: &mut TcpStream, code: u16, mime: &str, body: &[u8]) {
    let status = match code { 200 => "OK", 401 => "Unauthorized", 403 => "Forbidden", _ => "Not Found" };
    let head = format!("HTTP/1.1 {code} {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", body.len());
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
}
pub fn host_ok(host: &str, port: u16) -> bool { host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}") }
/// Constant-time compare (GdE timingSafeEqual); an empty key never matches.
pub fn key_ok(want: &str, got: &str) -> bool {
    if want.is_empty() || want.len() != got.len() { return false; }
    want.bytes().zip(got.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0
}
fn query_get(q: &str, name: &str) -> String {
    q.split('&').find_map(|p| p.split_once('=').filter(|(k, _)| *k == name).map(|(_, v)| percent_decode(v))).unwrap_or_default()
}
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
pub fn mime_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8", "js" | "mjs" => "text/javascript; charset=utf-8", "css" => "text/css; charset=utf-8",
        "json" => "application/json", "png" => "image/png", "webp" => "image/webp", "svg" => "image/svg+xml",
        "woff2" => "font/woff2", "woff" => "font/woff", "ttf" => "font/ttf", "ico" => "image/x-icon", _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn get(port: u16, req: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_millis(800))).unwrap();
        s.write_all(req.as_bytes()).unwrap();
        let mut out = Vec::new();
        let mut b = [0u8; 4096];
        while let Ok(n) = s.read(&mut b) { if n == 0 { break; } out.extend_from_slice(&b[..n]); }
        String::from_utf8_lossy(&out).into_owned()
    }
    #[test]
    fn keys_hosts_and_stream() {
        assert!(key_ok("abcdef0123456789", "abcdef0123456789"));
        assert!(!key_ok("abcdef0123456789", "abcdef012345678x"));
        assert!(!key_ok("", ""));
        assert!(host_ok("127.0.0.1:47631", 47631) && host_ok("localhost:47631", 47631));
        assert!(!host_ok("evil.com:47631", 47631) && !host_ok("192.168.0.2:47631", 47631));
        assert_eq!(percent_decode("a%20b+c"), "a b c");

        let obs = Obs::new(Arc::new(|p: &str| (p == "forge/obs.html").then(|| (b"<html>obs</html>".to_vec(), "text/html".to_string()))));
        let key = "k1k2k3k4k5k6k7k8k9";
        let port = 47699;
        obs.sync(&json!({ "obs": { "enabled": true, "port": port, "key": key } }));
        assert_eq!(obs.state()["running"], true, "{}", obs.state());
        obs.store("gde.macros.v1", &json!({ "items": [] }));
        obs.store("gde.secret", &json!(1)); // not mirrored
        obs.publish("item", &json!({ "type": "show", "text": "x" }));
        obs.publish("price", &json!({ "type": "show" })); // not mirrored
        obs.set_layer("item", Some((10, 20, 300, 200, 1.5)));
        let h = format!("Host: 127.0.0.1:{port}\r\n");
        assert!(get(port, &format!("GET / HTTP/1.1\r\n{h}\r\n")).contains("<html>obs</html>"));
        assert!(get(port, "GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n").starts_with("HTTP/1.1 403"));
        assert!(get(port, &format!("POST / HTTP/1.1\r\n{h}\r\n")).starts_with("HTTP/1.1 403"));
        assert!(get(port, &format!("GET /obs-api/events?key=nope HTTP/1.1\r\n{h}\r\n")).starts_with("HTTP/1.1 401"));
        assert!(get(port, &format!("GET /app/../native.json HTTP/1.1\r\n{h}\r\n")).starts_with("HTTP/1.1 404"));
        let ev = get(port, &format!("GET /obs-api/events?key={key} HTTP/1.1\r\n{h}\r\n"));
        assert!(ev.contains("event: store") && ev.contains("gde.macros.v1") && !ev.contains("gde.secret"), "{ev}");
        assert!(ev.contains("\"kind\":\"item\"") && ev.contains("\"x\":10") && !ev.contains("price"), "{ev}");
        obs.sync(&json!({ "obs": { "enabled": false } }));
        assert_eq!(obs.state()["running"], false);
        std::thread::sleep(Duration::from_millis(150));
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err() || get(port, &format!("GET / HTTP/1.1\r\n{h}\r\n")).is_empty(), "stopped");
    }
}
