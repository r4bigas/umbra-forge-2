// Boot check: start PoB2 headless, new_build, info; panics on mismatch. cargo run --example boot
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};

fn main() {
    let dir = default_pob_dir();
    let manifest = std::fs::read_to_string(dir.join("manifest.xml")).expect("manifest.xml");
    let expected = manifest.split("<Version").nth(1).and_then(|s| s.split("number=\"").nth(1)).and_then(|s| s.split('"').next()).expect("manifest Version number");
    let engine = Engine::start(dir, std::env::temp_dir().join("umbra-forge-2-boot")).expect("engine boot");
    println!("new_build => {}", engine.call("new_build", "").expect("new_build"));
    let info = engine.call("info", "").expect("info");
    println!("info => {info}");
    let v: serde_json::Value = serde_json::from_str(&info).expect("info json");
    let version = v["version"].as_str().expect("version");
    assert!(version.starts_with("0."), "version {version} is not PoB2");
    assert_eq!(version, expected, "version != manifest");
    assert!(v["latestTreeVersion"].as_str().expect("latestTreeVersion").starts_with("0_"), "latestTreeVersion not a PoE2 tree");
    println!("boot OK");
}
