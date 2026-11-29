// Dev server: serves the project folder and exposes PoB's engine at POST /pob, so the full
// desktop UI can run in any browser (http://localhost:8741/forge/). Local only.
// The game integration's Client.txt watcher runs here too: POST /native { cmd, args } and GET /native/poll?since=N
// (events queued for the page). Test the Campanha UI with a fake log: UMBRA_CLIENT_LOG=<path to a Client.txt>.
// Hotkeys, overlays and keys exist only in the app.
// cargo run --example serve
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::Arc;
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};
use umbra_forge_2_lib::native::{Core, Queue};

fn main() {
    let root: PathBuf = std::env::current_dir().unwrap().join("../..").canonicalize().unwrap();
    let engine = Engine::start(default_pob_dir(), std::env::temp_dir().join("umbra-forge-2-serve")).expect("engine boot");
    let queue = Queue::default();
    let q = queue.clone();
    let native = Core::start(std::env::temp_dir().join("umbra-forge-2-serve"), Arc::new(move |name, ev| q.push(name, ev)));
    let listener = TcpListener::bind("127.0.0.1:8741").expect("bind 8741");
    eprintln!("Umbra Forge 2 dev: http://localhost:8741/forge/  (root {})", root.display());
    for stream in listener.incoming().flatten() {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() { continue; }
        let mut parts = line.split_whitespace();
        let (method, path) = (parts.next().unwrap_or("").to_string(), parts.next().unwrap_or("/").to_string());
        let mut len = 0usize;
        loop {
            let mut h = String::new();
            if reader.read_line(&mut h).is_err() || h == "\r\n" || h.is_empty() { break; }
            if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") { len = v.trim().parse().unwrap_or(0); }
        }
        let mut out = stream;
        let (status, ctype, body): (&str, &str, Vec<u8>) = if method == "POST" && path == "/pob" {
            let mut buf = vec![0; len];
            let _ = reader.read_exact(&mut buf);
            let req: serde_json::Value = serde_json::from_slice(&buf).unwrap_or_default();
            match engine.call(req["method"].as_str().unwrap_or(""), req["args"].as_str().unwrap_or("")) {
                Ok(r) => ("200 OK", "application/json", r.into_bytes()),
                Err(e) => ("500 Internal Server Error", "text/plain; charset=utf-8", e.into_bytes()),
            }
        } else if method == "POST" && path == "/native" {
            let mut buf = vec![0; len];
            let _ = reader.read_exact(&mut buf);
            let req: serde_json::Value = serde_json::from_slice(&buf).unwrap_or_default();
            let args: serde_json::Value = serde_json::from_str(req["args"].as_str().unwrap_or("null")).unwrap_or_default();
            match native.call(req["cmd"].as_str().unwrap_or(""), &args) {
                Ok(r) => ("200 OK", "application/json", r.to_string().into_bytes()),
                Err(e) => ("500 Internal Server Error", "text/plain; charset=utf-8", e.into_bytes()),
            }
        } else if method == "GET" && path.starts_with("/native/poll") {
            let since = path.split("since=").nth(1).and_then(|v| v.split('&').next()).and_then(|v| v.parse().ok()).unwrap_or(0);
            ("200 OK", "application/json", queue.since(since).to_string().into_bytes())
        } else {
            let rel = path.split(['?', '#']).next().unwrap_or("/").trim_start_matches('/').replace("%20", " ");
            let mut file = root.join(&rel);
            if file.is_dir() { file = file.join("index.html"); }
            match file.canonicalize().ok().filter(|f| f.starts_with(&root)).and_then(|f| std::fs::read(&f).ok().map(|b| (f, b))) {
                Some((f, b)) => {
                    let ext = f.extension().and_then(|e| e.to_str()).unwrap_or("");
                    let ct = match ext { "html" => "text/html; charset=utf-8", "js" | "mjs" => "text/javascript", "css" => "text/css", "json" => "application/json",
                        "png" => "image/png", "jpg" => "image/jpeg", "webp" => "image/webp", "svg" => "image/svg+xml", _ => "application/octet-stream" };
                    ("200 OK", ct, b)
                }
                None => ("404 Not Found", "text/plain", b"not found".to_vec()),
            }
        };
        let _ = write!(out, "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
        let _ = out.write_all(&body);
    }
}
