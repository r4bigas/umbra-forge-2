// Client.txt of Path of Exile 2: find it on disk and follow it (ported from Guia do Exilado, MIT:
// electron/log-watcher.cjs and electron/poe-paths.cjs). Read only: the file the game itself writes. The game
// process is never queried, opened or touched.
//
// Events (JSON, `type` field):
//   { type: "area",  areaId, areaLevel, seed, time, initial }
//   { type: "level", character, className, level, time, initial }
//   { type: "death", character, time, initial }
//   { type: "login", time, initial }
//   { type: "status", file, ok, error }
use serde_json::{json, Value};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// How much of the end of the file is read on start to recover the current area and level.
const BACKSCAN_BYTES: u64 = 3 * 1024 * 1024;
const LOG_NAMES: [&str; 3] = ["LatestClient.txt", "Client.txt", "KakaoClient.txt"];
/// Area ids the game logs wrongly (same fix as Exile-UI / GdE).
const BUGGED_IDS: [(&str, &str); 2] = [("c_g2_9_2_", "c_g2_9_2"), ("c_g3_16_", "c_g3_16")];

// ---------------------------------------------------------------- line parser

fn time_of(line: &str) -> Value {
    // "2026/11/29 10:04:21 ..."
    let b = line.as_bytes();
    let ok = b.len() >= 19
        && b[..19].iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'/',
            10 => *c == b' ',
            13 | 16 => *c == b':',
            _ => c.is_ascii_digit(),
        });
    if ok { json!(&line[..19]) } else { Value::Null }
}

fn digits(s: &str) -> (&str, &str) {
    let n = s.bytes().take_while(|c| c.is_ascii_digit()).count();
    (&s[..n], &s[n..])
}

/// Text after the first `]` of the line (the `[INFO Client 1]` tag). System lines start right there; a chat message
/// that types a system line ("#Name: ] : X is now level 90") has its text further on, so it never matches.
/// (Guia do Exilado 0.8.4, log-watcher.cjs: `^[^\]]*\]`.)
fn body(line: &str) -> Option<&str> {
    Some(&line[line.find(']')? + 1..])
}

/// Level-up line endings in every game language (the area line is always in English): text before and after the
/// level number. Guia do Exilado 0.8.4 (log-watcher.cjs LEVEL_TAILS).
const LEVEL_TAILS: &[(&str, &str)] = &[
    (" is now level ", ""),
    (" chegou ao nível ", ""),
    (" es ahora nivel ", ""),
    (" ist jetzt Stufe ", ""),
    (" vient de passer au niveau ", ""),
    (" достигает ", " уровня"),
    ("は現在レベル", "です"),
    ("의 레벨이 ", "이(가) 되었습니다"),
    (" 現在等級 ", ""),
];

/// Death line endings: English and Portuguese (the game writes the others in English too).
const DEATH_TAILS: &[&str] = &[" has been slain", " has committed suicide", " morreu"];

fn parse_area(line: &str) -> Option<(String, u32, Option<String>)> {
    let rest = body(line)?.strip_prefix(" Generating level ")?;
    let (lvl, rest) = digits(rest);
    let rest = rest.strip_prefix(" area \"")?;
    let end = rest.find('"')?;
    let id = &rest[..end];
    let after = &rest[end + 1..];
    let seed = after.strip_prefix(" with seed ").map(|s| digits(s).0).filter(|s| !s.is_empty()).map(String::from);
    if lvl.is_empty() || id.is_empty() { return None; }
    let mut id = id.to_lowercase();
    if let Some((_, fixed)) = BUGGED_IDS.iter().find(|(bad, _)| *bad == id) { id = fixed.to_string(); }
    // some areas are logged with a "c_" prefix; the data uses the id without it (c_g1_1 -> g1_1, c_p1_2 -> p1_2)
    if let Some(s) = id.strip_prefix("c_") {
        let b = s.as_bytes();
        if b.len() >= 2 && (b[0] == b'g' || b[0] == b'p') && b[1].is_ascii_digit() { id = s.to_string(); }
    }
    Some((id, lvl.parse().ok()?, seed))
}

fn parse_level(line: &str) -> Option<(String, String, u32)> {
    let rest = body(line)?.strip_prefix(" : ")?;
    // "Name (Class)" followed right away by one of the endings, the level number and the ending's tail.
    let (who, n) = LEVEL_TAILS.iter().find_map(|(pre, post)| {
        rest.match_indices(&format!("){pre}")).find_map(|(at, m)| {
            let (n, after) = digits(&rest[at + m.len()..]);
            (!n.is_empty() && after.starts_with(post)).then(|| (&rest[..at + 1], n))
        })
    })?;
    let who = who.strip_suffix(')')?;
    let open = who.rfind(" (")?;
    let class = &who[open + 2..];
    let name = who[..open].trim();
    if name.is_empty() || class.is_empty() || class.contains(')') || n.is_empty() { return None; }
    Some((name.to_string(), class.trim().to_string(), n.parse().ok()?))
}

fn parse_death(line: &str) -> Option<String> {
    let rest = body(line)?.strip_prefix(" : ")?;
    let rest = rest.trim_end();
    let rest = rest.strip_suffix('.').unwrap_or(rest);
    let name = DEATH_TAILS.iter().find_map(|t| rest.strip_suffix(t))?;
    // Character names have no spaces or colons, so a chat line ("@From Name: you has been slain.") never matches.
    if name.is_empty() || name.contains(|c: char| c.is_whitespace() || c == ':') { None } else { Some(name.to_string()) }
}

fn is_login(line: &str) -> bool {
    let low = line.to_lowercase();
    if low.contains("***** log file opening") { return true; }
    low.match_indices("connected to ").any(|(i, m)| low[i + m.len()..].split(' ').next().is_some_and(|host| host.contains(".login.")))
}

/// One Client.txt line -> event (without `initial`), or None.
pub fn parse_line(line: &str) -> Option<Value> {
    let time = time_of(line);
    if let Some((area_id, level, seed)) = parse_area(line) {
        return Some(json!({ "type": "area", "areaId": area_id, "areaLevel": level, "seed": seed, "time": time }));
    }
    if let Some((character, class, level)) = parse_level(line) {
        return Some(json!({ "type": "level", "character": character, "className": class, "level": level, "time": time }));
    }
    if let Some(character) = parse_death(line) {
        return Some(json!({ "type": "death", "character": character, "time": time }));
    }
    if is_login(line) { return Some(json!({ "type": "login", "time": time })); }
    None
}

fn with_initial(mut ev: Value, initial: bool) -> Value {
    ev["initial"] = json!(initial);
    ev
}

// ---------------------------------------------------------------- tail

/// Follows one log file by polling its size (GdE polls every 500 ms).
pub struct LogTail {
    pub file: Option<PathBuf>,
    offset: u64,
    partial: Vec<u8>,
    character: String,
}

impl LogTail {
    pub fn new() -> Self { Self { file: None, offset: 0, partial: Vec::new(), character: String::new() } }

    /// Only level/death lines of this character pass (empty = any character).
    pub fn set_character(&mut self, name: &str) { self.character = name.trim().to_lowercase(); }

    fn mine(&self, ev: &Value) -> bool {
        self.character.is_empty() || ev["character"].as_str().is_some_and(|c| c.to_lowercase() == self.character)
    }

    /// Starts following `file`: a status event, then the current state from the end of the file (initial: true).
    pub fn start(&mut self, file: Option<PathBuf>) -> Vec<Value> {
        self.file = file.clone();
        self.partial.clear();
        self.offset = 0;
        let Some(file) = file else { return vec![json!({ "type": "status", "file": null, "ok": false, "error": "not-found" })] };
        let shown = file.to_string_lossy().to_string();
        match std::fs::metadata(&file) {
            Ok(m) => {
                let mut out = vec![json!({ "type": "status", "file": shown, "ok": true })];
                out.extend(self.backscan(&file, m.len()));
                self.offset = m.len();
                out
            }
            Err(e) => vec![json!({ "type": "status", "file": shown, "ok": false, "error": e.to_string() })],
        }
    }

    fn backscan(&self, file: &Path, size: u64) -> Vec<Value> {
        let start = size.saturating_sub(BACKSCAN_BYTES);
        let Ok(buf) = read_range(file, start, size - start) else { return Vec::new() };
        let (mut area, mut level, mut login_after_area) = (None, None, false);
        for line in String::from_utf8_lossy(&buf).lines() {
            let Some(ev) = parse_line(line) else { continue };
            match ev["type"].as_str() {
                Some("area") => { area = Some(ev); login_after_area = false; }
                Some("login") => login_after_area = true,
                Some("level") if self.mine(&ev) => level = Some(ev),
                _ => {}
            }
        }
        let mut out = Vec::new();
        if let Some(ev) = level { out.push(with_initial(ev, true)); }
        if let Some(ev) = area { out.push(with_initial(ev, true)); }
        // last event was a login with no area after it: the player is at the login / character screen
        if login_after_area { out.push(json!({ "type": "login", "time": null, "initial": true })); }
        out
    }

    /// New complete lines since the last call.
    pub fn poll(&mut self) -> Vec<Value> {
        let Some(file) = self.file.clone() else { return Vec::new() };
        let Ok(meta) = std::fs::metadata(&file) else { return Vec::new() }; // the game is recreating the file
        let size = meta.len();
        if size < self.offset { self.offset = 0; self.partial.clear(); } // truncated or recreated (new session)
        if size == self.offset { return Vec::new(); }
        let buf = match read_range(&file, self.offset, size - self.offset) {
            Ok(b) => b,
            Err(e) => return vec![json!({ "type": "status", "file": file.to_string_lossy(), "ok": false, "error": e.to_string() })],
        };
        self.offset = size;
        self.partial.extend_from_slice(&buf);
        let Some(last_nl) = self.partial.iter().rposition(|c| *c == b'\n') else { return Vec::new() };
        let done: Vec<u8> = self.partial.drain(..=last_nl).collect();
        String::from_utf8_lossy(&done)
            .lines()
            .filter_map(parse_line)
            .filter(|ev| !matches!(ev["type"].as_str(), Some("level") | Some("death")) || self.mine(ev))
            .map(|ev| with_initial(ev, false))
            .collect()
    }
}

impl Default for LogTail {
    fn default() -> Self { Self::new() }
}

fn read_range(file: &Path, start: u64, len: u64) -> std::io::Result<Vec<u8>> {
    let mut f = File::open(file)?;
    f.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::with_capacity(len as usize);
    f.take(len).read_to_end(&mut buf)?;
    Ok(buf)
}

// ---------------------------------------------------------------- finding the log

fn drives() -> Vec<PathBuf> {
    (b'C'..=b'Z').map(|c| PathBuf::from(format!("{}:\\", c as char))).filter(|d| d.exists()).collect()
}

/// The standalone client's folder as GGG's installer records it: HKCU\Software\GrindingGearGames\Path of Exile 2,
/// value InstallLocation (read only).
#[cfg(windows)]
fn registry_install() -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (key, name) = (wide(r"Software\GrindingGearGames\Path of Exile 2"), wide("InstallLocation"));
    let mut buf = vec![0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    // SAFETY: both names end in a NUL, the buffer holds `size` bytes and the call writes at most that many
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
    if r != 0 { return None; }
    install_path(&String::from_utf16_lossy(&buf[..(size as usize / 2).min(buf.len())]))
}

#[cfg(not(windows))]
fn registry_install() -> Option<PathBuf> { None }

/// A registry InstallLocation as a folder: "E:\poe2\" is E:\poe2, a bare drive keeps its backslash, odd values are None.
fn install_path(raw: &str) -> Option<PathBuf> {
    let t = raw.trim_end_matches('\0').trim().trim_end_matches(['\\', '/']);
    if t.len() < 2 || t.chars().any(|c| c.is_control()) || !t.as_bytes()[0].is_ascii_alphabetic() || t.as_bytes()[1] != b':' { return None; }
    Some(PathBuf::from(if t.len() == 2 { format!("{t}\\") } else { t.to_string() }))
}

/// Steam libraries: the usual roots plus every path listed in their libraryfolders.vdf.
fn steam_libraries(drives: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = vec![PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"C:\Program Files\Steam")];
    for d in drives { roots.push(d.join("Steam")); roots.push(d.join("SteamLibrary")); }
    let mut out = Vec::new();
    for root in roots {
        if root.join("steamapps").exists() { out.push(root.clone()); }
        if let Ok(text) = std::fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
            out.extend(vdf_paths(&text));
        }
    }
    dedup(out)
}

/// `"path"  "D:\\SteamLibrary"` entries of a libraryfolders.vdf.
pub fn vdf_paths(text: &str) -> Vec<PathBuf> {
    text.lines()
        .filter_map(|l| {
            let l = l.trim();
            let rest = l.strip_prefix("\"path\"")?.trim();
            let v = rest.strip_prefix('"')?.strip_suffix('"')?;
            Some(PathBuf::from(v.replace("\\\\", "\\")))
        })
        .collect()
}

fn dedup(v: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = std::collections::HashSet::new();
    v.into_iter().filter(|p| seen.insert(p.to_string_lossy().to_lowercase())).collect()
}

/// Folders where Path of Exile 2 may be installed (Steam, GGG standalone, Epic).
pub fn game_folders() -> Vec<PathBuf> {
    let ds = drives();
    // the standalone client can be installed anywhere (e.g. E:poe2): its installer records the folder
    let mut out: Vec<PathBuf> = registry_install().into_iter().collect();
    out.extend(steam_libraries(&ds).into_iter().map(|l| l.join("steamapps").join("common").join("Path of Exile 2")));
    for d in &ds {
        out.push(d.join("Program Files (x86)").join("Grinding Gear Games").join("Path of Exile 2"));
        out.push(d.join("Program Files").join("Grinding Gear Games").join("Path of Exile 2"));
        out.push(d.join("Grinding Gear Games").join("Path of Exile 2"));
        out.push(d.join("Games").join("Path of Exile 2"));
        out.push(d.join("Program Files").join("Epic Games").join("PathOfExile2"));
        out.push(d.join("Epic Games").join("PathOfExile2"));
    }
    dedup(out)
}

/// Log files in `folders`/logs, most recently modified first: (file, mtime ms, size).
pub fn logs_in(folders: &[PathBuf]) -> Vec<(PathBuf, u64, u64)> {
    let mut found = Vec::new();
    for folder in folders {
        for name in LOG_NAMES {
            let file = folder.join("logs").join(name);
            if let Ok(m) = std::fs::metadata(&file) {
                if m.is_file() {
                    let mt = m.modified().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
                    found.push((file, mt, m.len()));
                }
            }
        }
    }
    found.sort_by(|a, b| b.1.cmp(&a.1));
    found
}

/// Every Client.txt found, newest first. `UMBRA_CLIENT_LOG` (dev/testing) replaces the search.
pub fn find_client_logs() -> Vec<(PathBuf, u64, u64)> {
    if let Some(p) = std::env::var_os("UMBRA_CLIENT_LOG") {
        let p = PathBuf::from(p);
        let m = std::fs::metadata(&p).ok();
        return vec![(p, 0, m.map_or(0, |m| m.len()))];
    }
    logs_in(&game_folders())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn registry_install_location() {
        assert_eq!(install_path(r"E:\poe2\"), Some(PathBuf::from(r"E:\poe2")));
        assert_eq!(install_path("C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\0"), Some(PathBuf::from(r"C:\Program Files (x86)\Grinding Gear Games\Path of Exile 2")));
        assert_eq!(install_path(r"E:\"), Some(PathBuf::from(r"E:\")), "a bare drive is not drive-relative");
        assert_eq!(install_path(""), None);
        assert_eq!(install_path("poe2"), None, "relative paths are ignored");
        assert_eq!(install_path("E:\\a\nb"), None);
    }

    #[test]
    fn area_lines() {
        let ev = parse_line(r#"2026/11/29 10:04:21 123 abc [DEBUG Client 1] Generating level 15 area "G1_4" with seed 2716591053"#).unwrap();
        assert_eq!(ev["type"], "area");
        assert_eq!(ev["areaId"], "g1_4");
        assert_eq!(ev["areaLevel"], 15);
        assert_eq!(ev["seed"], "2716591053");
        assert_eq!(ev["time"], "2026/11/29 10:04:21");
        assert_eq!(parse_line(r#"x [DEBUG Client 1] Generating level 2 area "C_G1_1""#).unwrap()["areaId"], "g1_1");
        assert_eq!(parse_line(r#"x [DEBUG Client 1] Generating level 2 area "C_P1_2""#).unwrap()["areaId"], "p1_2");
        assert_eq!(parse_line(r#"x [DEBUG Client 1] Generating level 40 area "C_G2_9_2_""#).unwrap()["areaId"], "g2_9_2", "bugged id fixed, then the c_ prefix dropped (as GdE)");
        assert_eq!(parse_line(r#"x [DEBUG Client 1] Generating level 65 area "MapHideoutFelled_Claimable""#).unwrap()["areaId"], "maphideoutfelled_claimable");
        assert_eq!(parse_line(r#"x [DEBUG Client 1] Generating level 65 area "C_HideoutX""#).unwrap()["areaId"], "c_hideoutx", "c_ prefix kept unless g/p + digit");
        assert!(parse_line(r#"x [DEBUG Client 1] Generating level 15 area "G1_4""#).unwrap()["seed"].is_null());
        assert_eq!(parse_line("2026/11/29 10:04:21 nothing here"), None);
    }

    #[test]
    fn level_death_login() {
        let ev = parse_line("2026/11/29 10:05:00 1 2 [INFO Client 9] : Exilada (Witch) is now level 12").unwrap();
        assert_eq!((ev["type"].as_str(), ev["character"].as_str(), ev["className"].as_str(), ev["level"].as_u64()), (Some("level"), Some("Exilada"), Some("Witch"), Some(12)));
        let ev = parse_line("2026/11/29 10:05:00 1 2 [INFO Client 9] : Name With Space (Infernalist) is now level 3").unwrap();
        assert_eq!(ev["character"], "Name With Space");
        assert_eq!(parse_line("2026/11/29 10:06:00 1 2 [INFO Client 9] : Exilada has been slain.").unwrap()["character"], "Exilada");
        assert_eq!(parse_line("2026/11/29 10:06:00 1 2 [INFO Client 9] : Exilada has committed suicide.").unwrap()["type"], "death");
        assert_eq!(parse_line("2026/11/29 09:00:00 1 2 [INFO Client 9] Connected to gru.login.pathofexile2.com in 40ms.").unwrap()["type"], "login");
        assert_eq!(parse_line("2026/11/29 09:00:00 ***** LOG FILE OPENING *****").unwrap()["type"], "login");
        assert_eq!(parse_line("2026/11/29 09:00:00 1 2 [INFO Client 9] Connected to 1.2.3.4:6112"), None);
        assert_eq!(parse_line("2026/11/29 10:05:00 1 2 [INFO Client 9] : @From X: Exilada (Witch) is now level 12 lol").map(|e| e["character"].clone()), Some(json!("@From X: Exilada")),
            "chat text can look like a level line; GdE has the same limit");
    }

    /// Guia do Exilado 0.8.4 scripts/test-log-paths.mjs: game languages and chat lines that type system text.
    #[test]
    fn game_languages_and_chat() {
        let line = |text: &str| format!("2026/12/10 10:00:00 1 2 [INFO Client 3] : {text}");
        for (text, class) in [
            ("Zahduk (Witch) is now level 12", "Witch"),
            ("Zahduk (Bruxa) chegou ao nível 12", "Bruxa"),
            ("Zahduk (Bruja) es ahora nivel 12", "Bruja"),
            ("Zahduk (Hexe) ist jetzt Stufe 12", "Hexe"),
            ("Zahduk (Sorcière) vient de passer au niveau 12.", "Sorcière"),
            ("Zahduk (Ведьма) достигает 12 уровня", "Ведьма"),
        ] {
            let ev = parse_line(&line(text)).unwrap_or_else(|| panic!("{text}"));
            assert_eq!((ev["type"].as_str(), ev["character"].as_str(), ev["className"].as_str(), ev["level"].as_u64()), (Some("level"), Some("Zahduk"), Some(class), Some(12)), "{text}");
        }
        for text in ["Zahduk has been slain.", "Zahduk morreu."] {
            let ev = parse_line(&line(text)).unwrap();
            assert_eq!((ev["type"].as_str(), ev["character"].as_str()), (Some("death"), Some("Zahduk")), "{text}");
        }
        assert_eq!(parse_line("2026/12/10 10:00:00 1 2 [INFO Client 3] #Fulano: Zahduk (Bruxa) chegou ao nível 99"), None);
        assert_eq!(parse_line(&line("#Fulano: o chefe morreu.")), None);
        assert_eq!(parse_line(&line("@From Fulano: you has been slain.")), None);
        let chat = |text: &str| format!("2026/12/10 10:00:00 1 2 [INFO Client 3] #Fulano: {text}");
        assert_eq!(parse_line(&chat(r#"] Generating level 40 area "G3_town" with seed 1"#)), None);
        assert_eq!(parse_line(&chat(r#"[DEBUG Client 9] Generating level 40 area "G3_town""#)), None);
        assert_eq!(parse_line(&chat("] : Zahduk (Monk) is now level 90")), None);
        assert_eq!(parse_line(&chat("] : Zahduk has been slain.")), None);
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("umbra-log-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn tail_backscan_and_poll() {
        let dir = temp("tail");
        let file = dir.join("Client.txt");
        std::fs::write(&file, concat!(
            "2026/11/29 09:00:00 ***** LOG FILE OPENING *****\n",
            "2026/11/29 09:01:00 1 2 [DEBUG Client 1] Generating level 1 area \"G1_1\" with seed 1\n",
            "2026/11/29 09:02:00 1 2 [INFO Client 9] : Other (Monk) is now level 9\n",
            "2026/11/29 09:03:00 1 2 [INFO Client 9] : Mine (Witch) is now level 4\n",
            "2026/11/29 09:04:00 1 2 [DEBUG Client 1] Generating level 3 area \"G1_2\" with seed 2\n",
        )).unwrap();
        let mut t = LogTail::new();
        t.set_character("mine");
        let evs = t.start(Some(file.clone()));
        assert_eq!(evs[0]["type"], "status");
        assert_eq!(evs[0]["ok"], true);
        assert_eq!(evs[1]["type"], "level");
        assert_eq!(evs[1]["character"], "Mine");
        assert_eq!(evs[1]["initial"], true);
        assert_eq!(evs[2]["areaId"], "g1_2");
        assert_eq!(evs.len(), 3, "no login: an area came after it");
        assert!(t.poll().is_empty());

        let mut f = std::fs::OpenOptions::new().append(true).open(&file).unwrap();
        write!(f, "2026/11/29 09:05:00 1 2 [INFO Client 9] : Other (Monk) is now level 10\n2026/11/29 09:05:01 1 2 [INFO Client 9] : Mine has been slain.\n2026/11/29 09:06:00 1 2 [DEBUG Client 1] Generating level 4 ar").unwrap();
        f.flush().unwrap();
        let evs = t.poll();
        assert_eq!(evs.len(), 1, "other character filtered, half line kept back: {evs:?}");
        assert_eq!(evs[0]["type"], "death");
        assert_eq!(evs[0]["initial"], false);
        write!(f, "ea \"G1_3\" with seed 3\r\n").unwrap();
        f.flush().unwrap();
        let evs = t.poll();
        assert_eq!(evs[0]["areaId"], "g1_3", "the line completed across two polls (CRLF)");

        // a new session truncates the file: start over from 0
        std::fs::write(&file, "2026/11/29 10:00:00 1 2 [INFO Client 9] Connected to gru.login.pathofexile2.com\n").unwrap();
        assert_eq!(t.poll()[0]["type"], "login");

        // login with no area after it: at the character screen
        let mut t2 = LogTail::new();
        let evs = t2.start(Some(file.clone()));
        assert_eq!(evs.last().unwrap()["type"], "login");
        assert_eq!(evs.last().unwrap()["initial"], true);

        let evs = LogTail::new().start(None);
        assert_eq!((evs[0]["ok"].as_bool(), evs[0]["error"].as_str()), (Some(false), Some("not-found")));
        let evs = LogTail::new().start(Some(dir.join("missing.txt")));
        assert_eq!(evs[0]["ok"], false);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finding_logs() {
        let dir = temp("find");
        let a = dir.join("A");
        let b = dir.join("B");
        std::fs::create_dir_all(a.join("logs")).unwrap();
        std::fs::create_dir_all(b.join("logs")).unwrap();
        std::fs::write(a.join("logs").join("Client.txt"), "old").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        std::fs::write(b.join("logs").join("LatestClient.txt"), "new").unwrap();
        let found = logs_in(&[a.clone(), b.clone(), dir.join("none")]);
        assert_eq!(found.len(), 2);
        assert!(found[0].0.ends_with("LatestClient.txt"), "newest first");
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\SteamLibrary\"\n\t}\n}\n";
        assert_eq!(vdf_paths(vdf), vec![PathBuf::from(r"D:\SteamLibrary")]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
