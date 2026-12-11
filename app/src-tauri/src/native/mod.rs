// Game integration (phase 2 of the Guia do Exilado merge). Split by concern:
//   log.rs     Client.txt finder and tail (read only)
//   win.rs     PoE2 focus check (read only), keys with GdE's safeguards, clipboard sequence
//   trade.rs   price check network (trade site, poe.ninja) with the server's rate limits
//   live.rs    live search sockets (the trade site's own "Live"), ids only; the main window fetches
//   price.rs   price check window session (copy, show, place, close by itself)
//   popups.rs  in-game menus (macros, quick regex), chat commands, item popup
//   update.rs  app updates from the project's GitHub releases (checked installer)
//   app.rs     Tauri glue: `native` command, `native:*` events, focus loop, global hotkeys, overlay windows
// `Core` (config + log follower) has no Tauri dependency, so the browser dev server (examples/serve.rs) runs the same
// watcher and hands its events to the UI through a poll endpoint.
pub mod app;
pub mod live;
pub mod log;
pub mod lootfilter;
pub mod obs;
pub mod popups;
pub mod price;
pub mod stash;
pub mod trade;
pub mod trade_auth;
pub mod update;
pub mod win;

use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Default hotkeys (GdE defaults). Empty string = off. Registered only while PoE2 is the foreground window.
pub fn default_config() -> Value {
    json!({
        "log": { "file": null, "character": "" },
        "hotkeys": {
            "omnikey": "CapsLock", "priceCheck": "Ctrl+D", "priceLocked": "Ctrl+Alt+D", "compareItem": "Ctrl+Shift+C",
            "macroMenu": "F3", "hideout": "F5", "regexMenu": "F6", "overGame": "Shift+Space", "runeshape": "Alt+R", "zoneLayouts": "Alt+L", "passiveTree": "Alt+T", "stashPrices": "F7", "myBuild": "Alt+B", "liveSearches": "F8", "escMenu": true
        },
        "omnikey": true,
        // extra text of the game window title that counts as PoE2 (detection cascade, win.rs match_game)
        "game": { "title": "" },
        "overlays": {},
        "obs": { "enabled": false, "port": 47631, "key": "" }
    })
}

/// Saved fields over the defaults, one level deep per section (unknown or mistyped fields fall back).
pub fn merge_config(saved: &Value) -> Value {
    let mut cfg = default_config();
    let Some(saved) = saved.as_object() else { return cfg };
    for (k, v) in saved {
        match (cfg.get_mut(k), v) {
            (Some(Value::Object(dst)), Value::Object(src)) if k != "overlays" => {
                for (sk, sv) in src {
                    let ok = match dst.get(sk) { Some(d) => d.is_null() || sv.is_null() || std::mem::discriminant(d) == std::mem::discriminant(sv), None => false };
                    if ok { dst.insert(sk.clone(), sv.clone()); }
                }
            }
            (Some(Value::Object(_)), Value::Object(_)) => { cfg[k] = v.clone(); }
            (Some(d), v) if std::mem::discriminant(d) == std::mem::discriminant(v) => { cfg[k] = v.clone(); }
            _ => {}
        }
    }
    cfg
}

pub type Sink = Arc<dyn Fn(&str, Value) + Send + Sync>;

struct CoreState {
    cfg: Value,
    tail: log::LogTail,
    restart: bool,
    /// last status event (file, ok, error) and the latest initial-state events, for a UI that opens later
    status: Value,
    snapshot: Vec<Value>,
}

/// Config file + Client.txt follower. Events go to `sink("native:log", ev)`.
#[derive(Clone)]
pub struct Core {
    st: Arc<Mutex<CoreState>>,
    file: PathBuf,
    sink: Sink,
}

const POLL: Duration = Duration::from_millis(500);
const REDETECT: Duration = Duration::from_secs(15);

impl Core {
    pub fn start(user_dir: PathBuf, sink: Sink) -> Self {
        let file = user_dir.join("native.json");
        let saved = std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
        win::set_extra_title(merge_config(&saved)["game"]["title"].as_str().unwrap_or(""));
        let core = Core {
            st: Arc::new(Mutex::new(CoreState { cfg: merge_config(&saved), tail: log::LogTail::new(), restart: true, status: Value::Null, snapshot: Vec::new() })),
            file,
            sink,
        };
        let c = core.clone();
        std::thread::Builder::new().name("umbra-client-log".into()).spawn(move || c.run()).expect("log thread");
        core
    }

    fn resolve(cfg: &Value) -> Option<PathBuf> {
        if let Some(f) = cfg["log"]["file"].as_str().filter(|f| !f.is_empty()) {
            let p = PathBuf::from(f);
            if p.exists() { return Some(p); }
        }
        log::find_client_logs().into_iter().next().map(|f| f.0)
    }

    fn run(&self) {
        let mut last_detect = Instant::now();
        loop {
            let evs = {
                let mut st = self.st.lock().unwrap();
                let auto = st.cfg["log"]["file"].as_str().is_none_or(str::is_empty);
                if !st.restart && auto && last_detect.elapsed() >= REDETECT {
                    // automatic mode: the game may start a newer log (LatestClient.txt); follow it
                    last_detect = Instant::now();
                    if let Some(newest) = log::find_client_logs().into_iter().next() {
                        if st.tail.file.as_ref() != Some(&newest.0) { st.restart = true; }
                    }
                }
                if st.restart {
                    st.restart = false;
                    last_detect = Instant::now();
                    let character = st.cfg["log"]["character"].as_str().unwrap_or("").to_string();
                    st.tail.set_character(&character);
                    let file = Self::resolve(&st.cfg);
                    let evs = st.tail.start(file);
                    st.snapshot = evs.iter().filter(|e| e["initial"] == true).cloned().collect();
                    evs
                } else {
                    st.tail.poll()
                }
            };
            for ev in evs {
                {
                    let mut st = self.st.lock().unwrap();
                    if ev["type"] == "status" { st.status = ev.clone(); }
                    else if !ev["initial"].as_bool().unwrap_or(false) && ev["type"] != "death" {
                        // keep the snapshot current: last area / level / login state
                        let t = ev["type"].as_str().unwrap_or("").to_string();
                        st.snapshot.retain(|s| s["type"] != t.as_str() && !(t == "area" && s["type"] == "login"));
                        let mut e = ev.clone();
                        e["initial"] = json!(true);
                        st.snapshot.push(e);
                    }
                }
                (self.sink)("native:log", ev);
            }
            std::thread::sleep(POLL);
        }
    }

    pub fn config(&self) -> Value { self.st.lock().unwrap().cfg.clone() }

    /// Replaces the config (merged over the defaults), saves it, restarts the follower when the log settings changed.
    pub fn set_config(&self, next: &Value) -> Result<Value, String> {
        let cfg = merge_config(next);
        win::set_extra_title(cfg["game"]["title"].as_str().unwrap_or(""));
        let mut st = self.st.lock().unwrap();
        if st.cfg["log"] != cfg["log"] { st.restart = true; }
        st.cfg = cfg.clone();
        drop(st);
        if let Some(dir) = self.file.parent() { let _ = std::fs::create_dir_all(dir); }
        std::fs::write(&self.file, serde_json::to_string_pretty(&cfg).unwrap()).map_err(|e| e.to_string())?;
        Ok(cfg)
    }

    /// Saves one overlay position without touching the rest.
    /// Saves where the player left an overlay; `docked` = stuck to the bottom of its screen (app.rs dock_y).
    pub fn set_overlay_pos(&self, kind: &str, x: i32, y: i32, docked: bool) {
        let mut cfg = self.config();
        cfg["overlays"][kind] = if docked { json!({ "x": x, "y": y, "dock": "bottom" }) } else { json!({ "x": x, "y": y }) };
        let _ = self.set_config(&cfg);
    }

    pub fn restart_log(&self) { self.st.lock().unwrap().restart = true; }

    /// { status, state: [initial events] }: what the UI needs when it opens after the log started.
    pub fn log_state(&self) -> Value {
        let st = self.st.lock().unwrap();
        json!({ "status": st.status, "state": st.snapshot })
    }

    pub fn log_candidates() -> Value {
        Value::Array(log::find_client_logs().into_iter().map(|(f, mtime, size)| json!({ "file": f.to_string_lossy(), "mtime": mtime, "size": size })).collect())
    }

    /// Calls shared by the app and the dev server (no windows, no keys).
    pub fn call(&self, cmd: &str, args: &Value) -> Result<Value, String> {
        Ok(match cmd {
            "config_get" => self.config(),
            "config_set" => self.set_config(args)?,
            "config_defaults" => default_config(),
            "log_state" => self.log_state(),
            "log_candidates" => Self::log_candidates(),
            "log_restart" => { self.restart_log(); Value::Null }
            "env" => json!({ "focus": win::foreground_info(), "native": win::AVAILABLE }),
            // Filtro tab, read only (the dev server has no Documents path from Tauri; the app overrides filter_list)
            "filter_list" => lootfilter::list_json(args["dir"].as_str().unwrap_or(""), None),
            "filter_read" => lootfilter::read_json(args["dir"].as_str().unwrap_or(""), args["file"].as_str().unwrap_or(""))?,
            _ => return Err(format!("unknown native call: {cmd}")),
        })
    }
}

/// Event queue for the dev server's poll endpoint (the app pushes events to the webview instead).
#[derive(Clone, Default)]
pub struct Queue(Arc<Mutex<(u64, VecDeque<(u64, String, Value)>)>>);

impl Queue {
    pub fn push(&self, name: &str, ev: Value) {
        let mut q = self.0.lock().unwrap();
        q.0 += 1;
        let id = q.0;
        q.1.push_back((id, name.to_string(), ev));
        while q.1.len() > 500 { q.1.pop_front(); }
    }
    /// Events after `since`, and the newest id.
    pub fn since(&self, since: u64) -> Value {
        let q = self.0.lock().unwrap();
        json!({ "last": q.0, "events": q.1.iter().filter(|e| e.0 > since).map(|e| json!({ "name": e.1, "payload": e.2 })).collect::<Vec<_>>() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn config_merge() {
        let c = merge_config(&json!({ "hotkeys": { "omnikey": "", "priceCheck": 5, "bogus": "x" }, "log": { "file": "C:/x.txt" }, "omnikey": "yes", "overlays": { "hud": { "x": 1, "y": 2, "dock": "bottom" } } }));
        assert_eq!(c["hotkeys"]["omnikey"], "", "empty = off is kept");
        assert_eq!(c["hotkeys"]["priceCheck"], "Ctrl+D", "wrong type falls back");
        assert!(c["hotkeys"].get("bogus").is_none());
        assert_eq!(c["log"]["file"], "C:/x.txt");
        assert_eq!(c["log"]["character"], "");
        assert_eq!(c["omnikey"], true);
        assert_eq!(c["overlays"]["hud"]["y"], 2);
        assert_eq!(c["overlays"]["hud"]["dock"], "bottom", "the bottom magnet survives a restart");
        assert_eq!(merge_config(&Value::Null), default_config());
    }

    #[test]
    fn core_follows_a_log() {
        let dir = std::env::temp_dir().join(format!("umbra-core-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let log = dir.join("Client.txt");
        std::fs::write(&log, "2026/11/29 09:01:00 1 2 [DEBUG Client 1] Generating level 1 area \"G1_1\" with seed 1\n").unwrap();
        let q = Queue::default();
        let qq = q.clone();
        let core = Core::start(dir.clone(), Arc::new(move |n, e| qq.push(n, e)));
        core.set_config(&json!({ "log": { "file": log.to_string_lossy() } })).unwrap();
        std::thread::sleep(Duration::from_millis(1300));
        let st = core.log_state();
        assert_eq!(st["status"]["ok"], true, "{st}");
        assert_eq!(st["state"][0]["areaId"], "g1_1");
        let mut f = std::fs::OpenOptions::new().append(true).open(&log).unwrap();
        std::io::Write::write_all(&mut f, b"2026/11/29 09:02:00 1 2 [DEBUG Client 1] Generating level 2 area \"G1_2\" with seed 2\n").unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        let evs = q.since(0);
        let areas: Vec<_> = evs["events"].as_array().unwrap().iter().filter(|e| e["payload"]["type"] == "area").map(|e| e["payload"]["areaId"].clone()).collect();
        assert_eq!(areas.last().unwrap(), "g1_2");
        assert_eq!(core.log_state()["state"][0]["areaId"], "g1_2", "snapshot follows new events");
        assert!(dir.join("native.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
