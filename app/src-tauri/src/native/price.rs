// Price check window session (ported from Guia do Exilado, MIT: electron/main.cjs startPriceCheck, showPrice,
// placePriceWindow, priceTick, the price-tip placement). The window itself (forge/overlay.html#price) does the search.
//
// One player key press = one Ctrl+Alt+C on the item and one search. Two modes, as Exiled Exchange 2:
//  - priceCheck (Ctrl+D): closes by itself when the mouse moves away; holding the hotkey's modifier keeps it;
//  - priceLocked (Ctrl+Alt+D): stays until Esc, × or a click outside; the same key again closes it.
// compareItem (Ctrl+Shift+C, GdE 0.7.0) copies the item the same way and shows the PoB2 comparison card in this window,
// locked like priceLocked; the comparison itself runs in the build engine (no network).
// The window never takes the game's focus, except while the player types in one of its number fields.
use super::app::Native;
use super::win;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Runtime};
use tauri_plugin_clipboard_manager::ClipboardExt;

pub struct PriceSt {
    pub visible: bool,
    locked: bool,
    shown_at: Instant,
    anchor: (f64, f64),
    engaged: bool,
    hold: Vec<&'static str>,
    last_key: Instant,
    pending: bool,
    game: isize,
    guard_until: Instant,
    click_was_down: bool,
    /// the player is typing in a number field (price_focus on)
    typing: bool,
    /// pinned by the player (GdE 0.6.6): the window does not close by itself (for a screenshot)
    pinned: bool,
}

impl Default for PriceSt {
    fn default() -> Self {
        let past = Instant::now() - Duration::from_secs(3600);
        Self { visible: false, locked: false, shown_at: past, anchor: (0.0, 0.0), engaged: false, hold: Vec::new(), last_key: past, pending: false, game: 0, guard_until: past, click_was_down: false, typing: false, pinned: false }
    }
}

const WIDTH: f64 = 420.0;

/// A price or compare hotkey was pressed (PoE2 in front, checked by the caller). `mode`: "price" or "compare".
pub fn pressed<R: Runtime>(app: &AppHandle<R>, locked: bool, mode: &'static str, accel: String) {
    let Some(n) = app.try_state::<Native>() else { return };
    {
        let mut p = n.price.lock().unwrap();
        let now = Instant::now();
        // auto-repeat of a held key (starts ~500 ms later): ignored while waiting for the item or right after opening
        if now.duration_since(p.last_key) < Duration::from_millis(350) || p.pending || (p.visible && now.duration_since(p.shown_at) < Duration::from_millis(1200)) { return; }
        p.last_key = now;
        if p.visible && p.locked && locked { drop(p); hide(app); return; }
        p.game = win::foreground_handle();
        p.pending = true;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let before = win::clipboard_sequence();
        win::copy_item_for_price(&accel, !locked);
        // poll the clipboard every 40 ms while waiting for the item (Exiled Exchange 2: 48 ms)
        let until = Instant::now() + Duration::from_millis(1500);
        let mut text = None;
        while Instant::now() < until {
            std::thread::sleep(Duration::from_millis(40));
            if win::clipboard_sequence() == before && win::AVAILABLE { continue; }
            if let Ok(t) = app.clipboard().read_text() {
                if t.trim_start().starts_with("Item Class:") { text = Some(t); break; }
            }
        }
        if let Some(n) = app.try_state::<Native>() { n.price.lock().unwrap().pending = false; }
        if let Some(t) = text { show(&app, t, locked, mode, &accel); }
    });
}

/// Next to the game's side panel, on the side away from the cursor (EE2: the panel is 986/1600 of the screen height).
fn place<R: Runtime>(app: &AppHandle<R>, anchor: (f64, f64), width: Option<i32>) -> Option<(PhysicalPosition<i32>, f64)> {
    let mon = app.monitor_from_point(anchor.0, anchor.1).ok().flatten().or_else(|| app.primary_monitor().ok().flatten())?;
    let (pos, size, sf) = (mon.position(), mon.size(), mon.scale_factor());
    // the window's own width once it has one (it follows the card, which the player's size setting scales)
    let w = width.filter(|&w| w > 0).unwrap_or((WIDTH * sf).round() as i32);
    let panel = (size.height as f64 * 986.0 / 1600.0).round() as i32;
    let x = if anchor.0 - pos.x as f64 > size.width as f64 / 2.0 { pos.x + size.width as i32 - panel - w } else { pos.x + panel };
    Some((PhysicalPosition::new(x.max(pos.x), pos.y + (6.0 * sf) as i32), size.height as f64 / sf - 12.0))
}

fn show<R: Runtime>(app: &AppHandle<R>, text: String, locked: bool, mode: &str, accel: &str) {
    let Some(n) = app.try_state::<Native>() else { return };
    let anchor = app.cursor_position().map(|c| (c.x, c.y)).unwrap_or((0.0, 0.0));
    let _ = n.show_overlay(app, "price", true, true);
    if let Some(w) = app.get_webview_window("overlay-price") {
        if let Some((pos, _max_h)) = place(app, anchor, w.outer_size().ok().map(|s| s.width as i32)) { let _ = w.set_position(pos); }
    }
    {
        let mut p = n.price.lock().unwrap();
        let now = Instant::now();
        *p = PriceSt { visible: true, locked, shown_at: now, anchor, engaged: false, hold: win::modifiers_of(accel), last_key: p.last_key, pending: false, game: p.game, guard_until: now + Duration::from_millis(1500), click_was_down: false, typing: false, pinned: false };
    }
    n.send_overlay(app, "price", json!({ "type": "show", "text": text, "locked": locked, "mode": mode }));
}

pub fn hide<R: Runtime>(app: &AppHandle<R>) {
    let Some(n) = app.try_state::<Native>() else { return };
    {
        let mut p = n.price.lock().unwrap();
        if !p.visible { return; }
        p.visible = false;
    }
    if let Some(w) = app.get_webview_window("overlay-price") { let _ = w.set_focusable(false); }
    let _ = n.show_overlay(app, "price", false, false);
    let _ = n.show_overlay(app, "price-tip", false, false);
    n.send_overlay(app, "price", json!({ "type": "hidden" }));
}

/// The pin of the window's top bar.
pub fn pin<R: Runtime>(app: &AppHandle<R>, on: bool) { if let Some(n) = app.try_state::<Native>() { n.price.lock().unwrap().pinned = on; } }

pub fn typing<R: Runtime>(app: &AppHandle<R>) -> bool { app.try_state::<Native>().is_some_and(|n| n.price.lock().unwrap().typing) }

/// Waiting for the copied item of a price hotkey (the item popup must not take that copy).
pub fn pending<R: Runtime>(app: &AppHandle<R>) -> bool { app.try_state::<Native>().is_some_and(|n| n.price.lock().unwrap().pending) }

pub fn visible<R: Runtime>(app: &AppHandle<R>) -> bool { app.try_state::<Native>().is_some_and(|n| n.price.lock().unwrap().visible) }

/// Closes on a click outside or (not locked) when the mouse moves away without holding the hotkey's modifier.
pub fn watch<R: Runtime>(app: &AppHandle<R>) {
    let Some(n) = app.try_state::<Native>() else { return };
    if !n.price.lock().unwrap().visible { return; }
    let Some(w) = app.get_webview_window("overlay-price") else { return };
    let (Ok(c), Ok(pos), Ok(size)) = (app.cursor_position(), w.outer_position(), w.outer_size()) else { return };
    let focused = w.is_focused().unwrap_or(false);
    let sf = w.scale_factor().unwrap_or(1.0);
    let (bx, by, bw, bh) = (pos.x as f64, pos.y as f64, size.width as f64, size.height as f64);
    let inside = c.x >= bx && c.x <= bx + bw && c.y >= by && c.y <= by + bh;
    let click = win::is_key_down(0x01);
    let mut close = false;
    {
        let mut p = n.price.lock().unwrap();
        let age = p.shown_at.elapsed();
        // safety net: if the game lost the focus right after opening (the window must never take it), give it back
        if Instant::now() < p.guard_until && p.game != 0 && !focused && !win::poe_focused() { win::restore_foreground(p.game); }
        if click && !p.click_was_down && !inside && age > Duration::from_millis(500) && !focused && !p.pinned { close = true; }
        p.click_was_down = click;
        if !close && !p.locked && !p.pinned {
            if inside { p.engaged = true; }
            else {
                let holding = p.hold.iter().any(|m| win::is_key_down(match *m { "ctrl" => 0x11, "alt" => 0x12, _ => 0x10 }));
                if !holding && age >= Duration::from_millis(600) {
                    // before entering the window: distance to the item's spot; afterwards: to the window itself
                    let dist = if p.engaged {
                        let dx = (bx - c.x).max(0.0).max(c.x - (bx + bw));
                        let dy = (by - c.y).max(0.0).max(c.y - (by + bh));
                        dx.hypot(dy)
                    } else { (c.x - p.anchor.0).hypot(c.y - p.anchor.1) };
                    if dist > 40.0 * sf { close = true; }
                }
            }
        }
    }
    if close { hide(app); }
}

/// The listing preview sits beside the price window (on the side with room), aligned with the hovered row.
pub fn place_tip<R: Runtime>(app: &AppHandle<R>, row_top: f64, width: f64, height: f64) {
    let (Some(pw), Some(tw)) = (app.get_webview_window("overlay-price"), app.get_webview_window("overlay-price-tip")) else { return };
    let (Ok(pos), Ok(size), Ok(sf)) = (pw.outer_position(), pw.outer_size(), pw.scale_factor()) else { return };
    let Some(mon) = app.monitor_from_point(pos.x as f64 + 10.0, pos.y as f64 + 10.0).ok().flatten() else { return };
    let (mp, ms) = (mon.position(), mon.size());
    let w = (width.clamp(200.0, 900.0) * sf).round() as i32;
    let h = ((height * sf).round() as i32).min(ms.height as i32 - 12);
    let left = pos.x - mp.x >= w + 8;
    let x = if left { pos.x - w - 4 } else { pos.x + size.width as i32 + 4 };
    let y = (pos.y + (row_top * sf).round() as i32 - 8).clamp(mp.y + 6, mp.y + ms.height as i32 - h - 6);
    let before = win::foreground_handle();
    let _ = tw.set_size(PhysicalSize::new(w as u32, h.max(40) as u32));
    let _ = tw.set_position(PhysicalPosition::new(x.clamp(mp.x, mp.x + ms.width as i32 - w), y));
    super::app::keep_foreground(before);
}

/// Number field focus: the window takes the keyboard while the player types, then gives the game its focus back.
pub fn focus<R: Runtime>(app: &AppHandle<R>, on: bool) -> Value {
    let Some(w) = app.get_webview_window("overlay-price") else { return Value::Null };
    if let Some(n) = app.try_state::<Native>() { n.price.lock().unwrap().typing = on; }
    if on {
        let _ = w.set_focusable(true);
        let _ = w.set_focus();
    } else {
        let _ = w.set_focusable(false);
        if let Some(n) = app.try_state::<Native>() {
            let g = n.price.lock().unwrap().game;
            if g != 0 { win::restore_foreground(g); }
        }
    }
    Value::Null
}

/// Links our windows may open in the browser: the same search on the trade site, poe.ninja pages and the item
/// popup's references (wiki, poe2db, Craft of Exile).
pub fn open_url(url: &str) -> Result<(), String> {
    let ok = ["https://www.pathofexile.com/trade2/", "https://poe.ninja/poe2/", "https://www.poe2wiki.net/index.php?search=", "https://poe2db.tw/us/", "https://www.craftofexile.com/?game=poe2",
        // creator build guides of the Builds prontas tab (assets/gde/builds.json)
        "https://mobalytics.gg/", "https://maxroll.gg/", "https://www.youtube.com/", "https://www.twitch.tv/",
        // help center: the project page, issues and releases
        "https://github.com/r4bigas/umbra-forge-2"].iter().any(|p| url.starts_with(p))
        && url.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\'' && c != '`');
    if !ok { return Err("url not allowed".into()); }
    std::process::Command::new("explorer").arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Opens the window with an item text without the copy step (settings test, development).
pub fn show_text<R: Runtime>(app: &AppHandle<R>, text: String, locked: bool, mode: &str) {
    if let Some(n) = app.try_state::<Native>() { n.price.lock().unwrap().game = win::foreground_handle(); }
    show(app, text, locked, if mode == "compare" { "compare" } else { "price" }, "");
}
