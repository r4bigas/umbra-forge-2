// Core API sweep: cargo run --example api_sweep
// Loads each reference build (tests/reference/*.xml) and calls every core method; any Err, "error" key or
// "ERROR" text is a failure. Also round-trips builds with accented names in a temp builds folder.
// Exits non-zero listing every failure.
use serde_json::{json, Value};
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};

struct Sweep {
    engine: Engine,
    fails: Vec<String>,
}

fn has_error_key(v: &Value) -> bool {
    match v {
        Value::Object(m) => m.contains_key("error") || m.values().any(has_error_key),
        Value::Array(a) => a.iter().any(has_error_key),
        _ => false,
    }
}

impl Sweep {
    fn call(&mut self, tag: &str, method: &str, args: Value) -> Value {
        let args = if args.is_null() { String::new() } else { args.to_string() };
        match self.engine.call(method, &args) {
            Ok(r) => {
                let v: Value = serde_json::from_str(&r).unwrap_or(Value::Null);
                if r.contains("ERROR") || has_error_key(&v) {
                    self.fails.push(format!("[{tag}] {method}: {}", &r[..r.len().min(300)]));
                }
                println!("[{tag}] {method}: ok ({} bytes)", r.len());
                v
            }
            Err(e) => {
                self.fails.push(format!("[{tag}] {method}: Err {e}"));
                Value::Null
            }
        }
    }
    fn check(&mut self, tag: &str, ok: bool, what: &str) {
        if !ok { self.fails.push(format!("[{tag}] {what}")); }
    }
}

// first calcs cell with a breakdown reference
fn first_breakdown(calcs: &Value) -> Option<Value> {
    for sec in calcs.as_array()? {
        for sub in sec["subs"].as_array()? {
            for row in sub["rows"].as_array()? {
                match &row["bd"] {
                    Value::Object(m) => if let Some(r) = m.values().next() { return Some(r.clone()); },
                    Value::Array(a) => if let Some(r) = a.iter().find(|r| r.is_array()) { return Some(r.clone()); },
                    _ => {}
                }
            }
        }
    }
    None
}

fn sweep_build(s: &mut Sweep, tag: &str, xml: &str) {
    s.call(tag, "load_xml", json!({ "xml": xml, "name": tag }));
    let info = s.call(tag, "info", Value::Null);
    s.check(tag, info["treeVersion"].as_str().unwrap_or("").starts_with("0_"), "info.treeVersion not PoE2");
    let side = s.call(tag, "sidebar", Value::Null);
    let labels: Vec<String> = side["rows"].as_array().map(|r| r.iter().filter_map(|x| x["label"]["text"].as_str().map(String::from)).collect()).unwrap_or_default();
    s.check(tag, labels.iter().any(|l| l.contains("Spirit")), "sidebar has no Spirit row (PoB2 BuildDisplayStats)");
    let out = s.call(tag, "output", Value::Null);
    s.check(tag, out["Life"].as_f64().unwrap_or(0.0) > 0.0, "output.Life missing");
    println!("[{tag}] {} {} lvl {} | Life {} | Spirit {} | TotalDPS {} | CombinedDPS {}", info["className"], info["ascendClassName"], info["level"],
        out["Life"], out["Spirit"], out["TotalDPS"], out["CombinedDPS"]);
    let calcs = s.call(tag, "calcs", Value::Null);
    match first_breakdown(&calcs) {
        Some(r) => { s.call(tag, "calc_breakdown", json!({ "ref": r })); }
        None => s.check(tag, false, "calcs has no breakdown cell"),
    }
    let config = s.call(tag, "config", Value::Null);
    s.call(tag, "notes", Value::Null);
    s.call(tag, "notes_set", json!({ "text": "nota ç" }));
    let notes = s.call(tag, "notes", Value::Null);
    s.check(tag, notes["text"] == "nota ç", "notes_set round-trip");
    let sets = s.call(tag, "sets", Value::Null);
    s.check(tag, sets["tree"]["list"].as_array().map_or(false, |l| !l.is_empty()), "sets.tree.list empty (build did not load)");
    s.call(tag, "tree_extra", Value::Null); // later tasks own the tree; it must not crash here
    s.call(tag, "undo_state", Value::Null);
    s.call(tag, "custom_mods", Value::Null);
    s.call(tag, "export", Value::Null);
    s.call(tag, "set_level", json!({ "level": 90 }));

    // config edit + undo
    let var = config.as_array().and_then(|secs| secs.iter().flat_map(|sec| sec["vars"].as_array().cloned().unwrap_or_default())
        .find(|v| v["type"] == "check")).map(|v| (v["var"].clone(), v["value"].as_bool().unwrap_or(false)));
    if let Some((var, val)) = var {
        s.call(tag, "config_set", json!({ "var": var, "value": !val }));
        let u = s.call(tag, "undo_state", Value::Null);
        s.check(tag, u["config"]["undo"] == true, "config_set left no undo state");
        s.call(tag, "undo", json!({ "tab": "config" }));
    } else {
        s.check(tag, false, "config has no check option");
    }
    s.call(tag, "custom_mods_set", json!({ "blocks": [{ "title": "Default", "enabled": true, "text": "+10 to maximum Life" }] }));

    // sets: new (copy), rename, activate, delete for each kind
    for kind in ["tree", "items", "skills", "config"] {
        let active = sets[kind]["active"].clone();
        let after = s.call(tag, "set_new", json!({ "kind": kind, "copy": true, "id": active, "title": "Cópia" }));
        let new_id = after[kind]["list"].as_array().and_then(|l| l.last()).map(|x| x["id"].clone()).unwrap_or(Value::Null);
        s.call(tag, "set_rename", json!({ "kind": kind, "id": new_id, "title": "Cópia 2" }));
        s.call(tag, "set_activate", json!({ "kind": kind, "id": active }));
        s.call(tag, "set_delete", json!({ "kind": kind, "id": new_id }));
    }
    let lo = s.call(tag, "loadout_new", json!({ "title": "Teste" }));
    s.check(tag, lo["loadouts"]["list"].as_array().map_or(false, |l| l.iter().any(|x| x["text"] == "Teste")), "loadout_new not listed");
    s.call(tag, "loadout_select", json!({ "index": 1 }));
    s.call(tag, "options_open", Value::Null);
    s.call(tag, "editor_popup_close", Value::Null);
}

fn main() {
    let root = std::env::current_dir().unwrap().join("../../tests/reference");
    let engine = Engine::start(default_pob_dir(), std::env::temp_dir().join("umbra-forge-2-sweep")).expect("engine boot");
    let mut s = Sweep { engine, fails: vec![] };

    s.call("new", "new_build", Value::Null);
    let side = s.call("new", "sidebar", Value::Null);
    println!("sidebar (new build): {}", side["rows"].as_array().map(|r| r.iter().filter_map(|x| x["label"]["text"].as_str()).collect::<Vec<_>>().join(" | ")).unwrap_or_default());

    for tag in ["attack", "spell", "minion"] {
        let xml = std::fs::read_to_string(root.join(format!("{tag}.xml"))).expect("reference xml");
        sweep_build(&mut s, tag, &xml);
    }

    // builds folder round-trip in a temp dir with accented names (never the user's Builds folder)
    let dir = std::env::temp_dir().join("umbra-forge-2-sweep-builds");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let t = "builds";
    let real = s.call(t, "builds_list", Value::Null);
    s.check(t, real["dir"].as_str().unwrap_or("").ends_with("Documents/Path of Building (PoE2)/Builds/"), &format!("default builds dir {}", real["dir"]));
    s.call(t, "set_build_path", json!({ "path": dir.to_string_lossy() }));
    let l = s.call(t, "builds_list", Value::Null);
    if !l["dir"].as_str().map_or(false, |d| d.contains("umbra-forge-2-sweep-builds")) {
        // never run file operations against the user's real Builds folder
        s.fails.push(format!("[{t}] set_build_path not applied (dir {}); skipped file round-trip", l["dir"]));
        s.fails.iter().for_each(|f| println!("  {f}"));
        std::process::exit(1);
    }
    s.call(t, "build_folder", json!({ "op": "new", "name": "Ação Teste" }));
    s.call(t, "save_build", json!({ "name": "Build ç", "folder": "Ação Teste" }));
    let l = s.call(t, "builds_list", json!({ "folder": "Ação Teste" }));
    s.check(t, l["builds"].as_array().map_or(false, |b| b.iter().any(|x| x["name"] == "Build ç")), "Build ç not listed");
    let o = s.call(t, "open_build", json!({ "name": "Build ç", "folder": "Ação Teste" }));
    s.check(t, o["name"] == "Build ç", "open_build name");
    s.call(t, "build_file", json!({ "op": "rename", "name": "Build ç", "new": "Build é", "folder": "Ação Teste" }));
    let l = s.call(t, "builds_list", json!({ "folder": "Ação Teste" }));
    let names: Vec<&str> = l["builds"].as_array().map(|b| b.iter().filter_map(|x| x["name"].as_str()).collect()).unwrap_or_default();
    s.check(t, names == ["Build é"], &format!("after rename: {names:?}"));
    s.check(t, dir.join("Ação Teste").join("Build é.xml").exists(), "Build é.xml not on disk with its real name");
    let _ = std::fs::remove_dir_all(&dir);

    if s.fails.is_empty() {
        println!("api_sweep OK");
    } else {
        println!("\n{} FAILURES:", s.fails.len());
        for f in &s.fails { println!("  {f}"); }
        std::process::exit(1);
    }
}
