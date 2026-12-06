// App updates from the project's GitHub releases (the player asked for it so the installer need not be fetched by hand).
// Network: one GET of api.github.com/repos/r4bigas/umbra-forge-2/releases/latest per check, and, only after the player
// clicks to install, the installer of that release from github.com/r4bigas/umbra-forge-2/releases/download/ (GitHub
// redirects it to its file host). Generic User-Agent, nothing about the player in the requests.
// The installer is run only when its SHA-256 equals the digest GitHub publishes for the release asset; the app then
// closes so the installer can replace its files, and the installer offers to open the new version.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime};

const LATEST: &str = "https://api.github.com/repos/r4bigas/umbra-forge-2/releases/latest";
const DOWNLOAD: &str = "https://github.com/r4bigas/umbra-forge-2/releases/download/";
const MAX_SIZE: u64 = 600 * 1024 * 1024;
const UA: &str = concat!("UmbraForge/", env!("CARGO_PKG_VERSION"));

/// "v1.2.3" or "1.2.3" -> (1, 2, 3).
pub fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let mut it = v.trim().trim_start_matches('v').split('.').map(|p| p.parse::<u64>().ok());
    let r = (it.next()??, it.next()??, it.next()??);
    if it.next().is_some() { return None; }
    Some(r)
}

/// The installer asset of a release: name, download URL, size, SHA-256 (hex). None when the release has no valid one.
fn installer(rel: &Value, version: &str) -> Option<(String, String, u64, String)> {
    let want = format!("UmbraForge2-Setup-{version}.exe");
    let a = rel["assets"].as_array()?.iter().find(|a| a["name"].as_str() == Some(want.as_str()))?;
    let url = a["browser_download_url"].as_str()?;
    let ok_url = url.starts_with(DOWNLOAD) && url.chars().all(|c| c.is_ascii_graphic());
    let digest = a["digest"].as_str()?.strip_prefix("sha256:")?.to_ascii_lowercase();
    let size = a["size"].as_u64()?;
    if !ok_url || digest.len() != 64 || !digest.chars().all(|c| c.is_ascii_hexdigit()) || size == 0 || size > MAX_SIZE { return None; }
    Some((want, url.to_string(), size, digest))
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(60)).user_agent(UA).build()
}

/// The latest release's JSON. Errors the UI words itself: UPD:RATE (GitHub's hourly limit for this network), UPD:NET.
fn latest_json() -> Result<Value, String> {
    match agent().get(LATEST).set("Accept", "application/vnd.github+json").call() {
        Ok(r) => r.into_string().map_err(|e| format!("UPD:NET {e}")).and_then(|t| serde_json::from_str(&t).map_err(|e| format!("UPD:NET {e}"))),
        Err(ureq::Error::Status(403 | 429, _)) => Err("UPD:RATE".into()),
        Err(e) => Err(format!("UPD:NET {e}")),
    }
}

/// The latest release against this version: { current, latest, newer, notes, page, asset: { name, size } | null }.
pub fn check() -> Result<Value, String> {
    let rel: Value = latest_json()?;
    let tag = rel["tag_name"].as_str().unwrap_or("");
    let latest = parse_version(tag).ok_or("GitHub: release without a version")?;
    let current = parse_version(env!("CARGO_PKG_VERSION")).unwrap_or((0, 0, 0));
    let version = format!("{}.{}.{}", latest.0, latest.1, latest.2);
    let asset = installer(&rel, &version);
    let page = rel["html_url"].as_str().filter(|u| u.starts_with("https://github.com/r4bigas/umbra-forge-2/")).unwrap_or("");
    Ok(json!({
        "current": env!("CARGO_PKG_VERSION"), "latest": version, "newer": latest > current,
        "notes": rel["body"].as_str().unwrap_or("").chars().take(20000).collect::<String>(), "page": page,
        "asset": asset.map(|(name, _, size, _)| json!({ "name": name, "size": size })),
    }))
}

fn hex(hash: &[u8]) -> String { hash.iter().map(|b| format!("{b:02x}")).collect() }

/// Downloads the latest installer in the background, checks it and runs it; events on `native:update`:
/// { type: 'progress', done, total }, { type: 'run' } (the app closes next) or { type: 'error', message }.
pub fn install<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        let send = |v: Value| { let _ = app.emit("native:update", v); };
        match download(&send) {
            Ok(path) => {
                match std::process::Command::new(&path).spawn() {
                    Ok(_) => {
                        send(json!({ "type": "run" }));
                        std::thread::sleep(Duration::from_millis(800));
                        app.exit(0);
                    }
                    Err(e) => send(json!({ "type": "error", "message": e.to_string() })),
                }
            }
            Err(e) => send(json!({ "type": "error", "message": e })),
        }
    });
}

fn download(send: &dyn Fn(Value)) -> Result<PathBuf, String> {
    let rel: Value = latest_json()?;
    let latest = parse_version(rel["tag_name"].as_str().unwrap_or("")).ok_or("GitHub: release without a version")?;
    if latest <= parse_version(env!("CARGO_PKG_VERSION")).unwrap_or((0, 0, 0)) { return Err("no newer version".into()); }
    let version = format!("{}.{}.{}", latest.0, latest.1, latest.2);
    let (name, url, size, digest) = installer(&rel, &version).ok_or("the release has no checked installer")?;
    let dir = std::env::temp_dir().join("umbra-forge-2-update");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    let part = path.with_extension("part");
    let resp = agent().get(&url).call().map_err(|e| format!("download: {e}"))?;
    let mut reader = resp.into_reader().take(MAX_SIZE + 1);
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let (mut hash, mut done, mut last) = (Sha256::new(), 0u64, 0u64);
    let mut buf = vec![0u8; 256 * 1024];
    let fail = |e: String| { let _ = std::fs::remove_file(&part); e };
    loop {
        let n = reader.read(&mut buf).map_err(|e| fail(format!("download: {e}")))?;
        if n == 0 { break; }
        hash.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(|e| fail(e.to_string()))?;
        done += n as u64;
        if done - last >= 2 * 1024 * 1024 { last = done; send(json!({ "type": "progress", "done": done, "total": size })); }
    }
    drop(file);
    send(json!({ "type": "progress", "done": done, "total": size }));
    if done != size { return Err(fail("download: incomplete file".into())); }
    let got = hex(&hash.finalize());
    if got != digest { return Err(fail("UPD:SUM".into())); }
    std::fs::rename(&part, &path).map_err(|e| fail(e.to_string()))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert_eq!(parse_version("v0.5.1"), Some((0, 5, 1)));
        assert_eq!(parse_version("1.10.0"), Some((1, 10, 0)));
        assert!(parse_version("v0.5").is_none() && parse_version("v0.5.1-beta").is_none() && parse_version("0.5.1.2").is_none());
        assert!(parse_version("0.10.0") > parse_version("0.9.9"));
    }

    #[test]
    fn installer_asset_checked() {
        let d = "a".repeat(64);
        let rel = |name: &str, url: &str, digest: &str| json!({ "assets": [{ "name": name, "browser_download_url": url, "size": 1000, "digest": digest }] });
        let good = rel("UmbraForge2-Setup-0.6.0.exe", "https://github.com/r4bigas/umbra-forge-2/releases/download/v0.6.0/UmbraForge2-Setup-0.6.0.exe", &format!("sha256:{d}"));
        assert_eq!(installer(&good, "0.6.0").map(|a| a.3), Some(d.clone()));
        assert!(installer(&good, "0.6.1").is_none(), "another version's file");
        let other_host = rel("UmbraForge2-Setup-0.6.0.exe", "https://example.com/UmbraForge2-Setup-0.6.0.exe", &format!("sha256:{d}"));
        assert!(installer(&other_host, "0.6.0").is_none(), "only the project's release downloads");
        let no_digest = rel("UmbraForge2-Setup-0.6.0.exe", "https://github.com/r4bigas/umbra-forge-2/releases/download/v0.6.0/UmbraForge2-Setup-0.6.0.exe", "");
        assert!(installer(&no_digest, "0.6.0").is_none(), "no checksum, no install");
        assert_eq!(hex(&Sha256::digest(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
