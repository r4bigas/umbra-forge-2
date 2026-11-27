// Override layer check: cargo run --example override_check
// Overrides with VERSION > installed are served instead of the install; VERSION <= installed is ignored.
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};

fn boot_with(version: &str, global_lua: &str) -> serde_json::Value {
    let ov = std::env::temp_dir().join(format!("umbra-overrides-{version}"));
    let _ = std::fs::remove_dir_all(&ov);
    std::fs::create_dir_all(ov.join("Data")).unwrap();
    std::fs::write(ov.join("VERSION"), format!("{version}\n")).unwrap();
    std::fs::write(ov.join("Data/Global.lua"), global_lua).unwrap();
    let user = std::env::temp_dir().join(format!("umbra-forge-2-override-{version}"));
    let engine = Engine::start_with_overrides(default_pob_dir(), user, Some(ov)).expect("engine boot");
    engine.call("new_build", "").expect("new_build");
    serde_json::from_str(&engine.call("override_state", "").expect("override_state")).expect("json")
}

fn main() {
    let installed = std::fs::read_to_string(default_pob_dir().join("Data/Global.lua")).expect("Global.lua");
    let text = format!("{installed}\nUMBRA_OVERRIDE = true\n");

    let on = boot_with("9.9.9", &text);
    println!("9.9.9 => {on}");
    assert_eq!(on["active"], true, "9.9.9 must be active");
    assert!(on["served"].as_array().unwrap().iter().any(|p| p == "Data/Global.lua"), "Data/Global.lua not served");

    let off = boot_with("0.0.1", &text);
    println!("0.0.1 => {off}");
    assert_eq!(off["active"], false, "0.0.1 must be inactive");
    assert!(off["served"].as_array().unwrap().is_empty(), "nothing may be served when inactive");
    println!("override OK");
}
