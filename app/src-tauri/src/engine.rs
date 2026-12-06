// Runs Path of Building's Lua engine on a dedicated thread and serves JSON calls to it.
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use mlua::{Function, Lua, LuaOptions, StdLib};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Instant;

const HEADLESS: &str = include_str!("../../engine/headless.lua");
const API: &str = include_str!("../../engine/api.lua");
/// Trade upgrade search (GdE trader_bridge.lua), loaded by api.trader on first use.
const TRADER: &str = include_str!("../../engine/trader.lua");
/// PoE2 mod families (from PoB Redux), loaded by the rare designer on first use.
const MOD_FAMILIES: &str = include_str!("../../engine/mod_families.lua");

type Reply = mpsc::Sender<Result<String, String>>;

pub struct Engine {
    tx: mpsc::Sender<(String, String, Reply)>,
}

/// Default PoB2 Community install (the installer puts it under %APPDATA%).
pub fn default_pob_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("POB_DIR") {
        return dir.into();
    }
    let installed = PathBuf::from(std::env::var("APPDATA").unwrap_or_default()).join("Path of Building Community (PoE2)");
    // Umbra's own installer ships a PoB2 copy in <exe dir>/pob2 for machines without PoB2
    let bundled = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("pob2")));
    match bundled {
        Some(b) if !installed.join("Launch.lua").exists() && b.join("Launch.lua").exists() => b,
        _ => installed,
    }
}

/// Patch-day overrides folder, first that exists: $UMBRA_OVERRIDES, <exe dir>/overrides, (debug) engine/overrides.
pub fn default_overrides_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(d) = std::env::var("UMBRA_OVERRIDES") {
        candidates.push(PathBuf::from(d));
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("overrides"))) {
        candidates.push(dir);
    }
    if cfg!(debug_assertions) {
        candidates.push(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../engine/overrides")));
    }
    candidates.into_iter().find(|p| p.is_dir())
}

/// Every file under `root` as (forward-slash relative path, bytes).
fn read_overrides(root: &Path) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = e.path();
            if path.is_dir() {
                stack.push(path);
            } else if let (Ok(rel), Ok(bytes)) = (path.strip_prefix(root), std::fs::read(&path)) {
                out.push((rel.to_string_lossy().replace('\\', "/"), bytes));
            }
        }
    }
    out
}

/// PoB's installed release from manifest.xml (`<Version ... number="0.23.1"`); read here because `launch` does not exist yet.
fn installed_version(pob_dir: &Path) -> Option<String> {
    let manifest = std::fs::read_to_string(pob_dir.join("manifest.xml")).ok()?;
    let rest = manifest.split("<Version").nth(1)?.split("number=\"").nth(1)?;
    Some(rest.split('"').next()?.to_string())
}

impl Engine {
    pub fn start(pob_dir: PathBuf, user_dir: PathBuf) -> Result<Self, String> {
        Self::start_with_overrides(pob_dir, user_dir, default_overrides_dir())
    }

    pub fn start_with_overrides(pob_dir: PathBuf, user_dir: PathBuf, overrides: Option<PathBuf>) -> Result<Self, String> {
        if !pob_dir.join("Launch.lua").exists() {
            return Err(format!("Path of Building não encontrado em {}", pob_dir.display()));
        }
        let (tx, rx) = mpsc::channel::<(String, String, Reply)>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("pob-engine".into())
            .stack_size(256 << 20) // PoB's calc recursion is deep
            .spawn(move || {
                let dispatch = match boot(&pob_dir, &user_dir, overrides.as_deref()) {
                    Ok(f) => {
                        let _ = ready_tx.send(Ok(()));
                        f
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e.to_string()));
                        return;
                    }
                };
                for (method, args, reply) in rx {
                    let res = dispatch.call::<String>((method, args)).map_err(|e| e.to_string());
                    let _ = reply.send(res);
                }
            })
            .map_err(|e| e.to_string())?;
        ready_rx.recv().map_err(|e| e.to_string())??;
        Ok(Self { tx })
    }

    pub fn call(&self, method: &str, args: &str) -> Result<String, String> {
        let (rtx, rrx) = mpsc::channel();
        self.tx
            .send((method.to_string(), args.to_string(), rtx))
            .map_err(|_| "motor do PoB parou".to_string())?;
        rrx.recv().map_err(|_| "motor do PoB parou".to_string())?
    }
}

/// Open a URL in the user's default browser without a console window.
fn open_url(url: &str) {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return;
    }
    let mut cmd = std::process::Command::new("rundll32");
    cmd.args(["url.dll,FileProtocolHandler", url]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let _ = cmd.spawn();
}

/// A sub-script return value, kept typed (PoB compares e.g. an HTTP status as a number).
enum SubVal { Str(String), Num(f64), Bool(bool), Nil }

/// One PoB sub-script in a fresh Lua state (same LuaJIT, same module paths).
fn run_subscript(script: &str, args: Vec<SubVal>) -> Result<Vec<SubVal>, String> {
    let lua = unsafe { Lua::unsafe_new_with(StdLib::ALL, LuaOptions::new()) };
    let run = || -> mlua::Result<Vec<SubVal>> {
        let g = lua.globals();
        let package: mlua::Table = g.get("package")?;
        package.set("path", "lua/?.lua;lua/?/init.lua;./?.lua")?;
        package.set("cpath", "./?.dll")?;
        // URL queries are cut: LaunchServer logs the authorize URL, which carries the OAuth state and PKCE challenge
        let con: Function = lua.load(r#"return function(fmt, ...) io.stderr:write("[subscript] ", (string.format(fmt, ...):gsub("(https?://[^%s?#]+)[?#]%S*", "%1?...")), "\n") end"#).eval()?;
        g.set("ConPrintf", con)?;
        g.set("OpenURL", lua.create_function(|_, url: String| {
            // host only: the authorize URL carries the OAuth state and PKCE challenge
            let host = url.split("://").nth(1).and_then(|r| r.split(['/', '?', '#']).next()).unwrap_or("?");
            eprintln!("[subscript] OpenURL {host}");
            open_url(&url);
            Ok(())
        })?)?;
        g.set("Copy", lua.create_function(|_, _t: String| Ok(()))?)?;
        let f = lua.load(script).set_name("@subscript").into_function()?;
        let mut call_args = mlua::MultiValue::new();
        for a in args {
            call_args.push_back(match a {
                SubVal::Str(t) => mlua::Value::String(lua.create_string(&t)?),
                SubVal::Num(n) => mlua::Value::Number(n),
                SubVal::Bool(b) => mlua::Value::Boolean(b),
                SubVal::Nil => mlua::Value::Nil,
            });
        }
        let vals: mlua::MultiValue = f.call(call_args)?;
        Ok(vals.into_iter().map(|v| match v {
            mlua::Value::String(s) => SubVal::Str(s.to_string_lossy().to_string()),
            mlua::Value::Integer(i) => SubVal::Num(i as f64),
            mlua::Value::Number(n) => SubVal::Num(n),
            mlua::Value::Boolean(b) => SubVal::Bool(b),
            _ => SubVal::Nil,
        }).collect())
    };
    run().map_err(|e| e.to_string())
}

fn boot(pob_dir: &Path, user_dir: &Path, overrides: Option<&Path>) -> mlua::Result<Function> {
    // Resolve relative host paths before the cwd moves, or they would point inside the PoB install.
    let pob_dir = &std::path::absolute(pob_dir).map_err(mlua::Error::external)?;
    let user_dir = &std::path::absolute(user_dir).map_err(mlua::Error::external)?;
    let overrides = overrides.map(|o| std::path::absolute(o).unwrap_or_else(|_| o.to_path_buf()));
    let overrides = overrides.as_deref();
    // PoB loads everything with paths relative to its install folder.
    std::env::set_current_dir(pob_dir).map_err(mlua::Error::external)?;
    std::fs::create_dir_all(user_dir).map_err(mlua::Error::external)?;
    // unsafe_new: PoB needs C modules (lua-utf8.dll) and the jit library.
    let lua = unsafe { Lua::unsafe_new_with(StdLib::ALL, LuaOptions::new()) };
    let g = lua.globals();
    let package: mlua::Table = g.get("package")?;
    package.set("path", "lua/?.lua;lua/?/init.lua;./?.lua")?;
    package.set("cpath", "./?.dll")?;

    let started = Instant::now();
    g.set("__host_time", lua.create_function(move |_, ()| Ok(started.elapsed().as_millis() as f64))?)?;
    g.set("__host_user_dir", format!("{}/", user_dir.to_string_lossy().replace('\\', "/")))?;
    g.set(
        "__host_inflate",
        lua.create_function(|lua, data: mlua::String| {
            let mut out = Vec::new();
            match ZlibDecoder::new(&data.as_bytes()[..]).read_to_end(&mut out) {
                Ok(_) => Ok(Some(lua.create_string(&out)?)),
                Err(_) => Ok(None),
            }
        })?,
    )?;
    g.set(
        "__host_deflate",
        lua.create_function(|lua, data: mlua::String| {
            let mut enc = ZlibEncoder::new(Vec::new(), Compression::best());
            enc.write_all(&data.as_bytes()).map_err(mlua::Error::external)?;
            lua.create_string(&enc.finish().map_err(mlua::Error::external)?)
        })?,
    )?;

    g.set(
        "__host_list_dir",
        lua.create_function(|lua, dir: String| {
            let list = lua.create_table()?;
            if let Ok(rd) = std::fs::read_dir(&dir) {
                for e in rd.flatten() {
                    let t = lua.create_table()?;
                    t.set("name", e.file_name().to_string_lossy().to_string())?;
                    let modified = e.metadata().and_then(|m| m.modified()).ok()
                        .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                    t.set("modified", modified)?;
                    t.set("dir", e.file_type().map(|f| f.is_dir()).unwrap_or(false))?;
                    list.push(t)?;
                }
            }
            Ok(list)
        })?,
    )?;

    // PoB sub-scripts (LaunchSubScript) run in their own Lua state on a worker thread, like SimpleGraphic does.
    // Allow-list: only the exact text of PoB2's own LaunchServer.lua (OAuth callback server, ports 49082-49084) runs;
    // any other script (self-updater, build-site uploads...) gets nil, as if LaunchSubScript had failed.
    // (PoB reads it in text mode, so compare without CRs)
    let launch_server = std::fs::read_to_string("LaunchServer.lua").ok().map(|t| t.replace('\r', ""));
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    type SubResult = Result<Vec<SubVal>, String>;
    let subs: Arc<Mutex<(u32, HashMap<u32, Option<SubResult>>)>> = Arc::new(Mutex::new((0, HashMap::new())));
    let s = subs.clone();
    g.set(
        "__host_subscript_launch",
        lua.create_function(move |_, (script, args): (String, mlua::Variadic<mlua::Value>)| {
            if launch_server.as_deref() != Some(script.replace('\r', "").as_str()) {
                eprintln!("[subscript] refused ({} bytes)", script.len());
                return Ok(None);
            }
            let mut guard = s.lock().unwrap();
            guard.0 += 1;
            let id = guard.0;
            guard.1.insert(id, None);
            drop(guard);
            let s2 = s.clone();
            // keep arg types and nil holes (PoB passes e.g. proxyURL = nil)
            let args: Vec<SubVal> = args.into_iter().map(|v| match v {
                mlua::Value::String(s) => SubVal::Str(s.to_string_lossy().to_string()),
                mlua::Value::Integer(i) => SubVal::Num(i as f64),
                mlua::Value::Number(n) => SubVal::Num(n),
                mlua::Value::Boolean(b) => SubVal::Bool(b),
                _ => SubVal::Nil,
            }).collect();
            std::thread::spawn(move || {
                let res = run_subscript(&script, args);
                s2.lock().unwrap().1.insert(id, Some(res));
            });
            Ok(Some(id))
        })?,
    )?;
    let s = subs.clone();
    g.set(
        "__host_subscript_poll",
        // finished sub-scripts as { {id, ok, err|values...}, ... }; running ones stay
        lua.create_function(move |lua, ()| {
            let out = lua.create_table()?;
            let mut guard = s.lock().unwrap();
            let done: Vec<u32> = guard.1.iter().filter(|(_, v)| v.is_some()).map(|(k, _)| *k).collect();
            for id in done {
                let res = guard.1.remove(&id).flatten().unwrap();
                let t = lua.create_table()?;
                t.set("id", id)?;
                match res {
                    Ok(vals) => {
                        t.set("ok", true)?;
                        let v = lua.create_table()?;
                        v.set("n", vals.len())?; // keep nil holes: PoB's callbacks take (code, errMsg, state, port)
                        for (i, x) in vals.into_iter().enumerate() {
                            match x {
                                SubVal::Str(t) => v.set(i + 1, t)?,
                                SubVal::Num(n) => v.set(i + 1, n)?,
                                SubVal::Bool(b) => v.set(i + 1, b)?,
                                SubVal::Nil => {}
                            }
                        }
                        t.set("values", v)?;
                    }
                    Err(e) => { t.set("ok", false)?; t.set("err", e)?; }
                }
                out.push(t)?;
            }
            Ok(out)
        })?,
    )?;
    let s = subs.clone();
    g.set("__host_subscript_running", lua.create_function(move |_, id: u32| Ok(matches!(s.lock().unwrap().1.get(&id), Some(None))))?)?;

    // Folder helpers for the builds list (os.execute would flash a console window in the GUI app).
    g.set(
        "__host_mkdir",
        lua.create_function(|_, dir: String| Ok(std::fs::create_dir_all(&dir).map_err(|e| e.to_string()).err()))?,
    )?;
    g.set(
        "__host_rmdir",
        // only empty folders: removing a folder never deletes builds inside it
        lua.create_function(|_, dir: String| Ok(std::fs::remove_dir(&dir).map_err(|e| e.to_string()).err()))?,
    )?;

    // Blocking HTTP for PoB's launch:DownloadPage (account import, build-site URLs, trade leagues).
    // Returns (status, body, error); a generic User-Agent, never anything about the user.
    g.set(
        "__host_http",
        // no_redirect: api.http_get checks its host allow-list on the first URL only, so it must not follow redirects
        lua.create_function(|lua, (url, header, body, no_redirect): (String, Option<String>, Option<mlua::String>, Option<bool>)| {
            // tests (api_sweep) run with UMBRA_OFFLINE: every download fails here, nothing leaves the machine
            if std::env::var_os("UMBRA_OFFLINE").is_some() {
                eprintln!("[offline] {} {url}", if body.is_some() { "POST" } else { "GET" });
                return Ok((0u16, lua.create_string("")?, Some("offline".to_string()), String::new()));
            }
            let agent = ureq::AgentBuilder::new()
                .timeout(std::time::Duration::from_secs(30))
                .redirects(if no_redirect == Some(true) { 0 } else { 5 })
                .user_agent(concat!("UmbraForge/", env!("CARGO_PKG_VERSION"), " (Path of Building engine)"))
                .build();
            let mut req = match &body { Some(_) => agent.post(&url), None => agent.get(&url) };
            let mut has_type = false;
            for line in header.as_deref().unwrap_or("").lines() {
                if let Some((k, v)) = line.split_once(':') {
                    has_type |= k.trim().eq_ignore_ascii_case("content-type");
                    req = req.set(k.trim(), v.trim());
                }
            }
            // curl's default for a POST body (PoB's OAuth token exchange relies on it; without it GGG answers 400)
            if body.is_some() && !has_type { req = req.set("Content-Type", "application/x-www-form-urlencoded"); }
            let res = match &body { Some(b) => req.send_bytes(&b.as_bytes()), None => req.call() };
            let (code, resp, err) = match res {
                Ok(r) => (r.status(), Some(r), None),
                Err(ureq::Error::Status(code, r)) => (code, Some(r), Some(format!("Response code: {code}"))),
                Err(e) => (0, None, Some(e.to_string())),
            };
            let mut bytes = Vec::new();
            // status line + headers as curl gives them: PoB's trade rate limiter reads X-Rate-Limit-* and Retry-After
            let mut header = String::new();
            if let Some(r) = resp {
                header = format!("{} {} {}\r\n", r.http_version(), r.status(), r.status_text());
                for name in r.headers_names() {
                    for v in r.all(&name) { header.push_str(&format!("{name}: {v}\r\n")); }
                }
                use std::io::Read;
                let _ = r.into_reader().take(64 << 20).read_to_end(&mut bytes);
            }
            Ok((code, lua.create_string(&bytes)?, err, header))
        })?,
    )?;

    // Patch-day overrides (see engine/overrides/README.md): headless.lua serves them over the install while
    // VERSION is newer than the installed PoB. No VERSION file = no overrides.
    let table = lua.create_table()?;
    if let Some(root) = overrides {
        if let Ok(version) = std::fs::read_to_string(root.join("VERSION")) {
            g.set("__host_overrides_version", version.trim())?;
            for (rel, bytes) in read_overrides(root) {
                if rel != "VERSION" && rel != "README.md" {
                    table.set(rel, lua.create_string(&bytes)?)?;
                }
            }
        }
    }
    g.set("__host_overrides", table)?;
    if let Some(v) = installed_version(pob_dir) {
        g.set("__host_pob_version", v)?;
    }

    g.set("__trader_src", TRADER)?;
    g.set("__mod_families_src", MOD_FAMILIES)?;
    lua.load(HEADLESS).set_name("@headless.lua").exec()?;
    lua.load(API).set_name("@api.lua").exec()?;
    let api: mlua::Table = g.get::<mlua::Table>("pob")?.get("api")?;
    let dispatch: Function = api.get("dispatch")?;
    // Keep the Lua state alive for the thread's lifetime.
    std::mem::forget(lua);
    Ok(dispatch)
}
