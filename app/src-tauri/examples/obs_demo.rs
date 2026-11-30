// Dev check of the OBS mirror without the game: serves the OBS page on 127.0.0.1:47632 (key "demo-key-0123456789")
// with sample overlay data, so the page can be looked at in a browser:
//   cargo run --example obs_demo   then open http://127.0.0.1:47632/?key=demo-key-0123456789
use serde_json::json;
use std::sync::Arc;
use umbra_forge_2_lib::native::obs::{mime_of, Obs};

fn main() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let obs = Obs::new(Arc::new(move |rel: &str| std::fs::read(root.join(rel)).ok().map(|b| (b, mime_of(rel).to_string()))));
    obs.sync(&json!({ "obs": { "enabled": true, "port": 47632, "key": "demo-key-0123456789" } }));
    eprintln!("OBS demo: http://127.0.0.1:47632/?key=demo-key-0123456789  {}", obs.state());
    obs.store("umbra-forge:lang", &json!("pt-en"));
    obs.store("gde.macros.v1", &json!({ "items": [{ "id": "a", "label": "Hideout", "command": "/hideout" }, { "id": "b", "label": "AFK", "command": "/afk" }] }));
    obs.set_screen(1920, 1080);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    let mut t = 0u64;
    loop {
        // macros menu and an alarm always; the item popup comes and goes every 4 s
        obs.publish("macros", &json!({ "type": "open" }));
        obs.set_layer("macros", Some((200, 300, 450, 300, 1.5)));
        obs.publish("alarm", &json!({ "alarms": [{ "id": "x", "label": "Flask", "total": 600000, "state": "running", "endsAt": now + 600000, "left": 600000 }] }));
        obs.set_layer("alarm", Some((1400, 60, 420, 120, 1.5)));
        if t % 2 == 0 {
            obs.publish("item", &json!({ "type": "show", "text": "Item Class: Body Armours\nRarity: Unique\nGoldrim\nFeathered Tiara\n--------\nItem Level: 80" }));
            obs.set_layer("item", Some((900, 500, 480, 300, 1.5)));
        } else { obs.set_layer("item", None); }
        t += 1;
        std::thread::sleep(std::time::Duration::from_secs(4));
    }
}
