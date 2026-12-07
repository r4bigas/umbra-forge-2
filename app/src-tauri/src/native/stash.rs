// Stash prices while a key is held (F7 by default), ported from Guia do Exilado 0.8.0 (MIT:
// main/src/windowing/stash-window.cjs). A transparent window covers the game window's inside (client) area and
// forge/js/overlay/stash.js draws poe.ninja prices over the stash slots. Nothing is read from the screen: the slots
// come from a fixed table (assets/gde/stash-tabs.json) scaled to the game window's size. No key is sent to the game.
// Only the tab strip takes the mouse (overlay [data-hit]); a click on one of the game's own sub-tab buttons passes
// through to the game and the page follows it (the click position is sent, not read from the screen).
use super::app::Native;
use super::win;
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Runtime};

static HELD: AtomicBool = AtomicBool::new(false);
/// a key held longer than this is taken as stuck: the window hides
const MAX_HOLD: Duration = Duration::from_secs(300);
const POLL: Duration = Duration::from_millis(20);

/// The key's last token, the one that is held ("Ctrl+F7" -> F7).
pub fn held_vk(accel: &str) -> u16 { win::vk_of(accel.rsplit('+').next().unwrap_or("")) }

/// The hotkey went down with PoE2 in front: show over the game until the key is let go.
pub fn pressed<R: Runtime>(app: &AppHandle<R>, accel: &str) {
    let vk = held_vk(accel);
    if vk == 0 { return; }
    if HELD.swap(true, Ordering::SeqCst) { return; } // auto-repeat while held
    let Some((x, y, w, h)) = win::client_rect(win::foreground_handle()) else { HELD.store(false, Ordering::SeqCst); return };
    let Some(n) = app.try_state::<Native>() else { HELD.store(false, Ordering::SeqCst); return };
    if n.show_overlay(app, "stash", true, false).is_err() { HELD.store(false, Ordering::SeqCst); return; }
    if let Some(win) = app.get_webview_window("overlay-stash") {
        let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    n.send_overlay(app, "stash", json!({ "type": "show", "w": w, "h": h }));
    let app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut was_down = win::is_key_down(0x01);
        while win::is_key_down(vk) && started.elapsed() < MAX_HOLD {
            std::thread::sleep(POLL);
            // a new left click: its position (game window pixels) lets the page follow the game's sub-tab buttons
            let down = win::is_key_down(0x01);
            if down && !was_down {
                if let (Ok(c), Some(n)) = (app.cursor_position(), app.try_state::<Native>()) {
                    n.send_overlay(&app, "stash", json!({ "type": "click", "x": c.x - x as f64, "y": c.y - y as f64, "w": w, "h": h }));
                }
            }
            was_down = down;
        }
        if let Some(n) = app.try_state::<Native>() {
            let _ = n.show_overlay(&app, "stash", false, false);
            n.send_overlay(&app, "stash", json!({ "type": "hide" }));
        }
        HELD.store(false, Ordering::SeqCst);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn held_key_is_the_last_token() {
        assert_eq!(held_vk("F7"), 0x76);
        assert_eq!(held_vk("Ctrl+Alt+F7"), 0x76);
        assert_eq!(held_vk("Alt+S"), 0x53);
        assert_eq!(held_vk("Ctrl+"), 0);
    }
}
