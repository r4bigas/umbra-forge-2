// Windows side of the game integration (ported from Guia do Exilado, MIT: electron/win32.cjs).
//
// Anti-cheat / GGG policy (GdE docs/SEGURANCA.md, POLITICAS_GGG.md):
//  - Focus check: only GetForegroundWindow + GetClassNameW + GetWindowTextW (user32), like any taskbar. The game
//    process is never opened (no OpenProcess), its memory never read, nothing injected.
//  - Keys: only on a player key press, one fixed function, at most one game action per press, only with PoE2 in the
//    foreground (callers check). Keys go out with their scancode, modifiers are released late and in reverse order,
//    a held key does not repeat the copy, and a safety release follows when Ctrl/Alt are not physically down: the
//    exact sequences GdE's author confirmed in game (no stuck Alt).
//  - The window title is read only to recognise PoE2 and is never returned or logged.
use serde_json::{json, Value};

/// Virtual-key code of one accelerator token ("Ctrl", "D", "F7", "Space", "CapsLock"...); 0 when unknown.
pub fn vk_of(token: &str) -> u16 {
    let t = token.trim();
    let low = t.to_ascii_lowercase();
    match low.as_str() {
        "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => return 0x11,
        "alt" | "option" => return 0x12,
        "shift" => return 0x10,
        "space" => return 0x20,
        "tab" => return 0x09,
        "enter" | "return" => return 0x0d,
        "backspace" => return 0x08,
        "delete" => return 0x2e,
        "insert" => return 0x2d,
        "home" => return 0x24,
        "end" => return 0x23,
        "pageup" => return 0x21,
        "pagedown" => return 0x22,
        "up" => return 0x26,
        "down" => return 0x28,
        "left" => return 0x25,
        "right" => return 0x27,
        "capslock" => return 0x14,
        "escape" | "esc" => return 0x1b,
        _ => {}
    }
    let b = t.as_bytes();
    if b.len() == 1 && (b[0].is_ascii_alphabetic() || b[0].is_ascii_digit()) { return b[0].to_ascii_uppercase() as u16; }
    if let Some(n) = low.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()) {
        if (1..=24).contains(&n) { return 0x70 + n - 1; }
    }
    0
}

/// Modifiers of an accelerator ("Ctrl+Alt+D" -> ["ctrl", "alt"]).
pub fn modifiers_of(accel: &str) -> Vec<&'static str> {
    accel.split('+').filter_map(|x| match x.trim().to_ascii_lowercase().as_str() {
        "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => Some("ctrl"),
        "alt" | "option" => Some("alt"),
        "shift" => Some("shift"),
        _ => None,
    }).collect()
}

const VK_CONTROL: u16 = 0x11;
const VK_MENU: u16 = 0x12;
const VK_C: u16 = 0x43;
const VK_V: u16 = 0x56;
const VK_RETURN: u16 = 0x0d;

#[cfg(windows)]
mod sys {
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{keybd_event, GetAsyncKeyState, GetLastInputInfo, MapVirtualKeyW, KEYEVENTF_KEYUP, LASTINPUTINFO, MAPVK_VK_TO_VSC};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetClientRect, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, SetForegroundWindow};

    fn wide(f: unsafe extern "system" fn(HWND, *mut u16, i32) -> i32, h: HWND) -> String {
        let mut buf = [0u16; 256];
        let n = unsafe { f(h, buf.as_mut_ptr(), buf.len() as i32) };
        if n > 0 { String::from_utf16_lossy(&buf[..n as usize]) } else { String::new() }
    }
    /// (poe2 focused, window class) of the foreground window; None when there is none.
    pub fn foreground() -> Option<(bool, String, isize)> {
        let h = unsafe { GetForegroundWindow() };
        if h.is_null() { return None; }
        let class = wide(GetClassNameW, h);
        let title = wide(GetWindowTextW, h);
        let poe = !super::match_game(&class, &title).is_empty();
        Some((poe, class, h as isize))
    }
    pub fn restore(h: isize) -> bool { h != 0 && unsafe { SetForegroundWindow(h as HWND) } != 0 }
    pub fn foreground_pid() -> u32 {
        let h = unsafe { GetForegroundWindow() };
        let mut pid = 0u32;
        if !h.is_null() { unsafe { GetWindowThreadProcessId(h, &mut pid) }; }
        pid
    }
    pub fn key_down(vk: u16) -> bool { (unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8000) != 0 }
    /// Presses or releases a key with its virtual code AND scancode, like a real keyboard.
    pub fn kb(vk: u16, up: bool) {
        let scan = (unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } & 0xff) as u8;
        unsafe { keybd_event(vk as u8, scan, if up { KEYEVENTF_KEYUP } else { 0 }, 0) };
    }
    pub fn clip_seq() -> u32 { unsafe { GetClipboardSequenceNumber() } }
    /// (x, y, width, height) of a window's inside area in screen pixels.
    pub fn client_rect(h: isize) -> Option<(i32, i32, i32, i32)> {
        if h == 0 { return None; }
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let mut p = POINT { x: 0, y: 0 };
        if unsafe { GetClientRect(h as HWND, &mut r) } == 0 || unsafe { ClientToScreen(h as HWND, &mut p) } == 0 { return None; }
        let (w, hh) = (r.right - r.left, r.bottom - r.top);
        (w > 0 && hh > 0).then_some((p.x, p.y, w, hh))
    }
    /// Seconds since the last keyboard/mouse input on the whole system (not the game's).
    pub fn idle_secs() -> u32 {
        let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if unsafe { GetLastInputInfo(&mut li) } == 0 { return 0; }
        unsafe { GetTickCount() }.wrapping_sub(li.dwTime) / 1000
    }
}

#[cfg(not(windows))]
mod sys {
    pub fn foreground() -> Option<(bool, String, isize)> { None }
    pub fn restore(_h: isize) -> bool { false }
    pub fn foreground_pid() -> u32 { 0 }
    pub fn key_down(_vk: u16) -> bool { false }
    pub fn kb(_vk: u16, _up: bool) {}
    pub fn clip_seq() -> u32 { 0 }
    pub fn client_rect(_h: isize) -> Option<(i32, i32, i32, i32)> { None }
    pub fn idle_secs() -> u32 { 0 }
}

/// Extra text (Settings: "game window title") that counts as the game when the foreground window's title has it.
static EXTRA_TITLE: std::sync::RwLock<String> = std::sync::RwLock::new(String::new());
pub fn set_extra_title(t: &str) { *EXTRA_TITLE.write().unwrap() = t.trim().to_lowercase(); }

fn browser_title(t: &str) -> bool {
    let low = t.to_lowercase();
    ["google chrome", "microsoft edge", "microsoft​ edge", "mozilla firefox", "brave", "opera", "vivaldi", "chromium", " arc", "youtube", "twitch", "discord", "reddit", "página", "pagina", "page"]
        .iter().any(|b| low.contains(b))
}

/// Which rule recognised PoE2 in the foreground window, or "" (GdE 0.5.4 detection cascade, without its executable
/// check: the game process is never opened here). Rules, in order: the client's window class with a PoE2 title; the
/// player's own title text; a title that starts with "Path of Exile 2"; the client's class with any title other
/// than PoE1's bare "Path of Exile".
pub fn match_game(class: &str, title: &str) -> &'static str {
    let t = title.trim();
    let low = t.to_lowercase();
    let poe_class = class == "POEWindowClass";
    if poe_class && low.contains("path of exile 2") { return "class+title"; }
    let extra = EXTRA_TITLE.read().unwrap();
    if !extra.is_empty() && low.contains(extra.as_str()) && !browser_title(t) { return "player title"; }
    if low.starts_with("path of exile 2") && t.chars().count() <= 60 && !browser_title(t) { return "title"; }
    if poe_class && low != "path of exile" { return "class"; }
    ""
}

/// Focus detection works on this system (Windows).
pub const AVAILABLE: bool = cfg!(windows);

/// { available, poeFocused, className }. Without detection, poeFocused is true so nothing is blocked (as GdE).
pub fn foreground_info() -> Value {
    if !AVAILABLE { return json!({ "available": false, "poeFocused": true, "className": "" }); }
    match sys::foreground() {
        Some((poe, class, _)) => json!({ "available": true, "poeFocused": poe, "className": class }),
        None => json!({ "available": true, "poeFocused": false, "className": "" }),
    }
}
pub fn poe_focused() -> bool { !AVAILABLE || sys::foreground().is_some_and(|f| f.0) }
pub fn foreground_handle() -> isize { sys::foreground().map_or(0, |f| f.2) }
/// Gives the foreground back to a saved window (like an Alt+Tab back to the game).
pub fn restore_foreground(h: isize) -> bool { sys::restore(h) }
/// The foreground window belongs to this process (one of our overlays or the main window).
pub fn foreground_is_ours() -> bool { sys::foreground_pid() == std::process::id() }
/// Reads whether a key is down now (does not capture it: the game still gets it).
pub fn is_key_down(vk: u16) -> bool { sys::key_down(vk) }
/// Windows bumps this on every copy (detects even the same text copied again).
pub fn clipboard_sequence() -> u32 { sys::clip_seq() }

/// Inside (client) area of a window in screen pixels: (x, y, width, height). Its size only, never its pixels.
pub fn client_rect(h: isize) -> Option<(i32, i32, i32, i32)> { sys::client_rect(h) }
/// System-wide inactivity in seconds (GdE: powerMonitor.getSystemIdleTime) for the campaign timer's AFK pause.
pub fn idle_seconds() -> u32 { sys::idle_secs() }

fn later(ms: u64, f: impl FnOnce() + Send + 'static) {
    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(ms)); f(); });
}

static COPY_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// OMNIKEY: ONE Ctrl+Alt+C (copies the item under the cursor, a local client action), as the player would by hand.
/// A held key repeats the hotkey: ignored while the previous copy is still finishing (overlapping sequences stick Alt).
pub fn send_advanced_copy() -> bool {
    use std::sync::atomic::Ordering;
    if !AVAILABLE || COPY_BUSY.swap(true, Ordering::SeqCst) { return false; }
    std::thread::spawn(|| {
        let at = |ms: u64| std::thread::sleep(std::time::Duration::from_millis(ms));
        sys::kb(VK_CONTROL, false);
        at(8); sys::kb(VK_MENU, false);
        at(8); sys::kb(VK_C, false);
        at(12); sys::kb(VK_C, true);
        // late release, in reverse order: Alt first, then Ctrl
        at(20); sys::kb(VK_MENU, true);
        at(10); sys::kb(VK_CONTROL, true);
        // safety: release again unless the player is really holding them (no-op when already up)
        at(52);
        if !sys::key_down(VK_MENU) { sys::kb(VK_MENU, true); }
        if !sys::key_down(VK_CONTROL) { sys::kb(VK_CONTROL, true); }
        at(150);
        COPY_BUSY.store(false, Ordering::SeqCst);
    });
    true
}

/// PRICE CHECK copy (one per player key press, as Exiled Exchange 2): releases the hotkey's keys so the game never
/// sees "Ctrl+D", presses the Ctrl/Alt still needed (keeping the ones the player holds when `keep`), taps C, then
/// releases what it pressed 10 ms later (the game sometimes ignores an immediate release).
pub fn copy_item_for_price(accel: &str, keep: bool) -> bool {
    if !AVAILABLE { return false; }
    let held = modifiers_of(accel);
    let tokens: Vec<&str> = accel.split('+').map(str::trim).filter(|t| !t.is_empty()).collect();
    for t in tokens.iter().rev() {
        let vk = vk_of(t);
        if vk == 0 { continue; }
        let is_mod = matches!(vk, VK_CONTROL | VK_MENU | 0x10);
        if is_mod && keep { continue; }
        sys::kb(vk, true);
    }
    let need: Vec<u16> = [VK_CONTROL, VK_MENU].into_iter()
        .filter(|vk| !(keep && ((*vk == VK_CONTROL && held.contains(&"ctrl")) || (*vk == VK_MENU && held.contains(&"alt")))))
        .collect();
    for vk in &need { sys::kb(*vk, false); }
    sys::kb(VK_C, false);
    sys::kb(VK_C, true);
    later(10, move || for vk in need.iter().rev() { sys::kb(*vk, true); });
    true
}

/// CHAT MACRO: Enter, Ctrl+V, Enter: opens the chat, pastes what the app put on the clipboard and sends it.
/// One player key = one message (Exile-UI / GdE).
pub fn send_chat_paste() -> bool {
    if !AVAILABLE { return false; }
    for (vk, up) in [(VK_RETURN, false), (VK_RETURN, true), (VK_CONTROL, false), (VK_V, false), (VK_V, true), (VK_CONTROL, true), (VK_RETURN, false), (VK_RETURN, true)] {
        sys::kb(vk, up);
    }
    true
}

/// Gives the game back ONE key the player pressed (ESC tapped quickly while the app listens for a held ESC).
pub fn send_key_tap(vk: u16) -> bool {
    if !AVAILABLE { return false; }
    sys::kb(vk, false);
    sys::kb(vk, true);
    true
}

/// Ctrl + one key (Ctrl+F then Ctrl+V in the vendor search, after the player picks a search in the quick menu).
pub fn send_ctrl_tap(vk: u16) -> bool {
    if !AVAILABLE { return false; }
    sys::kb(VK_CONTROL, false);
    sys::kb(vk, false);
    sys::kb(vk, true);
    sys::kb(VK_CONTROL, true);
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accelerators() {
        assert_eq!(vk_of("Ctrl"), 0x11);
        assert_eq!(vk_of("alt"), 0x12);
        assert_eq!(vk_of("d"), 0x44);
        assert_eq!(vk_of("7"), 0x37);
        assert_eq!(vk_of("F6"), 0x75);
        assert_eq!(vk_of("F24"), 0x87);
        assert_eq!(vk_of("F25"), 0);
        assert_eq!(vk_of("CapsLock"), 0x14);
        assert_eq!(vk_of("Escape"), 0x1b);
        assert_eq!(vk_of("?"), 0);
        assert_eq!(modifiers_of("Ctrl+Alt+D"), vec!["ctrl", "alt"]);
        assert_eq!(modifiers_of("F5"), Vec::<&str>::new());
    }
    #[test]
    fn game_detection_cascade() {
        assert_eq!(match_game("POEWindowClass", "Path of Exile 2"), "class+title");
        assert_eq!(match_game("SomeOtherClass", "Path of Exile 2"), "title");
        assert_eq!(match_game("Chrome_WidgetWin_1", "Path of Exile 2 build guide - YouTube - Google Chrome"), "");
        assert_eq!(match_game("Notepad", "path of exile 2 notes.txt - Notepad but a very long title that goes on and on and on"), "");
        assert_eq!(match_game("POEWindowClass", "Path of Exile"), "", "PoE1");
        assert_eq!(match_game("POEWindowClass", "Path of Exile 2 (DX12)"), "class+title");
        assert_eq!(match_game("POEWindowClass", "PoE2 beta"), "class");
        assert_eq!(match_game("UnrealWindow", "My PoE Client"), "");
        set_extra_title("My PoE Client");
        assert_eq!(match_game("UnrealWindow", "My PoE Client"), "player title");
        set_extra_title("");
    }
}
