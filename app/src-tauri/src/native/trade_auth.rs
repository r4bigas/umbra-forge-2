// Trade site login (ported from Guia do Exilado 0.7.0, MIT: main/src/trade/trade-auth.cjs, which follows Exiled
// Exchange 2). The player signs in on the official site in a window of the app; the app never sees the password.
//
// Rules (RUNBOOK §4, changed by the player's decision on 2026-12-05):
//  - the login window is a separate WebView2 profile (`ggg-trade-login` in the app data folder) with no access to the
//    app's commands; it only follows pathofexile.com and Steam pages, anything else is refused;
//  - after the sign-in, the site's session cookie (POESESSID) is read from that profile and saved encrypted with the
//    Windows user's key (DPAPI, `trade-session.bin`); it is never shown, logged or sent anywhere but
//    https://www.pathofexile.com (native/trade.rs);
//  - "Sair" deletes the saved session and the login profile.
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

const SITE: &str = "https://www.pathofexile.com";
const LABEL: &str = "trade-login";
/// The login state is asked again at most once every 5 minutes (or when forced).
const STATUS_TTL: Duration = Duration::from_secs(5 * 60);

/// Hosts the login window may show: the site itself and Steam's sign-in.
pub fn is_login_host(url: &tauri::Url) -> bool {
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let under = |d: &str| host == d || host.ends_with(&format!(".{d}"));
    url.scheme() == "https" && (under("pathofexile.com") || under("steamcommunity.com") || under("steampowered.com"))
}

pub struct TradeAuth {
    file: PathBuf,
    session: Mutex<Option<String>>,
    /// last answer of the site: (when, signed in, account name)
    known: Mutex<Option<(Instant, bool, String)>>,
}

impl TradeAuth {
    pub fn new(dir: PathBuf) -> Self {
        let file = dir.join("trade-session.bin");
        let session = std::fs::read(&file).ok().and_then(|b| dpapi::unprotect(&b)).and_then(|v| String::from_utf8(v).ok()).filter(|s| valid_sessid(s));
        Self { file, session: Mutex::new(session), known: Mutex::new(None) }
    }
    /// The saved session cookie value, if any (only native/trade.rs reads it, for www.pathofexile.com).
    pub fn session(&self) -> Option<String> { self.session.lock().unwrap().clone() }
    fn store(&self, sessid: &str) -> bool {
        let Some(sealed) = dpapi::protect(sessid.as_bytes()) else { return false };
        if let Some(d) = self.file.parent() { let _ = std::fs::create_dir_all(d); }
        if std::fs::write(&self.file, sealed).is_err() { return false; }
        *self.session.lock().unwrap() = Some(sessid.to_string());
        *self.known.lock().unwrap() = None;
        true
    }
    pub fn clear(&self) {
        let _ = std::fs::remove_file(&self.file);
        *self.session.lock().unwrap() = None;
        *self.known.lock().unwrap() = Some((Instant::now(), false, String::new()));
    }
    /// The site refused the session (401/403): ask again next time.
    pub fn mark_maybe_expired(&self) { *self.known.lock().unwrap() = None; }

    /// { loggedIn, account }: asks the site's account page (200 = signed in, 401 or a redirect = not) at most every 5 min.
    pub fn status(&self, force: bool) -> Value {
        let Some(sess) = self.session() else { return json!({ "loggedIn": false, "account": "" }) };
        if !force {
            if let Some((at, ok, acc)) = self.known.lock().unwrap().clone() {
                if at.elapsed() < STATUS_TTL { return json!({ "loggedIn": ok, "account": acc }); }
            }
        }
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(10)).redirects(0).build();
        let res = agent.get(&format!("{SITE}/my-account"))
            .set("User-Agent", concat!("UmbraForge/", env!("CARGO_PKG_VERSION"), " (price check)"))
            .set("Cookie", &format!("POESESSID={sess}"))
            .call();
        let (code, body) = match res {
            Ok(r) => (r.status(), r.into_string().unwrap_or_default()),
            Err(ureq::Error::Status(c, r)) => (c, r.into_string().unwrap_or_default()),
            Err(_) => (0, String::new()),
        };
        let known = if code == 200 {
            Some((true, account_of(&body)))
        } else if code == 401 || (300..400).contains(&code) {
            // the site ended the session: the saved cookie is useless now
            self.clear();
            Some((false, String::new()))
        } else { None }; // Cloudflare or the site down: unknown, keep the last state
        match known {
            Some((ok, acc)) => { *self.known.lock().unwrap() = Some((Instant::now(), ok, acc.clone())); json!({ "loggedIn": ok, "account": acc }) }
            None => {
                let last = self.known.lock().unwrap().clone();
                json!({ "loggedIn": last.as_ref().is_some_and(|k| k.1), "account": last.map(|k| k.2).unwrap_or_default(), "unknown": true })
            }
        }
    }
}

fn valid_sessid(s: &str) -> bool { !s.is_empty() && s.len() <= 128 && s.chars().all(|c| c.is_ascii_alphanumeric()) }

/// Account name from the account page (`/account/view-profile/<name>`), at most 64 characters.
fn account_of(html: &str) -> String {
    let Some(i) = html.find("/account/view-profile/") else { return String::new() };
    let rest = &html[i + "/account/view-profile/".len()..];
    let raw: String = rest.chars().take_while(|c| !matches!(c, '"' | '\'' | '/' | '?' | '#' | '<') && !c.is_whitespace()).take(96).collect();
    percent_decode(&raw).chars().take(64).collect()
}
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The login profile's folder (cookies of the login window, encrypted by WebView2 itself).
fn profile_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> { app.path().app_data_dir().ok().map(|d| d.join("ggg-trade-login")) }

/// Opens the official login page in a window of the app. When the site shows a page outside /login (the player is
/// signed in), the session cookie is saved, the window closes and `native:trade-auth` is emitted.
pub fn login<R: Runtime>(app: &AppHandle<R>, title: &str) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) { let _ = w.show(); let _ = w.set_focus(); return Ok(()); }
    let dir = profile_dir(app).ok_or("no app data folder")?;
    let url = format!("{SITE}/login").parse::<tauri::Url>().map_err(|e| e.to_string())?;
    let h = app.clone();
    let h2 = app.clone();
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title(title)
        .inner_size(980.0, 760.0)
        .data_directory(dir)
        // only the site and Steam's sign-in; links elsewhere are refused
        .on_navigation(is_login_host)
        // pop-ups of the sign-in (Steam) open in this same window
        .on_new_window(move |url, _| {
            if is_login_host(&url) { if let Some(w) = h.get_webview_window(LABEL) { let _ = w.navigate(url); } }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_page_load(move |w, p| {
            if !matches!(p.event(), tauri::webview::PageLoadEvent::Finished) { return; }
            let u = p.url();
            let host = u.host_str().unwrap_or("");
            if !(host == "www.pathofexile.com" || host == "pathofexile.com") || u.path().starts_with("/login") { return; }
            // cookies are read off the event thread (WebView2 deadlocks otherwise)
            let h = h2.clone();
            std::thread::spawn(move || {
                let Ok(site) = SITE.parse::<tauri::Url>() else { return };
                let sess = w.cookies_for_url(site).ok().and_then(|list| list.into_iter().find(|c| c.name() == "POESESSID").map(|c| c.value().to_string()));
                let Some(sess) = sess.filter(|s| valid_sessid(s)) else { return };
                let Some(n) = h.try_state::<super::app::Native>() else { return };
                if !n.trade.auth.store(&sess) { return; }
                let st = n.trade.auth.status(true);
                if st["loggedIn"].as_bool() == Some(true) { let _ = w.close(); }
                let _ = h.emit("native:trade-auth", st);
            });
        })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Signs out on this computer: the saved session and the login window's profile are deleted.
pub fn logout<R: Runtime>(app: &AppHandle<R>, auth: &TradeAuth) -> Value {
    if let Some(w) = app.get_webview_window(LABEL) { let _ = w.clear_all_browsing_data(); let _ = w.close(); }
    auth.clear();
    if let Some(d) = profile_dir(app) {
        // the profile may still be in use for a moment after the window closed: try a few times
        std::thread::spawn(move || for _ in 0..10 {
            if !d.exists() || std::fs::remove_dir_all(&d).is_ok() { break; }
            std::thread::sleep(Duration::from_millis(500));
        });
    }
    let _ = app.emit("native:trade-auth", json!({ "loggedIn": false, "account": "" }));
    json!({ "loggedIn": false, "account": "" })
}

/// Windows DPAPI: data sealed with the current Windows user's key (CryptProtectData), readable only by that user.
mod dpapi {
    #[cfg(windows)]
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN}};

    #[cfg(windows)]
    fn run(data: &[u8], seal: bool) -> Option<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = unsafe {
            if seal { CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) }
            else { CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) }
        };
        if ok == 0 || out.pbData.is_null() { return None; }
        let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
        unsafe { LocalFree(out.pbData as _) };
        Some(v)
    }
    #[cfg(windows)]
    pub fn protect(data: &[u8]) -> Option<Vec<u8>> { run(data, true) }
    #[cfg(windows)]
    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> { run(data, false) }
    // no DPAPI elsewhere: nothing is ever saved
    #[cfg(not(windows))]
    pub fn protect(_: &[u8]) -> Option<Vec<u8>> { None }
    #[cfg(not(windows))]
    pub fn unprotect(_: &[u8]) -> Option<Vec<u8>> { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_hosts() {
        let ok = |s: &str| is_login_host(&s.parse().unwrap());
        assert!(ok("https://www.pathofexile.com/login"));
        assert!(ok("https://steamcommunity.com/openid/login"));
        assert!(!ok("http://www.pathofexile.com/login"));
        assert!(!ok("https://pathofexile.com.evil.example/"));
        assert!(!ok("https://example.com/"));
    }
    #[test]
    fn account_name() {
        assert_eq!(account_of(r#"<a href="/account/view-profile/Some%20One/characters">"#), "Some One");
        assert_eq!(account_of("nothing"), "");
    }
    #[cfg(windows)]
    #[test]
    fn dpapi_round_trip() {
        let sealed = dpapi::protect(b"abc123").unwrap();
        assert_ne!(sealed, b"abc123");
        assert_eq!(dpapi::unprotect(&sealed).unwrap(), b"abc123");
        let dir = std::env::temp_dir().join("umbra-trade-auth-test");
        let a = TradeAuth::new(dir.clone());
        a.clear();
        assert!(a.session().is_none());
        assert!(a.store("deadbeef0123"));
        assert_eq!(TradeAuth::new(dir.clone()).session().as_deref(), Some("deadbeef0123"));
        assert!(!std::fs::read(dir.join("trade-session.bin")).unwrap().windows(12).any(|w| w == b"deadbeef0123"));
        a.clear();
        assert!(TradeAuth::new(dir).session().is_none());
    }
}
