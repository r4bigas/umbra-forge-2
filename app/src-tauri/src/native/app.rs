// Tauri glue of the game integration: the `native` command, `native:*` events, the focus loop, global hotkeys and
// the overlay windows (ported from Guia do Exilado, MIT: electron/main.cjs pollEnv, registerHotkeys, HUD hit test).
//
// Events to the webviews:
//   native:log      Client.txt events (log.rs)
//   native:env      { available, poeFocused, appFocused } on change
//   native:hotkey   { action, accel } when a hotkey the UI asked for is pressed (PoE2 in the foreground)
//   native:overlay  payload the main window sent to one overlay (emitted to that overlay only)
//   native:overlay-msg  { kind, payload } an overlay sent back to the main window
//
// Hotkeys: registered ONLY while PoE2 is the foreground window (outside the game every key is the player's again),
// and only the actions some feature declared it handles (`hotkeys_use`), so no key is swallowed for nothing.
// The omnikey's copy runs here, right on the press.
// ESC (action "esc", config hotkeys.escMenu): held 250 ms opens the app over the game and the game gets nothing (no
// pause); a quick tap is handed back to the game as ONE Escape (GdE onEscHotkey / passEscToGame), unless one of our
// overlays asked to be closed by it first (`esc_capture`).
use super::{obs, popups, price, trade::Trade, win, Core};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

/// Overlay kinds (forge/overlay.html#<kind>) and their default size in CSS px.
pub const OVERLAYS: &[(&str, f64, f64)] = &[
    ("hud", 440.0, 300.0), ("item", 330.0, 260.0), ("macros", 300.0, 360.0), ("regex", 340.0, 420.0),
    ("price", 420.0, 520.0), ("price-tip", 320.0, 200.0), ("alarm", 300.0, 120.0), ("note", 330.0, 220.0), ("probe", 320.0, 90.0), ("layouts", 480.0, 320.0), ("tree", 900.0, 760.0), ("stash", 800.0, 600.0), ("follow", 392.0, 420.0), ("live", 440.0, 300.0),
];
/// Hotkey actions a feature may ask for, by config key.
pub const ACTIONS: &[&str] = &["omnikey", "priceCheck", "priceLocked", "compareItem", "macroMenu", "hideout", "regexMenu", "overGame", "runeshape", "zoneLayouts", "passiveTree", "stashPrices", "myBuild", "liveSearches", "esc"];
const ESC_HOLD: Duration = Duration::from_millis(250);
static ESC_WATCH: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// an overlay that ESC should close is open: a tap goes to us (native:hotkey escTap), not to the game
static ESC_CAPTURE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Default)]
struct Overlay {
    want: bool,
    /// shown even without PoE2 in front (settings "test overlay", a ringing alarm)
    force: bool,
    shown: bool,
    /// hit rects in CSS px relative to the window; the mouse is ours only over them
    rects: Vec<[f64; 4]>,
    hit: bool,
}

#[derive(Default)]
struct State {
    env_key: String,
    poe: bool,
    available: bool,
    fg_lost: Option<Instant>,
    used: HashSet<String>,
    reg_key: String,
    overlays: HashMap<String, Overlay>,
    game: Option<(isize, Instant)>,
    /// last foreground window that is not one of our overlays (the game, usually)
    last_other: isize,
    /// last hit test per overlay (overlay_debug)
    dbg: serde_json::Map<String, Value>,
}

// The focus thread holds `st` while it calls window APIs, which wait on the main thread. Handlers that run on the
// main thread (window moved, hotkey pressed) therefore only touch these two small locks, never `st`.
type Registered = Arc<Mutex<Vec<(String, String, Shortcut)>>>;
type Moves = Arc<Mutex<HashMap<String, (i32, i32, Instant)>>>;

pub struct Native {
    pub core: Core,
    st: Arc<Mutex<State>>,
    reg: Registered,
    moves: Moves,
    /// price check window session (price.rs) and the trade site / poe.ninja client (trade.rs)
    pub price: Arc<Mutex<price::PriceSt>>,
    /// in-game menus and the item popup (popups.rs)
    pub pop: Arc<Mutex<popups::PopSt>>,
    pub(crate) trade: Trade,
    /// live search sockets (live.rs)
    live: super::live::Live,
    /// last payload sent to each overlay: a page that (re)loads asks for it (`overlay_last`)
    last: Mutex<HashMap<String, Value>>,
    /// OBS mirror server (obs.rs), off unless the player turns it on
    pub obs: obs::Obs,
}

fn label(kind: &str) -> String { format!("overlay-{kind}") }

/// Planner tabs that can be torn off into their own window (forge/index.html#tab=<view>, label `tab-<view>`), after
/// PoB Redux's tab windows (MIT). The tree stays in the main window, which also owns the saved build and the hotkeys.
pub const TAB_VIEWS: &[&str] = &["skills", "items", "calcs", "optimize", "config", "notes", "party", "compare"];

// Builds the window from a command running off the main thread: building one inside a synchronous command can
// deadlock on Windows (Redux's note), and `native` is an async command.
fn tab_window<R: Runtime>(app: &AppHandle<R>, view: &str) -> Result<(), String> {
    if !TAB_VIEWS.contains(&view) { return Err(format!("{view} cannot open in its own window")); }
    let lb = format!("tab-{view}");
    if let Some(w) = app.get_webview_window(&lb) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, &lb, WebviewUrl::App(format!("forge/index.html#tab={view}").into()))
        .title("Umbra Forge 2")
        .inner_size(1100.0, 760.0)
        .min_inner_size(480.0, 360.0)
        .background_color(tauri::window::Color(11, 10, 9, 255))
        .center()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

impl Native {
    pub fn start<R: Runtime>(app: &AppHandle<R>, user_dir: std::path::PathBuf) -> Self {
        let h = app.clone();
        let core = Core::start(user_dir.clone(), Arc::new(move |name, ev| { let _ = h.emit(name, ev); }));
        let trade = Trade::new(user_dir.join("price-data"));
        let obs = obs::Obs::new(app_assets(app));
        obs.sync(&core.config());
        let native = Native { core, st: Arc::new(Mutex::new(State::default())), reg: Arc::default(), moves: Arc::default(), price: Arc::default(), pop: Arc::default(), trade, live: Default::default(), last: Mutex::default(), obs };
        let (h, st, core, reg, moves, pr, pop, ob) = (app.clone(), native.st.clone(), native.core.clone(), native.reg.clone(), native.moves.clone(), native.price.clone(), native.pop.clone(), native.obs.clone());
        std::thread::Builder::new().name("umbra-focus".into()).spawn(move || loop {
            tick(&h, &st, &core, &reg, &moves, &pop);
            obs_tick(&h, &st, &ob);
            price::watch(&h);
            let poe = { let s = st.lock().unwrap(); s.poe || !s.available };
            popups::watch(&h, poe);
            popups::tick_menus(&h, poe);
            let fast = pr.lock().unwrap().visible || st.lock().unwrap().overlays.values().any(|o| o.shown && !o.rects.is_empty());
            std::thread::sleep(Duration::from_millis(if fast { 25 } else { 250 }));
        }).expect("focus thread");
        native
    }

    /// The `native` command: core calls plus the ones that need the app.
    pub fn call<R: Runtime>(&self, app: &AppHandle<R>, cmd: &str, args: &Value) -> Result<Value, String> {
        let s = |k: &str| args[k].as_str().unwrap_or("").to_string();
        Ok(match cmd {
            "env" => {
                let st = self.st.lock().unwrap();
                json!({ "native": true, "version": env!("CARGO_PKG_VERSION"), "available": win::AVAILABLE, "poeFocused": st.poe, "focus": win::foreground_info() })
            }
            "hotkeys_use" => {
                let list: HashSet<String> = args["actions"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).filter(|x| ACTIONS.contains(x)).map(String::from).collect()).unwrap_or_default();
                self.st.lock().unwrap().used = list;
                Value::Null
            }
            "hotkeys_state" => {
                let used = self.st.lock().unwrap().used.clone();
                let reg = self.reg.lock().unwrap();
                json!({ "active": !reg.is_empty(), "registered": reg.iter().map(|r| json!({ "action": r.0, "accel": r.1 })).collect::<Vec<_>>(), "used": used })
            }
            "overlay_show" => { self.show_overlay(app, &s("kind"), args["show"].as_bool().unwrap_or(true), args["force"].as_bool().unwrap_or(false))?; Value::Null }
            "overlay_last" => self.last.lock().unwrap().get(&s("kind")).cloned().unwrap_or(Value::Null),
            "overlay_rects" => {
                let rects = args["rects"].as_array().map(|a| a.iter().filter_map(|r| {
                    let v: Vec<f64> = r.as_array()?.iter().filter_map(Value::as_f64).collect();
                    (v.len() == 4).then(|| [v[0], v[1], v[2], v[3]])
                }).collect()).unwrap_or_default();
                self.st.lock().unwrap().overlays.entry(s("kind")).or_default().rects = rects;
                Value::Null
            }
            "overlay_size" => {
                let w = app.get_webview_window(&label(&s("kind"))).ok_or("overlay not open")?;
                let (x, y) = (args["w"].as_f64().unwrap_or(300.0), args["h"].as_f64().unwrap_or(200.0));
                let (x, y) = (x.clamp(40.0, 2000.0), y.clamp(30.0, 2000.0));
                // docked to the bottom: keep the bottom edge where it is, the HUD grows or shrinks upwards
                if self.core.config()["overlays"][s("kind").as_str()]["dock"] == "bottom" {
                    if let (Ok(p), Ok(sf)) = (w.outer_position(), w.scale_factor()) {
                        if let Some(dy) = dock_y(&w, (y * sf).round() as i32) { let _ = w.set_position(PhysicalPosition::new(p.x, dy)); }
                    }
                }
                w.set_size(tauri::LogicalSize::new(x, y)).map_err(|e| e.to_string())?;
                Value::Null
            }
            "overlay_send" => { self.send_overlay(app, &s("kind"), args["payload"].clone()); Value::Null }
            "tab_window" => { tab_window(app, &s("view"))?; Value::Null }
            "window_focus" => {
                // a torn-off tab sends the player back to the main window (a link to another tab)
                if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.set_focus(); }
                Value::Null
            }
            // price check window (price.rs) and its network (trade.rs); trade errors come back as JSON { tradeError, retry }
            "price_hide" => { price::hide(app); Value::Null }
            "price_pin" => { price::pin(app, args["on"].as_bool().unwrap_or(false)); Value::Null }
            // opens the window with an item text (settings test, development): the same window a hotkey opens
            "price_show" => { price::show_text(app, s("text"), args["locked"].as_bool().unwrap_or(true), args["mode"].as_str().unwrap_or("price")); Value::Null }
            "price_focus" => price::focus(app, args["on"].as_bool().unwrap_or(false)),
            "price_tip" => {
                if args["tip"].is_null() || !price::visible(app) { let _ = self.show_overlay(app, "price-tip", false, false); }
                else {
                    self.show_overlay(app, "price-tip", true, true)?;
                    self.send_overlay(app, "price-tip", args["tip"].clone());
                    price::place_tip(app, args["rowTop"].as_f64().unwrap_or(0.0), args["width"].as_f64().unwrap_or(380.0), args["height"].as_f64().unwrap_or(260.0));
                }
                Value::Null
            }
            "update_check" => super::update::check()?,
            "update_install" => { super::update::install(app); Value::Null }
            "open_url" => { price::open_url(&s("url"))?; Value::Null }
            "open_craft" => { popups::open_craft(&s("text"))?; Value::Null }
            // in-game menus (macros, quick regex) and the item popup (popups.rs)
            "menu_close" => { popups::close_menu(app); Value::Null }
            "chat_send" => json!(popups::chat_send(app, &s("text"))),
            "regex_pick" => json!(popups::regex_pick(app, &s("text"), args["paste"].as_bool().unwrap_or(true))),
            "item_watch" => popups::set_watch(app, args["on"].as_bool().unwrap_or(false)),
            "item_hide" => { popups::hide_item(app); Value::Null }
            "price_leagues" => self.trade.leagues().map_err(|e| e.to_json())?,
            "price_data" => self.trade.data().map_err(|e| e.to_json())?,
            "price_data_pt" => self.trade.data_pt().map_err(|e| e.to_json())?,
            "price_search" => self.trade.search(&s("league"), &args["query"], args["anon"].as_bool().unwrap_or(false)).map_err(|e| e.to_json())?,
            "price_fetch" => {
                let ids: Vec<String> = args["ids"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                self.trade.fetch(&ids, &s("queryId"), args["anon"].as_bool().unwrap_or(false)).map_err(|e| e.to_json())?
            }
            // trade site login (native/trade_auth.rs): status, the login window, sign out
            "trade_auth" => self.trade.auth.status(args["force"].as_bool().unwrap_or(false)),
            "trade_login" => { super::trade_auth::login(app, &s("title"))?; Value::Null }
            "trade_logout" => super::trade_auth::logout(app, &self.trade.auth),
            "price_exchange" => self.trade.exchange(&s("league"), &args["query"], args["anon"].as_bool().unwrap_or(false)).map_err(|e| e.to_json())?,
            // one player click on "Ir ao hideout" (price check, live search): the site's Travel to Hideout
            "trade_travel" => self.trade.travel(&s("token")).map_err(|e| e.to_json())?,
            // live search (live.rs): one socket per search, ids only; the batch token is fetched once, never cached
            "live_open" => self.live.open(app, &s("id"), &s("league"), &s("searchId"), self.trade.auth.session())?,
            "live_close" => { self.live.close(&s("id")); Value::Null }
            "live_close_all" => { self.live.close_all(); Value::Null }
            "live_fetch_token" => self.trade.fetch_live(&s("token"), &s("queryId")).map_err(|e| e.to_json())?,
            "price_ninja" => self.trade.ninja(&s("league"), &s("kind")).map_err(|e| e.to_json())?,
            "overlay_debug" => {
                let st = self.st.lock().unwrap();
                json!({ "hit": st.dbg, "overlays": st.overlays.iter().map(|(k, o)| (k.clone(), json!({ "want": o.want, "force": o.force, "shown": o.shown, "hit": o.hit, "rects": o.rects }))).collect::<serde_json::Map<_, _>>() })
            }
            "overlay_reply" => {
                app.emit_to("main", "native:overlay-msg", json!({ "kind": s("kind"), "payload": args["payload"] })).map_err(|e| e.to_string())?;
                Value::Null
            }
            "overlay_reset" => {
                let mut cfg = self.core.config();
                cfg["overlays"] = json!({});
                self.core.set_config(&cfg)?;
                for (kind, ..) in OVERLAYS { if let Some(w) = app.get_webview_window(&label(kind)) { let _ = w.set_position(default_pos(app)); } }
                Value::Null
            }
            "esc_capture" => { ESC_CAPTURE.store(args["on"].as_bool().unwrap_or(false), std::sync::atomic::Ordering::SeqCst); Value::Null }
            "show_over_game" => { show_over_game(app); Value::Null }
            // ESC in the app (or "back to the game"): the app leaves the top and the game gets the focus back
            "return_to_game" => {
                if let Some(w) = app.get_webview_window("main") { let _ = w.set_always_on_top(false); let _ = w.minimize(); }
                let g = self.st.lock().unwrap().game;
                json!(g.is_some_and(|(h, _)| win::restore_foreground(h)))
            }
            // Filtro tab (lootfilter.rs): the game's filter folder (the one chosen, else found), its online filters, the app's own copy
            "filter_list" => super::lootfilter::list_json(&s("dir"), app.path().document_dir().ok()),
            "filter_write" => {
                let backups = app.path().app_data_dir().map_err(|e| e.to_string())?.join("lootfilter-backups");
                super::lootfilter::write_local(Path::new(&s("dir")), &s("text"), &backups)?;
                json!(true)
            }
            // one click = one /itemfilter message; the answer comes as native:filter-sent { sent, command }
            "filter_send" => {
                let text = s("text");
                if !super::lootfilter::valid_command(&text) { return Err("invalid".into()); }
                let game = self.st.lock().unwrap().game.map(|g| g.0);
                let app = app.clone();
                std::thread::spawn(move || {
                    let sent = super::lootfilter::send_to_game(&app, game, &text);
                    let _ = app.emit("native:filter-sent", json!({ "sent": sent, "command": text }));
                });
                json!(true)
            }
            // the campaign CSV (one row per run): <app data>/exports/<name>
            "csv_save" => {
                let name: String = s("name").chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect();
                if !name.ends_with(".csv") { return Err("csv only".into()); }
                let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("exports");
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                let file = dir.join(name);
                // BOM so Excel reads the accents
                std::fs::write(&file, format!("\u{feff}{}", s("content"))).map_err(|e| e.to_string())?;
                json!(file.to_string_lossy())
            }
            "open_exports" => {
                let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("exports");
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                std::process::Command::new("explorer").arg(&dir).spawn().map_err(|e| e.to_string())?;
                Value::Null
            }
            "clipboard_read" => json!(app.clipboard().read_text().unwrap_or_default()),
            "clipboard_write" => { app.clipboard().write_text(s("text")).map_err(|e| e.to_string())?; Value::Null }
            "clip_seq" => json!(win::clipboard_sequence()),
            // gives the foreground back to the game after the app took it (GdE giveBackToGame)
            "focus_game" => {
                let g = self.st.lock().unwrap().game;
                json!(g.is_some_and(|(h, at)| at.elapsed() < Duration::from_secs(600) && win::restore_foreground(h)))
            }
            // key actions the UI may trigger right after a player choice in an overlay menu; never without PoE2 in front
            "keys_chat_paste" => json!(win::poe_focused() && win::send_chat_paste()),
            "keys_ctrl_tap" => {
                let vk = win::vk_of(&s("key"));
                json!(vk != 0 && win::poe_focused() && win::send_ctrl_tap(vk))
            }
            "config_set" => { let c = self.core.call(cmd, args)?; self.obs.sync(&c); c }
            "obs_state" => self.obs.state(),
            "obs_store" => { self.obs.store(&s("key"), &args["value"]); Value::Null }
            _ => self.core.call(cmd, args)?,
        })
    }
}

impl Native {
    /// A hotkey action is registered right now.
    pub fn has_registered(&self, action: &str) -> bool { self.reg.lock().unwrap().iter().any(|r| r.0 == action) }
    /// Creates the overlay window once and sets whether it should show (`force`: even without PoE2 in front).
    pub fn show_overlay<R: Runtime>(&self, app: &AppHandle<R>, kind: &str, show: bool, force: bool) -> Result<(), String> {
        let (w, h) = OVERLAYS.iter().find(|o| o.0 == kind).map(|o| (o.1, o.2)).ok_or("unknown overlay")?;
        if show || app.get_webview_window(&label(kind)).is_some() { ensure_overlay(app, &self.core, &self.moves, kind, w, h)?; }
        let mut st = self.st.lock().unwrap();
        let o = st.overlays.entry(kind.to_string()).or_default();
        o.want = show;
        o.force = force;
        Ok(())
    }
    /// Payload for one overlay, kept as its last state for a page that loads later.
    pub fn send_overlay<R: Runtime>(&self, app: &AppHandle<R>, kind: &str, payload: Value) {
        self.last.lock().unwrap().insert(kind.to_string(), payload.clone());
        self.obs.publish(kind, &payload);
        let _ = app.emit_to(label(kind), "native:overlay", payload);
    }
}

/// Gives the foreground back to `before` when one of our overlays took it (WS_EX_NOACTIVATE is not always enough).
pub fn keep_foreground(before: isize) {
    if before == 0 { return; }
    let now = win::foreground_handle();
    if now != before && win::foreground_is_ours() { win::restore_foreground(before); }
}

// Bottom magnet: the campaign HUD dropped with its bottom edge within DOCK_PX of the bottom of its screen sticks
// there, and stays stuck while its height changes (overlay_size grows it upwards). Dragging it away undocks it.
const DOCKABLE: [&str; 1] = ["hud"];
const DOCK_PX: f64 = 40.0;
/// transparent margin under the HUD card (window height = card + 12 px, #ov padding 3 px in hud mode): it may hang
/// below the screen so the card itself touches the edge
const DOCK_INSET: f64 = 9.0;

/// The y that puts the window's card on the bottom edge of the screen the window is on, for a window `height` px tall.
fn dock_y<R: Runtime>(w: &tauri::WebviewWindow<R>, height: i32) -> Option<i32> {
    let m = w.current_monitor().ok().flatten()?;
    let sf = w.scale_factor().ok()?;
    Some(m.position().y + m.size().height as i32 - height + (DOCK_INSET * sf).round() as i32)
}

fn default_pos<R: Runtime>(app: &AppHandle<R>) -> PhysicalPosition<i32> {
    let m = app.primary_monitor().ok().flatten();
    let (w, h) = m.as_ref().map_or((1920, 1080), |m| (m.size().width as i32, m.size().height as i32));
    PhysicalPosition::new(w / 2 - 200, h / 6)
}

/// Creates the overlay window once: transparent, no frame, always on top, not in the taskbar, never focused,
/// clicks pass through except over its own hit rects.
fn ensure_overlay<R: Runtime>(app: &AppHandle<R>, core: &Core, moves: &Moves, kind: &str, w: f64, h: f64) -> Result<(), String> {
    let lb = label(kind);
    if app.get_webview_window(&lb).is_some() { return Ok(()); }
    let saved = core.config()["overlays"][kind].clone();
    let pos = match (saved["x"].as_i64(), saved["y"].as_i64()) { (Some(x), Some(y)) => PhysicalPosition::new(x as i32, y as i32), _ => default_pos(app) };
    let win = WebviewWindowBuilder::new(app, &lb, WebviewUrl::App(format!("forge/overlay.html#{kind}").into()))
        .title("Umbra Forge 2 overlay")
        .inner_size(w, h)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = win.set_position(pos);
    let _ = win.set_ignore_cursor_events(true);
    let (moves, kind) = (moves.clone(), kind.to_string());
    win.on_window_event(move |ev| {
        if let WindowEvent::Moved(p) = ev { moves.lock().unwrap().insert(kind.clone(), (p.x, p.y, Instant::now())); }
    });
    Ok(())
}

/// Focus with tolerance: between windows Windows briefly reports "none" (or a passing window like the Steam
/// overlay). Only a loss longer than 700 ms counts (GdE stableForeground).
fn stable_focus(st: &mut State) -> (bool, bool) {
    let f = win::foreground_info();
    let available = f["available"].as_bool().unwrap_or(false);
    let poe = f["poeFocused"].as_bool().unwrap_or(true);
    if !available || poe { st.fg_lost = None; return (available, poe); }
    if !st.poe { return (available, false); }
    let since = *st.fg_lost.get_or_insert_with(Instant::now);
    (available, since.elapsed() < Duration::from_millis(700))
}

fn tick<R: Runtime>(app: &AppHandle<R>, st_m: &Arc<Mutex<State>>, core: &Core, reg: &Registered, moves: &Moves, pop: &Arc<Mutex<popups::PopSt>>) {
    let mut st = st_m.lock().unwrap();
    let (available, poe) = stable_focus(&mut st);
    st.available = available;
    st.poe = poe;
    if poe && available { st.game = Some((win::foreground_handle(), Instant::now())).filter(|g| g.0 != 0).or(st.game); }
    let app_focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
    let idle = win::idle_seconds();
    let key = format!("{available}|{poe}|{app_focused}|{idle}");
    if key != st.env_key {
        st.env_key = key;
        let _ = app.emit("native:env", json!({ "available": available, "poeFocused": poe, "appFocused": app_focused, "idleSec": idle }));
    }
    sync_hotkeys(app, &mut st, core, reg, pop, !available || poe);
    let cursor = app.cursor_position().ok();
    let mouse_down = win::is_key_down(0x01);
    // an overlay must never keep the foreground (a new webview takes it while loading): give it back, except to the
    // price window while the player types in it
    let fg = win::foreground_handle();
    let overlay_fg = st.overlays.keys().find(|k| app.get_webview_window(&label(k)).and_then(|w| w.hwnd().ok()).is_some_and(|h| h.0 as isize == fg)).cloned();
    match overlay_fg {
        Some(k) if !(k == "price" && price::typing(app)) => { if st.last_other != 0 { win::restore_foreground(st.last_other); } }
        Some(_) => {}
        None => { if fg != 0 { st.last_other = fg; } }
    }
    let mut dbg = Vec::new();
    for (kind, o) in st.overlays.iter_mut() {
        let Some(w) = app.get_webview_window(&label(kind)) else { continue };
        let visible = o.want && (o.force || poe || !available);
        if visible != o.shown {
            o.shown = visible;
            // an overlay must never take the foreground (the game keeps its focus): give it back if showing took it
            let before = win::foreground_handle();
            let _ = if visible { w.show() } else { w.hide() };
            keep_foreground(before);
            if visible { o.hit = false; let _ = w.set_ignore_cursor_events(true); }
        }
        if visible && poe {
            // the game can put itself back on top when it gets the focus: raise the overlay again (no focus taken)
            let _ = w.set_always_on_top(true);
        }
        if visible {
            if let (Some(c), Ok(p), Ok(sf)) = (cursor, w.outer_position(), w.scale_factor()) {
                let m = 8.0; // released a little before the button, so the first click is not lost
                let inside = o.rects.iter().any(|r| {
                    let (x0, y0) = (p.x as f64 + r[0] * sf - m, p.y as f64 + r[1] * sf - m);
                    c.x >= x0 && c.x <= x0 + r[2] * sf + 2.0 * m && c.y >= y0 && c.y <= y0 + r[3] * sf + 2.0 * m
                });
                // with the mouse button down keep it (a click dragged a little outside still completes)
                if inside != o.hit && !(o.hit && mouse_down) {
                    o.hit = inside;
                    let _ = w.set_ignore_cursor_events(!inside);
                }
                dbg.push((kind.clone(), json!({ "cursor": [c.x, c.y], "pos": [p.x, p.y], "sf": sf, "inside": inside })));
            } else {
                dbg.push((kind.clone(), json!({ "cursor": cursor.map(|c| [c.x, c.y]), "pos": w.outer_position().ok().map(|p| [p.x, p.y]), "error": true })));
            }
        }
    }
    for (k, v) in dbg { st.dbg.insert(k, v); }
    drop(st);
    // a dragged overlay's position is saved once it stopped moving
    let done: Vec<(String, i32, i32)> = {
        let mut m = moves.lock().unwrap();
        let ready: Vec<String> = m.iter().filter(|(_, v)| v.2.elapsed() > Duration::from_millis(500) && !mouse_down).map(|(k, _)| k.clone()).collect();
        ready.into_iter().filter_map(|k| m.remove(&k).map(|v| (k, v.0, v.1))).collect()
    };
    for (kind, x, mut y) in done {
        let mut docked = false;
        if DOCKABLE.contains(&kind.as_str()) {
            if let Some(w) = app.get_webview_window(&label(&kind)) {
                if let (Ok(size), Ok(sf)) = (w.outer_size(), w.scale_factor()) {
                    if let Some(dy) = dock_y(&w, size.height as i32) {
                        if ((y - dy) as f64).abs() <= DOCK_PX * sf {
                            docked = true;
                            if y != dy { y = dy; let _ = w.set_position(PhysicalPosition::new(x, y)); }
                        }
                    }
                }
            }
        }
        core.set_overlay_pos(&kind, x, y, docked);
    }
}

/// Where each mirrored overlay is on the primary screen, for the OBS page (only while a source is connected).
fn obs_tick<R: Runtime>(app: &AppHandle<R>, st_m: &Arc<Mutex<State>>, ob: &obs::Obs) {
    if !ob.has_clients() { return; }
    let Some(m) = app.primary_monitor().ok().flatten() else { return };
    let (mx, my) = (m.position().x, m.position().y);
    ob.set_screen(m.size().width as i32, m.size().height as i32);
    let shown: Vec<String> = st_m.lock().unwrap().overlays.iter().filter(|(_, o)| o.shown).map(|(k, _)| k.clone()).collect();
    for kind in obs::MIRROR {
        let rect = shown.iter().any(|k| k == kind).then(|| app.get_webview_window(&label(kind))).flatten()
            .and_then(|w| Some((w.outer_position().ok()?, w.inner_size().ok()?, w.scale_factor().ok()?)))
            .map(|(p, s, sf)| (p.x - mx, p.y - my, s.width, s.height, sf));
        ob.set_layer(kind, rect);
    }
}

/// The app's own files for the OBS page: embedded in the build; in a debug build also read from the repository.
fn app_assets<R: Runtime>(app: &AppHandle<R>) -> obs::Assets {
    let h = app.clone();
    Arc::new(move |rel: &str| {
        if let Some(a) = h.asset_resolver().get(rel.to_string()) { return Some((a.bytes().to_vec(), a.mime_type().to_string())); }
        #[cfg(debug_assertions)]
        {
            let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
            if let Ok(b) = std::fs::read(root.join(rel)) { return Some((b, obs::mime_of(rel).to_string())); }
        }
        None
    })
}

/// Registers the used hotkeys while `active` (PoE2 in front), unregisters them otherwise.
fn sync_hotkeys<R: Runtime>(app: &AppHandle<R>, st: &mut State, core: &Core, reg: &Registered, pop: &Arc<Mutex<popups::PopSt>>, active: bool) {
    let cfg = core.config();
    let want: Vec<(String, String)> = if active {
        ACTIONS.iter()
            .filter(|a| st.used.contains(**a))
            .filter(|a| **a != "omnikey" || cfg["omnikey"].as_bool().unwrap_or(true))
            .filter_map(|a| if *a == "esc" {
                cfg["hotkeys"]["escMenu"].as_bool().unwrap_or(true).then(|| ("esc".to_string(), "Escape".to_string()))
            } else {
                cfg["hotkeys"][*a].as_str().filter(|k| !k.is_empty()).map(|k| (a.to_string(), k.to_string()))
            })
            .collect()
    } else { Vec::new() };
    let key = format!("{want:?}");
    if key == st.reg_key { return; }
    st.reg_key = key;
    let gs = app.global_shortcut();
    // unregister_all also drops an open menu's temporary keys: the menu closes with them
    if let Some((kind, ..)) = pop.lock().unwrap().menu.take() { st.overlays.entry(kind).or_default().want = false; }
    reg.lock().unwrap().clear();
    let _ = gs.unregister_all();
    let mut done: Vec<(String, String, Shortcut)> = Vec::new();
    for (action, accel) in want {
        let Ok(sc) = accel.parse::<Shortcut>() else { continue };
        // two actions on one key: the first wins (GdE logs the same)
        if done.iter().any(|r| r.2 == sc) { continue; }
        if gs.register(sc).is_ok() { done.push((action, accel, sc)); }
    }
    *reg.lock().unwrap() = done;
}

/// Global shortcut handler (plugin builder).
pub fn on_shortcut<R: Runtime>(app: &AppHandle<R>, sc: &Shortcut, ev: ShortcutEvent) {
    if ev.state() != ShortcutState::Pressed { return; }
    // a key of an open menu (1–9, arrows, Enter, Esc)
    if popups::menu_key(app, sc) { return; }
    let Some(n) = app.try_state::<Native>() else { return };
    let hit = n.reg.lock().unwrap().iter().find(|r| &r.2 == sc).map(|r| (r.0.clone(), r.1.clone()));
    let Some((action, accel)) = hit else { return };
    if !win::poe_focused() { return; }
    // omnikey: one player key = one Ctrl+Alt+C, sent right away
    if action == "omnikey" { popups::omnikey_pressed(app); win::send_advanced_copy(); }
    // off the main thread: these touch the overlay state the focus thread holds while it waits on the main thread
    if matches!(action.as_str(), "macroMenu" | "regexMenu" | "hideout") {
        let app = app.clone();
        std::thread::spawn(move || match action.as_str() {
            "macroMenu" => popups::toggle_menu(&app, "macros"),
            "regexMenu" => popups::toggle_menu(&app, "regex"),
            _ => { popups::chat_send(&app, "/hideout"); }
        });
        return;
    }
    if action == "esc" { esc_pressed(app); return; }
    // GdE 0.8.0: Shift+Space also opens the app over the game (one key = one function)
    if action == "overGame" { show_over_game(app); return; }
    // GdE 0.8.0 Alt+R: the app over the game on Ferramentas → Runas (the UI picks the tool on this event)
    if action == "runeshape" { show_over_game(app); let _ = app.emit("native:hotkey", json!({ "action": "runeshape" })); return; }
    // GdE 0.8.0 F7: stash prices while the key is held (stash.rs)
    if action == "stashPrices" { super::stash::pressed(app, &accel); return; }
    if action == "priceCheck" || action == "priceLocked" { price::pressed(app, action == "priceLocked", "price", accel); return; }
    if action == "compareItem" { price::pressed(app, true, "compare", accel); return; }
    let _ = app.emit("native:hotkey", json!({ "action": action, "accel": accel }));
}

/// Shows the main window over the game (borderless fullscreen), like Exile-UI's menu.
pub fn show_over_game<R: Runtime>(app: &AppHandle<R>) {
    let Some(w) = app.get_webview_window("main") else { return };
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_always_on_top(true);
    let _ = w.set_focus();
    let _ = app.emit("native:hotkey", json!({ "action": "escHold" }));
}

/// ESC with PoE2 in front (GdE onEscHotkey): watch the key while it is down.
fn esc_pressed<R: Runtime>(app: &AppHandle<R>) {
    use std::sync::atomic::Ordering;
    if ESC_WATCH.swap(true, Ordering::SeqCst) { return; } // auto-repeat while held
    let app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut opened = false;
        loop {
            std::thread::sleep(Duration::from_millis(20));
            let down = win::is_key_down(0x1b);
            if down && !opened && started.elapsed() >= ESC_HOLD { opened = true; show_over_game(&app); }
            if !down || started.elapsed() > Duration::from_secs(10) { break; }
        }
        ESC_WATCH.store(false, Ordering::SeqCst);
        if opened { return; }
        // a quick tap closes our price window first (GdE onEscHotkey)
        if popups::esc_closes(&app) { return; }
        if price::visible(&app) { price::hide(&app); return; }
        if ESC_CAPTURE.load(Ordering::SeqCst) { let _ = app.emit("native:hotkey", json!({ "action": "escTap" })); return; }
        pass_esc(&app);
    });
}

/// Hands ONE Escape back to the game: release our hotkey, tap the key, register it again.
fn pass_esc<R: Runtime>(app: &AppHandle<R>) {
    let gs = app.global_shortcut();
    let Ok(sc) = "Escape".parse::<Shortcut>() else { return };
    let _ = gs.unregister(sc);
    win::send_key_tap(0x1b);
    std::thread::sleep(Duration::from_millis(60));
    let still = app.try_state::<Native>().is_some_and(|n| n.reg.lock().unwrap().iter().any(|r| r.0 == "esc"));
    if still && win::poe_focused() { let _ = gs.register(sc); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn default_hotkeys_parse() {
        for k in ["CapsLock", "Ctrl+D", "Ctrl+Alt+D", "F3", "F5", "F6", "Shift+Space", "Alt+R", "Alt+L", "Alt+T", "F7", "Shift+F2", "Alt+Q", "Alt+B", "F8"] {
            assert!(k.parse::<Shortcut>().is_ok(), "{k} does not parse");
        }
        for (a, ..) in OVERLAYS { assert!(!a.is_empty()); }
        let d = super::super::default_config();
        for a in ACTIONS.iter().filter(|a| **a != "esc") { assert!(d["hotkeys"][*a].is_string(), "{a} has no default"); }
        assert!(d["hotkeys"]["escMenu"].is_boolean(), "esc is turned on by hotkeys.escMenu");
        assert!("Escape".parse::<Shortcut>().is_ok());
    }
}
