// In-game menus and the item popup (ported from Guia do Exilado, MIT: electron/main.cjs openMacroMenu, runMacro,
// sendChatCommand, openRegexMenu, pickRegex, clipboardTick, showItem, openCraftOfExile).
//
//  - Macro menu (F3) and quick regex menu (F6): an overlay next to the mouse. While it is open, 1–9 (and for regex
//    Up/Down/Enter) are hotkeys that only drive the menu; Esc closes it. Closes by itself after 15 s / 30 s or when
//    PoE2 loses the focus. The lists live in the UI (localStorage); the overlay picks and calls back.
//  - Chat command (a macro or F5 hideout): ONE message per player choice: Enter, Ctrl+V, Enter, then the previous
//    clipboard text is put back (Exile-UI / GdE).
//  - Quick regex pick: the search goes to the clipboard and, when on, Ctrl+F then Ctrl+V into the vendor's search box.
//  - Item popup: when the player copies an item in the game (Ctrl+Alt+C, or the omnikey), the clipboard is read once
//    and an overlay shows the item's links or, for a waystone, the verdict. It goes away when the mouse moves off.
use super::app::Native;
use super::win;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Runtime};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

const MENU_DIGITS: [&str; 9] = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

pub struct PopSt {
    /// open menu: ("macros" | "regex", opened at, temporary keys)
    pub menu: Option<(String, Instant, Vec<(String, Shortcut)>)>,
    /// item popup: shown at, anchor
    pub item: Option<(Instant, (f64, f64))>,
    /// item watch on (the item popup feature is in use) and the last clipboard sequence seen
    pub watch: bool,
    last_seq: u32,
    /// our own clipboard writes (chat, regex) must not open the item popup
    pub suppress_until: Instant,
    /// the omnikey was pressed: show the copied item even if the focus check lags
    pub force_until: Instant,
}

impl Default for PopSt {
    fn default() -> Self {
        let past = Instant::now() - Duration::from_secs(3600);
        Self { menu: None, item: None, watch: false, last_seq: 0, suppress_until: past, force_until: past }
    }
}

fn place_near_cursor<R: Runtime>(app: &AppHandle<R>, w_css: f64, h_css: f64, side: bool) -> Option<PhysicalPosition<i32>> {
    let c = app.cursor_position().ok()?;
    let mon = app.monitor_from_point(c.x, c.y).ok().flatten()?;
    let (pos, size, sf) = (mon.position(), mon.size(), mon.scale_factor());
    let (w, h) = ((w_css * sf) as i32, (h_css * sf).min(size.height as f64 - 20.0) as i32);
    let (cx, cy) = (c.x as i32, c.y as i32);
    let (mut x, mut y) = if side {
        // beside the mouse (right, or left when there is no room), a third above it
        let mut x = cx + 24;
        if x + w > pos.x + size.width as i32 - 10 { x = cx - w - 24; }
        (x, cy - h / 3)
    } else { (cx - w / 2, cy - h / 2) };
    x = x.clamp(pos.x + 10, pos.x + size.width as i32 - w - 10);
    y = y.clamp(pos.y + 10, pos.y + size.height as i32 - h - 10);
    Some(PhysicalPosition::new(x, y))
}

/// Opens (or, when open, closes) a menu overlay.
pub fn toggle_menu<R: Runtime>(app: &AppHandle<R>, kind: &str) {
    let Some(n) = app.try_state::<Native>() else { return };
    let open = n.pop.lock().unwrap().menu.as_ref().map(|m| m.0.clone());
    if let Some(k) = open { close_menu(app); if k == kind { return; } }
    if !win::poe_focused() { return; }
    hide_item(app);
    let _ = n.show_overlay(app, kind, true, false);
    if let Some(w) = app.get_webview_window(&format!("overlay-{kind}")) {
        let (cw, ch) = if kind == "regex" { (340.0, 420.0) } else { (300.0, 360.0) };
        if let Some(p) = place_near_cursor(app, cw, ch, kind == "regex") { let _ = w.set_position(p); }
    }
    // while open: 1–9 (regex also Up/Down/Enter) drive the menu, Esc closes it (unless the ESC hold already owns Esc)
    let mut names: Vec<&str> = MENU_DIGITS.to_vec();
    if kind == "regex" { names.extend(["Up", "Down", "Enter"]); }
    let esc_owned = n.has_registered("esc");
    if !esc_owned { names.push("Escape"); }
    let gs = app.global_shortcut();
    let mut keys = Vec::new();
    for k in names {
        if let Ok(sc) = k.parse::<Shortcut>() { if gs.register(sc).is_ok() { keys.push((k.to_string(), sc)); } }
    }
    n.pop.lock().unwrap().menu = Some((kind.to_string(), Instant::now(), keys));
    n.send_overlay(app, kind, json!({ "type": "open" }));
}

pub fn close_menu<R: Runtime>(app: &AppHandle<R>) {
    let Some(n) = app.try_state::<Native>() else { return };
    let Some((kind, _, keys)) = n.pop.lock().unwrap().menu.take() else { return };
    let gs = app.global_shortcut();
    for (_, sc) in keys { let _ = gs.unregister(sc); }
    let _ = n.show_overlay(app, &kind, false, false);
}

/// A temporary menu key was pressed: returns true when it was one (handled here).
pub fn menu_key<R: Runtime>(app: &AppHandle<R>, sc: &Shortcut) -> bool {
    let Some(n) = app.try_state::<Native>() else { return false };
    let hit = n.pop.lock().unwrap().menu.as_ref().and_then(|(kind, _, keys)| keys.iter().find(|k| &k.1 == sc).map(|k| (kind.clone(), k.0.clone())));
    let Some((kind, key)) = hit else { return false };
    // called on the main thread: closing touches the overlay state, so it runs on its own thread
    if key == "Escape" { let app = app.clone(); std::thread::spawn(move || close_menu(&app)); return true; }
    let payload = json!({ "type": "key", "key": key });
    n.obs.publish(&kind, &payload);
    let _ = app.emit_to(format!("overlay-{kind}"), "native:overlay", payload);
    true
}

/// Esc tap with PoE2 in front: closes our menu or item popup first (GdE onEscHotkey). True when something closed.
pub fn esc_closes<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(n) = app.try_state::<Native>() else { return false };
    let (menu, item) = { let p = n.pop.lock().unwrap(); (p.menu.is_some(), p.item.is_some()) };
    if menu { close_menu(app); return true; }
    if item { hide_item(app); return true; }
    false
}

/// ONE chat message per player choice: Enter, Ctrl+V, Enter; the previous clipboard text comes back afterwards.
pub fn chat_send<R: Runtime>(app: &AppHandle<R>, text: &str) -> bool {
    let text: String = text.chars().take(256).collect();
    if text.trim().is_empty() || !win::poe_focused() { return false; }
    let Some(n) = app.try_state::<Native>() else { return false };
    n.pop.lock().unwrap().suppress_until = Instant::now() + Duration::from_secs(2);
    let previous = app.clipboard().read_text().unwrap_or_default();
    if app.clipboard().write_text(text).is_err() { return false; }
    win::send_chat_paste();
    let app = app.clone();
    std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(500)); let _ = app.clipboard().write_text(previous); });
    true
}

/// Quick regex pick: the search to the clipboard and, when asked and PoE2 is in front, Ctrl+F then Ctrl+V.
pub fn regex_pick<R: Runtime>(app: &AppHandle<R>, text: &str, paste: bool) -> bool {
    let Some(n) = app.try_state::<Native>() else { return false };
    n.pop.lock().unwrap().suppress_until = Instant::now() + Duration::from_secs(2);
    if app.clipboard().write_text(text.chars().take(500).collect::<String>()).is_err() { return false; }
    if paste && win::poe_focused() {
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(80));
            win::send_ctrl_tap(0x46); // F: focus the search box
            std::thread::sleep(Duration::from_millis(120));
            win::send_ctrl_tap(0x56); // V: paste the search
        });
    }
    true
}

fn looks_like_item(t: &str) -> bool { t.lines().any(|l| l.starts_with("Item Class: ")) && t.lines().any(|l| l.starts_with("Rarity: ")) }

/// Clipboard watch (every focus tick): a new copy of an item with PoE2 in front opens the item popup; the popup
/// closes when the mouse moves 220 px away (not over it), after 30 s or when the game loses the focus.
pub fn watch<R: Runtime>(app: &AppHandle<R>, poe: bool) {
    let Some(n) = app.try_state::<Native>() else { return };
    let seq = win::clipboard_sequence();
    let (changed, suppressed, forced, watching, item) = {
        let mut p = n.pop.lock().unwrap();
        let changed = seq != p.last_seq;
        p.last_seq = seq;
        (changed, Instant::now() < p.suppress_until, Instant::now() < p.force_until, p.watch, p.item)
    };
    if changed && watching && !suppressed && !super::price::pending(app) && (poe || forced) {
        if let Ok(text) = app.clipboard().read_text() {
            if looks_like_item(&text) { show_item(app, text); return; }
        }
    }
    let Some((at, anchor)) = item else { return };
    let Some(w) = app.get_webview_window("overlay-item") else { return };
    let (Ok(c), Ok(pos), Ok(size)) = (app.cursor_position(), w.outer_position(), w.outer_size()) else { return };
    let inside = c.x >= pos.x as f64 && c.x <= pos.x as f64 + size.width as f64 && c.y >= pos.y as f64 && c.y <= pos.y as f64 + size.height as f64;
    if inside { return; }
    let dist = (c.x - anchor.0).hypot(c.y - anchor.1);
    if dist > 220.0 || at.elapsed() > Duration::from_secs(30) || (win::AVAILABLE && !poe) { hide_item(app); }
}

fn show_item<R: Runtime>(app: &AppHandle<R>, text: String) {
    let Some(n) = app.try_state::<Native>() else { return };
    let anchor = app.cursor_position().map(|c| (c.x, c.y)).unwrap_or((0.0, 0.0));
    let _ = n.show_overlay(app, "item", true, false);
    if let Some(w) = app.get_webview_window("overlay-item") {
        if let Some(p) = place_near_cursor(app, 330.0, 260.0, true) { let _ = w.set_position(p); }
    }
    n.pop.lock().unwrap().item = Some((Instant::now(), anchor));
    n.send_overlay(app, "item", json!({ "type": "show", "text": text }));
}

pub fn hide_item<R: Runtime>(app: &AppHandle<R>) {
    let Some(n) = app.try_state::<Native>() else { return };
    if n.pop.lock().unwrap().item.take().is_none() { return; }
    let _ = n.show_overlay(app, "item", false, false);
}

/// Menus close by themselves after a while or when PoE2 loses the focus (GdE pollEnv).
pub fn tick_menus<R: Runtime>(app: &AppHandle<R>, poe: bool) {
    let Some(n) = app.try_state::<Native>() else { return };
    let stale = n.pop.lock().unwrap().menu.as_ref().is_some_and(|(kind, at, _)| !poe || at.elapsed() > Duration::from_secs(if kind == "regex" { 30 } else { 15 }));
    if stale { close_menu(app); }
}

/// Craft of Exile (PoE2) with the item imported. Long URLs go through a local redirect page (Windows cuts URLs
/// above ~2000 characters when it starts the browser).
pub fn open_craft(text: &str) -> Result<(), String> {
    let mut clean = text.replace("\r\n", "\n");
    // items the character cannot use carry this notice, which breaks the import (as Exile-UI)
    if let Some(i) = clean.find("--------\nYou cannot use this item") {
        let end = clean[i + 9..].find('\n').map_or(clean.len(), |j| i + 9 + j + 1);
        clean.replace_range(i..end, "");
    }
    let clean = clean.trim();
    let base = "https://www.craftofexile.com/?game=poe2";
    let url = if !looks_like_item(clean) || clean.len() > 20000 { base.to_string() } else { format!("{base}&eimport={}", encode(clean)) };
    if url.len() <= 1900 { return super::price::open_url(&url); }
    let file = std::env::temp_dir().join(format!("umbra-craft-of-exile-{}.html", std::process::id()));
    let target = serde_json::to_string(&url).unwrap_or_default().replace('<', "\\u003c");
    std::fs::write(&file, format!("<!doctype html><meta charset=\"utf-8\"><title>Craft of Exile</title><body style=\"background:#111;color:#ccc;font:16px sans-serif\">Craft of Exile…<script>location.replace({target})</script>")).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer").arg(&file).spawn().map(|_| ()).map_err(|e| e.to_string())
}

fn encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// The item popup feature (main window) and the omnikey's force window.
pub fn set_watch<R: Runtime>(app: &AppHandle<R>, on: bool) -> Value {
    if let Some(n) = app.try_state::<Native>() {
        let mut p = n.pop.lock().unwrap();
        p.watch = on;
        p.last_seq = win::clipboard_sequence(); // what was copied before does not count
    }
    Value::Null
}
pub fn omnikey_pressed<R: Runtime>(app: &AppHandle<R>) {
    if let Some(n) = app.try_state::<Native>() { n.pop.lock().unwrap().force_until = Instant::now() + Duration::from_millis(1500); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn menu_keys_parse() {
        for k in ["1", "9", "Up", "Down", "Enter", "Escape"] { assert!(k.parse::<Shortcut>().is_ok(), "{k}"); }
        assert!(looks_like_item("Item Class: Rings\nRarity: Rare\nX"));
        assert!(!looks_like_item("Rarity: Rare"));
        assert_eq!(encode("a b/é"), "a%20b%2F%C3%A9");
    }
}
