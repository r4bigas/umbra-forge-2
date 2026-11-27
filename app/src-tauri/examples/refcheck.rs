// Reference check: cargo run --example refcheck
// Loads each reference build (tests/reference/{attack,spell,minion}.xml) and compares PoB's output with the
// numbers read from the PoB2 0.23.1 GUI sidebar ({tag}.json). Numbers must match within 0.5% (or 0.5 absolute,
// for values the GUI rounds to integers); "mainSkill" must equal the GUI's main skill label; a nested object
// (Minion) is compared against the same nested output table. Also checks that an old-tree (0_3) build opens
// PoB's version-convert popup. Exits non-zero listing every mismatch.
use serde_json::{json, Map, Value};
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};

fn call(engine: &mut Engine, method: &str, args: Value) -> Result<Value, String> {
    let args = if args.is_null() { String::new() } else { args.to_string() };
    let r = engine.call(method, &args).map_err(|e| format!("{method}: Err {e}"))?;
    serde_json::from_str(&r).map_err(|e| format!("{method}: bad json {e}: {}", &r[..r.len().min(300)]))
}

fn compare(tag: &str, prefix: &str, want: &Map<String, Value>, got: &Value, fails: &mut Vec<String>) {
    for (k, w) in want {
        if k.starts_with('_') || k == "mainSkill" { continue; }
        let key = format!("{prefix}{k}");
        match w {
            Value::Object(m) => compare(tag, &format!("{key}."), m, &got[k], fails),
            _ => {
                let (Some(w), Some(g)) = (w.as_f64(), got[k].as_f64()) else {
                    println!("[{tag}] {key:<22} gui {w} umbra {} MISSING/NON-NUMERIC", got[k]);
                    fails.push(format!("[{tag}] {key}: gui {w} umbra {} (missing or non-numeric)", got[k]));
                    continue;
                };
                let ok = (g - w).abs() <= (w.abs() * 0.005).max(0.5);
                println!("[{tag}] {key:<22} gui {w:>12} umbra {g:>14.2} {}", if ok { "ok" } else { "MISMATCH" });
                if !ok { fails.push(format!("[{tag}] {key}: gui {w} umbra {g}")); }
            }
        }
    }
}

fn check_build(engine: &mut Engine, root: &std::path::Path, tag: &str, fails: &mut Vec<String>) -> Result<(), String> {
    let xml = std::fs::read_to_string(root.join(format!("{tag}.xml"))).map_err(|e| e.to_string())?;
    let want: Value = serde_json::from_str(&std::fs::read_to_string(root.join(format!("{tag}.json"))).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    call(engine, "load_xml", json!({ "xml": xml, "name": tag }))?;
    let side = call(engine, "sidebar", Value::Null)?;
    let main = side["mainSkills"].as_array().and_then(|l| l.iter().find(|s| s["index"] == side["main"]))
        .and_then(|s| s["label"].as_str()).unwrap_or("").to_string();
    let ok = main == want["mainSkill"].as_str().unwrap_or("");
    println!("[{tag}] mainSkill              gui {} umbra {main} {}", want["mainSkill"], if ok { "ok" } else { "MISMATCH" });
    if !ok { fails.push(format!("[{tag}] mainSkill: gui {} umbra {main}", want["mainSkill"])); }
    let out = call(engine, "output", Value::Null)?;
    compare(tag, "", want.as_object().unwrap(), &out, fails);
    Ok(())
}

fn main() {
    let root = std::env::current_dir().unwrap().join("../../tests/reference");
    let mut engine = Engine::start(default_pob_dir(), std::env::temp_dir().join("umbra-forge-2-refcheck")).expect("engine boot");
    let mut fails = vec![];
    for tag in ["attack", "spell", "minion"] {
        if let Err(e) = check_build(&mut engine, &root, tag, &mut fails) { fails.push(format!("[{tag}] {e}")); }
    }

    // old tree: PoB2 flags it and opens its "Convert" popup
    let old = (|| -> Result<(), String> {
        let xml = std::fs::read_to_string(root.join("old-tree.xml")).map_err(|e| e.to_string())?;
        let info = call(&mut engine, "load_xml", json!({ "xml": xml, "name": "old-tree" }))?;
        println!("[old-tree] treeVersion {} treeOld {}", info["treeVersion"], info["treeOld"]);
        if info["treeVersion"] != "0_3" || info["treeOld"] != true { return Err(format!("not an old tree: {info}")); }
        let st = call(&mut engine, "tree_convert_open", Value::Null)?;
        let popup = st["popup"].to_string();
        println!("[old-tree] popup {}", &popup[..popup.len().min(400)]);
        if st["popup"].is_null() || popup.contains("rror") { return Err(format!("no convert popup: {popup}")); }
        call(&mut engine, "editor_popup_close", Value::Null)?;
        Ok(())
    })();
    if let Err(e) = old { fails.push(format!("[old-tree] {e}")); }

    if fails.is_empty() { println!("REFCHECK PASS"); } else {
        println!("REFCHECK FAIL ({})", fails.len());
        fails.iter().for_each(|f| println!("  {f}"));
        std::process::exit(1);
    }
}
