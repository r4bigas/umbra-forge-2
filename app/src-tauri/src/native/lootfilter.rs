// Files of the Filtro tab, ported from Guia do Exilado 0.8.0 (MIT: main/src/lootfilter/filter-paths.cjs,
// filter-store.cjs backupLocal / writeAtomic, lootfilter-ipc.cjs sendToGame). The editing itself is in
// forge/js/gde/lootfilter-core.js.
//  - The online filters the game downloaded (<Documents>\My Games\Path of Exile 2\OnlineFilters) are only read.
//  - The app writes ONE file of its own, UmbraForge.filter, next to them (the player allowed it on 2026-12-07); the
//    copy it replaces goes to <app data>\lootfilter-backups first (last 5 kept). Nothing else in that folder is touched.
//  - One Apply / Fetch click = one `/itemfilter <name>` chat message, only once PoE2 has the focus.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// No spaces on purpose (`/itemfilter UmbraForge`).
pub const LOCAL_NAME: &str = "UmbraForge";
const GAME_FOLDER: [&str; 2] = ["My Games", "Path of Exile 2"];
const MAX_FILTER_BYTES: u64 = 5 * 1024 * 1024;
const HEADER_LINES: usize = 20;
const BACKUPS_KEPT: usize = 5;

/// `#name:`, `#realm:`, `#version:` of an online filter (GdE readHeader).
pub fn read_header(text: &str) -> (String, String, String) {
    let (mut name, mut realm, mut version) = (String::new(), String::new(), String::new());
    for raw in text.split('\n').take(HEADER_LINES) {
        let l = raw.trim_end_matches('\r');
        for (key, slot) in [("#name:", &mut name), ("#realm:", &mut realm), ("#version:", &mut version)] {
            if let Some(v) = l.strip_prefix(key) { if slot.is_empty() { *slot = v.trim().to_string(); } }
        }
    }
    (name, realm, version)
}

/// Where the game keeps its filters: Documents (and OneDrive's) + My Games\Path of Exile 2.
pub fn candidates(documents: Option<PathBuf>) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = documents.into_iter().collect();
    for k in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Ok(b) = std::env::var(k) { roots.push(Path::new(&b).join("Documents")); roots.push(Path::new(&b).join("Documentos")); }
    }
    if let Ok(u) = std::env::var("USERPROFILE") { roots.push(Path::new(&u).join("Documents")); }
    let mut out: Vec<PathBuf> = Vec::new();
    for r in roots {
        let p = r.join(GAME_FOLDER[0]).join(GAME_FOLDER[1]);
        if !out.iter().any(|q| q.to_string_lossy().eq_ignore_ascii_case(&p.to_string_lossy())) { out.push(p); }
    }
    out
}

fn online_dir(game_dir: &Path) -> Option<PathBuf> {
    let rd = std::fs::read_dir(game_dir).ok()?;
    rd.flatten().find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case("OnlineFilters") && e.path().is_dir()).map(|e| e.path())
}

/// The first candidate with an OnlineFilters folder, else the first that exists.
pub fn find_game_dir(cands: &[PathBuf]) -> Option<PathBuf> {
    let existing: Vec<&PathBuf> = cands.iter().filter(|p| p.is_dir()).collect();
    existing.iter().find(|d| online_dir(d).is_some()).or(existing.first()).map(|p| (*p).clone())
}

/// A folder the player chose counts only when it is the game's filter folder: it has OnlineFilters, or it is a
/// "Path of Exile 2" folder. Keeps the app from writing its file anywhere else.
pub fn valid_game_dir(p: &Path) -> bool {
    p.is_dir() && (online_dir(p).is_some() || p.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(GAME_FOLDER[1])))
}

fn hex(bytes: &[u8]) -> String { Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect() }

/// PoE2 online filters of a game folder, by name (GdE listOnlineFilters).
pub fn list_online(game_dir: &Path) -> Vec<Value> {
    let Some(dir) = online_dir(game_dir) else { return Vec::new() };
    let mut list: Vec<(String, Value)> = Vec::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let Ok(meta) = e.metadata() else { continue };
        if !meta.is_file() || meta.len() > MAX_FILTER_BYTES { continue; }
        // a file the game is writing right now is read again on the next check
        let Ok(bytes) = std::fs::read(e.path()) else { continue };
        let text = String::from_utf8_lossy(&bytes);
        let (name, realm, version) = read_header(&text);
        if !realm.is_empty() && realm != "poe2" { continue; }
        let file = e.file_name().to_string_lossy().to_string();
        let mtime = meta.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        let name = if name.is_empty() { file.clone() } else { name };
        list.push((name.to_lowercase(), json!({ "file": file, "name": name, "version": version, "hash": hex(&bytes), "updatedAt": mtime })));
    }
    list.sort_by(|a, b| a.0.cmp(&b.0));
    list.into_iter().map(|x| x.1).collect()
}

/// One online filter's text; `file` is a plain file name inside OnlineFilters.
pub fn read_online(game_dir: &Path, file: &str) -> Result<String, String> {
    if file.is_empty() || file.contains(['/', '\\', ':']) || file.starts_with('.') { return Err("invalid".into()); }
    let dir = online_dir(game_dir).ok_or("filter-missing")?;
    let p = dir.join(file);
    let meta = std::fs::metadata(&p).map_err(|_| "filter-missing")?;
    if !meta.is_file() || meta.len() > MAX_FILTER_BYTES { return Err("filter-missing".into()); }
    std::fs::read(&p).map(|b| String::from_utf8_lossy(&b).into_owned()).map_err(|_| "read-failed".into())
}

fn stamp() -> String {
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    format!("{ms:015}")
}

/// The app's previous copy goes to `backups` first (not when the newest backup has the same text), last 5 kept.
/// filter_list: the game's filter folder (the chosen one when valid, else found), its online filters and the app's own name.
pub fn list_json(chosen: &str, documents: Option<PathBuf>) -> Value {
    let dir = if !chosen.is_empty() && valid_game_dir(Path::new(chosen)) { Some(PathBuf::from(chosen)) } else { find_game_dir(&candidates(documents)) };
    let chosen_ok = chosen.is_empty() || dir.as_ref().is_some_and(|d| d.to_string_lossy() == chosen);
    json!({ "gameDir": dir.as_ref().map(|d| d.to_string_lossy()), "chosenOk": chosen_ok,
        "online": dir.as_ref().map(|d| list_online(d)).unwrap_or_default(), "localName": LOCAL_NAME })
}

/// filter_read: one online filter's text, only from a valid game folder.
pub fn read_json(dir: &str, file: &str) -> Result<Value, String> {
    let dir = PathBuf::from(dir);
    if !valid_game_dir(&dir) { return Err("no-game-folder".into()); }
    Ok(json!(read_online(&dir, file)?))
}

pub fn backup_local(file: &Path, backups: &Path) -> std::io::Result<()> {
    if !file.is_file() { return Ok(()); }
    std::fs::create_dir_all(backups)?;
    let list = || -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = std::fs::read_dir(backups).into_iter().flatten().flatten().map(|e| e.path())
            .filter(|p| p.file_name().is_some_and(|n| { let n = n.to_string_lossy(); n.starts_with(&format!("{LOCAL_NAME}-")) && n.ends_with(".filter") })).collect();
        v.sort();
        v
    };
    let cur = std::fs::read(file)?;
    if list().last().is_some_and(|p| std::fs::read(p).is_ok_and(|b| b == cur)) { return Ok(()); }
    let mut target = backups.join(format!("{LOCAL_NAME}-{}.filter", stamp()));
    let mut n = 1;
    while target.exists() { target = backups.join(format!("{LOCAL_NAME}-{}-{n}.filter", stamp())); n += 1; }
    std::fs::write(target, cur)?;
    let all = list();
    for p in all.iter().take(all.len().saturating_sub(BACKUPS_KEPT)) { let _ = std::fs::remove_file(p); }
    Ok(())
}

/// Whole file or nothing: a half-written filter would break the player's loot.
pub fn write_local(game_dir: &Path, text: &str, backups: &Path) -> Result<PathBuf, String> {
    if !valid_game_dir(game_dir) { return Err("no-game-folder".into()); }
    if text.len() as u64 > MAX_FILTER_BYTES { return Err("too-big".into()); }
    let file = game_dir.join(format!("{LOCAL_NAME}.filter"));
    backup_local(&file, backups).map_err(|_| "write-failed")?;
    let tmp = game_dir.join(format!("{LOCAL_NAME}.filter.tmp"));
    let res = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &file));
    if res.is_err() { let _ = std::fs::remove_file(&tmp); return Err("write-failed".into()); }
    Ok(file)
}

/// Only `/itemfilter <name>` goes out from this tab, one line, at most 256 characters.
pub fn valid_command(text: &str) -> bool {
    text.len() <= 256 && !text.contains(['\r', '\n']) && text.strip_prefix("/itemfilter ").is_some_and(|n| !n.trim().is_empty())
}

static LAST_SEND: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);
const SEND_GAP: Duration = Duration::from_secs(2);

/// Gives the game the focus (handle of the last PoE2 window seen) and sends the command; false when the game did not
/// get the focus within 1.5 s or a message went out less than 2 s ago (a double click sends once).
pub fn send_to_game<R: tauri::Runtime>(app: &tauri::AppHandle<R>, game: Option<isize>, text: &str) -> bool {
    use super::win;
    if !valid_command(text) { return false; }
    {
        let mut last = LAST_SEND.lock().unwrap();
        if last.is_some_and(|t| t.elapsed() < SEND_GAP) { return false; }
        *last = Some(Instant::now());
    }
    let until = Instant::now() + Duration::from_millis(1500);
    let mut retried = false;
    if !win::poe_focused() { if let Some(h) = game { win::restore_foreground(h); } }
    while !win::poe_focused() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
        if !retried && until.saturating_duration_since(Instant::now()) < Duration::from_millis(750) {
            retried = true;
            if let Some(h) = game { win::restore_foreground(h); }
        }
    }
    let sent = win::poe_focused() && super::popups::chat_send(app, text);
    if !sent { *LAST_SEND.lock().unwrap() = None; }
    sent
}

#[cfg(test)]
mod tests {
    use super::*;
    const SAMPLE: &str = include_str!("../../../../tests/fixtures/lootfilter-sample.filter");

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("umbra-lootfilter-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn header_and_listing() {
        assert_eq!(read_header(SAMPLE), ("Sample Filter".into(), "poe2".into(), "0.1".into()));
        assert_eq!(read_header("Show\n\tSetFontSize 30\n"), (String::new(), String::new(), String::new()));
        let dir = tmp("list").join("Path of Exile 2");
        let online = dir.join("OnlineFilters");
        std::fs::create_dir_all(online.join("folder")).unwrap();
        std::fs::write(online.join("abc123"), SAMPLE).unwrap();
        std::fs::write(online.join("poe1file"), SAMPLE.replace("#realm:poe2", "#realm:pc")).unwrap();
        let list = list_online(&dir);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0]["file"].as_str(), list[0]["name"].as_str(), list[0]["version"].as_str()), (Some("abc123"), Some("Sample Filter"), Some("0.1")));
        assert_eq!(list[0]["hash"].as_str().map(str::len), Some(64));
        assert!(list_online(&dir.join("missing")).is_empty());
        assert_eq!(read_online(&dir, "abc123").unwrap(), SAMPLE);
        for bad in ["../x", "a\\b", "", ".hidden", "C:x"] { assert!(read_online(&dir, bad).is_err(), "{bad}"); }
        assert_eq!(find_game_dir(&[dir.join("nope"), dir.clone()]), Some(dir.clone()));
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    }

    #[test]
    fn writes_only_its_own_file_with_backups() {
        let root = tmp("write");
        let backups = root.join("backups");
        let other = root.join("Other");
        std::fs::create_dir_all(&other).unwrap();
        assert!(write_local(&other, "x", &backups).is_err(), "not the game's folder");
        let game = root.join("Path of Exile 2");
        std::fs::create_dir_all(&game).unwrap();
        std::fs::write(game.join(format!("{LOCAL_NAME}.filter")), "player own filter").unwrap();
        for _ in 0..8 { write_local(&game, "app output", &backups).unwrap(); }
        write_local(&game, "app output 2", &backups).unwrap();
        let mut kept: Vec<String> = std::fs::read_dir(&backups).unwrap().flatten().map(|e| std::fs::read_to_string(e.path()).unwrap()).collect();
        kept.sort();
        assert_eq!(kept, ["app output", "player own filter"]);
        assert_eq!(std::fs::read_to_string(game.join(format!("{LOCAL_NAME}.filter"))).unwrap(), "app output 2");
        assert!(!game.join(format!("{LOCAL_NAME}.filter.tmp")).exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_itemfilter_commands() {
        assert!(valid_command("/itemfilter UmbraForge"));
        assert!(!valid_command("/itemfilter "));
        assert!(!valid_command("/hideout"));
        assert!(!valid_command("/itemfilter a\n/kick x"));
    }
}
