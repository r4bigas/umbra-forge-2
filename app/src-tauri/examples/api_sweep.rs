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

/// PoE2 tree versions: "0_1".."0_5" in Early Access, "1_0" and up since the full release; PoE1 trees are "3_x".
fn poe2_tree(v: &str) -> bool {
    v.split_once('_').and_then(|(major, _)| major.parse::<u32>().ok()).is_some_and(|m| m < 3)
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
    s.check(tag, poe2_tree(info["treeVersion"].as_str().unwrap_or("")), "info.treeVersion not PoE2");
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
        // a new (not copied) set is listed once (PoB's New*Set already adds it to the order list)
        let before = after[kind]["list"].as_array().map_or(0, |l| l.len()).saturating_sub(1); // a failed set_new is reported, not a panic
        let fresh = s.call(tag, "set_new", json!({ "kind": kind, "title": "Nova", "activate": false }));
        let list = fresh[kind]["list"].as_array().cloned().unwrap_or_default();
        let ids: Vec<String> = list.iter().map(|x| x["id"].to_string()).collect();
        let unique: std::collections::HashSet<&String> = ids.iter().collect();
        s.check(tag, list.len() == before + 1 && unique.len() == ids.len(), &format!("set_new {kind}: listed {ids:?}"));
        if let Some(id) = list.last().map(|x| x["id"].clone()) { s.call(tag, "set_delete", json!({ "kind": kind, "id": id })); }
    }
    let lo = s.call(tag, "loadout_new", json!({ "title": "Teste" }));
    s.check(tag, lo["loadouts"]["list"].as_array().map_or(false, |l| l.iter().any(|x| x["text"] == "Teste")), "loadout_new not listed");
    s.call(tag, "loadout_select", json!({ "index": 1 }));
    s.call(tag, "options_open", Value::Null);
    s.call(tag, "editor_popup_close", Value::Null);
    extras_sweep(s, tag);
}

// Calcs charts and the Mapas tab (PoB2's Data/ModMap.lua applied to the build).
const WAYSTONE: &str = "Item Class: Waystones\nRarity: Rare\nGrim Ground\nWaystone (Tier 15)\n--------\nWaystone Tier: 15\n\
Revives Available: 0\nMonster Pack Size: +12%\nMagic Monsters: +30%\nItem Rarity: +40%\n--------\nItem Level: 79\n--------\n\
+30% Monster Elemental Resistances\n+20% Monster Chaos Resistance\nPlayers have 40% less Recovery Rate of Life and Energy Shield\n\
Monsters have 30% increased Critical Hit Chance\n--------\nCorrupted\n";

fn extras_sweep(s: &mut Sweep, tag: &str) {
    let ch = s.call(tag, "charts", Value::Null);
    let types: Vec<&str> = ch["maxHit"].as_array().map(|l| l.iter().filter_map(|x| x["type"].as_str()).collect()).unwrap_or_default();
    s.check(tag, types == ["Physical", "Fire", "Cold", "Lightning", "Chaos"], &format!("charts.maxHit types {types:?}"));
    s.check(tag, ch["maxHit"][0]["value"].as_f64().unwrap_or(0.0) > 0.0, "charts.maxHit Physical is 0");
    s.check(tag, ch["tiles"]["spirit"].is_number(), "charts.tiles.spirit missing");
    s.check(tag, !ch["mitigation"].to_string().contains("SpellSuppression"), "charts.mitigation lists PoE1 spell suppression");
    let mods = s.call(tag, "map_mods", Value::Null);
    s.check(tag, mods.as_array().map_or(0, |l| l.len()) > 0, "map_mods empty");
    let ev = s.call(tag, "map_eval", json!({ "text": WAYSTONE }));
    let names: Vec<&str> = ev["rows"].as_array().map(|l| l.iter().filter_map(|x| x["name"].as_str()).collect()).unwrap_or_default();
    s.check(tag, names.contains(&"Resistant") && names.contains(&"of Smothering"), &format!("map_eval rows {names:?}"));
    s.check(tag, ev["tier"] == "HIGH", &format!("map_eval tier {}", ev["tier"]));
    s.check(tag, ev["overall"].as_u64().map_or(false, |v| v <= 3), &format!("map_eval overall severity {}", ev["overall"]));
    s.check(tag, ev["unknown"].to_string().contains("Critical Hit Chance"), "map_eval: unmatched line not listed as unknown");
    let rk = s.call(tag, "map_rank", json!({ "from": 1, "count": 3 }));
    s.check(tag, rk["each"].as_object().map_or(false, |m| m.len() == 3 && m.values().all(|x| x["sev"].is_u64())), "map_rank: no severities");

    // a waystone with lines PoB2 can't rate is a partial verdict, never a plain "Tranquilo"
    let ev = s.call(tag, "map_eval", json!({ "text": "Waystone Tier: 15\n+30% Monster Elemental Resistances\nMonsters deal 25% of Damage as Extra Fire\n" }));
    s.check(tag, ev["partial"] == true && ev["unknownCount"] == 1, &format!("map_eval partial {} unknownCount {}", ev["partial"], ev["unknownCount"]));
    let ev = s.call(tag, "map_eval", json!({ "text": "+30% Monster Elemental Resistances\n" }));
    s.check(tag, ev["partial"] == false, "map_eval: fully known waystone marked partial");
    // one line counts for one affix: Unwavering's two lines are not also Fecund
    let ev = s.call(tag, "map_eval", json!({ "text": "25% more Monster Life\nMonsters cannot be Stunned\n" }));
    let names: Vec<&str> = ev["rows"].as_array().map(|l| l.iter().filter_map(|x| x["name"].as_str()).collect()).unwrap_or_default();
    s.check(tag, names == ["Unwavering"], &format!("overlapping lines matched {names:?}"));

    // more monster elemental resistance never raises DPS, unless the build inverts enemy resistances
    // (attack.xml: Rakiata's Flow, HitsInvertEleResChance). There it must equal PoB2's own config path:
    // Resistant adds +40% to the Pinnacle preset's 50%, capped at 75%.
    let ev = s.call(tag, "map_eval", json!({ "text": "+30% Monster Elemental Resistances\n" }));
    let (base, all) = (ev["base"]["dps"].as_f64().unwrap_or(0.0), ev["all"]["dps"].as_f64().unwrap_or(0.0));
    if tag == "attack" {
        for k in ["enemyFireResist", "enemyColdResist", "enemyLightningResist"] { s.call(tag, "config_set", json!({ "var": k, "value": 75 })); }
        let pob = s.call(tag, "output", Value::Null)["CombinedDPS"].as_f64().unwrap_or(0.0);
        s.check(tag, pob > 0.0 && (all / pob - 1.0).abs() < 0.005, &format!("Resistant DPS {all} != PoB2 config enemy res 75 DPS {pob}"));
    } else {
        s.check(tag, all <= base * 1.000001, &format!("Resistant raised DPS {base} -> {all}"));
    }
}

// PoE2 tree mechanics: class/ascendancy round trip, weapon set allocation, attribute choice.
fn tree_mechanics(s: &mut Sweep, root: &std::path::Path) {
    let t = "tree";
    let tree: Value = serde_json::from_str(&std::fs::read_to_string(root.join("../../assets/tree/tree.json")).expect("tree.json")).unwrap();
    s.call(t, "new_build", Value::Null);
    // every class and ascendancy the UI offers: classId is PoB2's integerId, ascendClassId PoB2's 1-based order
    for (ci, class) in tree["classes"].as_array().unwrap().iter().enumerate() {
        let id = class["integerId"].as_i64().unwrap();
        let start = tree["nodes"].as_object().unwrap().iter()
            .find(|(_, n)| n["classStarts"].as_array().map_or(false, |a| a.iter().any(|x| x.as_u64() == Some(ci as u64))))
            .map(|(k, _)| k.clone()).unwrap_or_default();
        let ascs = class["ascendancies"].as_array().cloned().unwrap_or_default();
        for asc in 0..=ascs.len() {
            let st = s.call(t, "set_tree", json!({ "classId": id, "ascendClassId": asc, "nodes": [] }));
            s.check(t, st["classId"].as_i64() == Some(id), &format!("class {}: tree_state.classId {} != {id}", class["name"], st["classId"]));
            s.check(t, st["alloc"].as_array().map_or(false, |a| a.iter().any(|x| x.as_str() == Some(start.as_str()))),
                &format!("class {}: start node {start} not allocated", class["name"]));
            let want = if asc == 0 { "None".to_string() } else { ascs[asc - 1]["name"].as_str().unwrap_or("").to_string() };
            s.check(t, st["ascendClassName"].as_str() == Some(want.as_str()), &format!("class {} asc {asc}: {} != {want}", class["name"], st["ascendClassName"]));
        }
    }
    // Witch (integerId 1): start 54447 -> 44871 (+10 ES) -> 56216 (+5 to any Attribute)
    let witch = json!(1);
    let st = s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": ["44871", { "id": "56216", "ws": 2, "attr": "Str" }] }));
    s.check(t, st["ws"]["56216"] == 2, &format!("tree_state.ws[56216] = {} (want 2)", st["ws"]["56216"]));
    s.check(t, st["attr"]["56216"] == "Str", &format!("tree_state.attr[56216] = {} (want Str)", st["attr"]["56216"]));
    s.call(t, "weapon_swap", json!({ "second": false }));
    let str1 = s.call(t, "output", Value::Null)["Str"].as_f64().unwrap_or(0.0);
    s.call(t, "weapon_swap", json!({ "second": true }));
    let str2 = s.call(t, "output", Value::Null)["Str"].as_f64().unwrap_or(0.0);
    s.check(t, str2 == str1 + 5.0, &format!("weapon set II node: Str {str1} -> {str2} after weapon_swap (want +5)"));
    s.call(t, "weapon_swap", json!({ "second": false }));
    let dex0 = s.call(t, "output", Value::Null)["Dex"].as_f64().unwrap_or(0.0);
    let st = s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": ["44871", { "id": "56216", "attr": "Dex" }] }));
    s.check(t, st["attr"]["56216"] == "Dex" && st["ws"].get("56216").is_none(), &format!("attr Dex / ws 0 not kept: {} {}", st["attr"], st["ws"]));
    let dex1 = s.call(t, "output", Value::Null)["Dex"].as_f64().unwrap_or(0.0);
    s.check(t, dex1 == dex0 + 5.0, &format!("attribute node set to Dex: Dex {dex0} -> {dex1} (want +5)"));
    // a choice survives a set_tree that does not resend it; deallocating drops it; reallocating defaults to
    // Strength, as PoB2's AllocNode does
    let st = s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": ["44871", "56216"] }));
    s.check(t, st["attr"]["56216"] == "Dex", &format!("kept attribute {} (want Dex)", st["attr"]["56216"]));
    let st = s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": ["44871"] }));
    s.check(t, st["attr"].get("56216").is_none(), "deallocated attribute node kept its override");
    let st = s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": ["44871", "56216"] }));
    s.check(t, st["attr"]["56216"] == "Str", &format!("default attribute {} (want Str)", st["attr"]["56216"]));
    // interactive allocation goes through PoB2's own AllocNode / DeallocNode in the chosen weapon set mode
    let ids = |v: &Value| -> Vec<String> { let mut l: Vec<String> = v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(); l.sort(); l };
    s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": [] }));
    let st = s.call(t, "alloc_node", json!({ "id": "44871", "mode": 1 }));
    s.check(t, st["ws"]["44871"] == 1, &format!("alloc_node mode 1: ws {}", st["ws"]));
    // a set II node whose nearest route runs through set I: PoB2 re-routes from set II compatible roots or refuses
    let before = ids(&st["alloc"]);
    let p = s.call(t, "alloc_path", json!({ "id": "56216", "mode": 2 }));
    s.check(t, !ids(&p["add"]).contains(&"44871".to_string()), &format!("set II path runs through set I node 44871: {}", p["add"]));
    match s.engine.call("alloc_node", &json!({ "id": "56216", "mode": 2, "attr": "Str" }).to_string()) {
        Ok(r) => {
            let st: Value = serde_json::from_str(&r).unwrap();
            let added: Vec<String> = ids(&st["alloc"]).into_iter().filter(|x| !before.contains(x)).collect();
            println!("[{t}] set II via set I: re-routed through {added:?}");
            s.check(t, p["blocked"].is_null() && added == ids(&p["add"]), &format!("alloc_node added {added:?}, alloc_path said {}", p));
            s.check(t, added.iter().all(|x| st["ws"][x.as_str()] == 2) && st["ws"]["44871"] == 1, &format!("re-routed set II path ws {}", st["ws"]));
        }
        Err(e) => {
            println!("[{t}] set II via set I: refused ({e})");
            s.check(t, p["blocked"].is_string(), &format!("alloc_node refused ({e}) but alloc_path offered {}", p["add"]));
            let st = s.call(t, "tree_state", Value::Null);
            s.check(t, ids(&st["alloc"]) == before, "refused alloc_node changed the tree");
        }
    }
    // keystones never go into a weapon set (PassiveTreeView guard), and main-tree keystones only leave in normal mode
    let keystone = tree["nodes"].as_object().unwrap().iter()
        .find(|(_, n)| n["isKeystone"] == true && n["ascendancyName"].is_null()).map(|(k, _)| k.clone()).unwrap();
    s.check(t, s.engine.call("alloc_node", &json!({ "id": keystone, "mode": 2 }).to_string()).is_err(), "keystone allocated in weapon set mode");
    let st = s.call(t, "alloc_node", json!({ "id": keystone, "mode": 0 }));
    s.check(t, st["alloc"].as_array().map_or(false, |a| a.iter().any(|x| x.as_str() == Some(keystone.as_str()))), "keystone not allocated in normal mode");
    s.check(t, s.engine.call("dealloc_node", &json!({ "id": keystone, "mode": 1 }).to_string()).is_err(), "main-tree keystone deallocated in weapon set mode");
    s.call(t, "dealloc_node", json!({ "id": keystone, "mode": 0 }));
    // a set I node counts only while set I is active
    s.call(t, "set_tree", json!({ "classId": witch, "ascendClassId": 0, "nodes": [] }));
    s.call(t, "alloc_node", json!({ "id": "44871", "mode": 0 }));
    let st = s.call(t, "alloc_node", json!({ "id": "56216", "mode": 1, "attr": "Str" }));
    s.check(t, st["ws"]["56216"] == 1 && st["attr"]["56216"] == "Str", &format!("alloc_node mode 1 attr Str: ws {} attr {}", st["ws"], st["attr"]));
    s.call(t, "weapon_swap", json!({ "second": false }));
    let s1 = s.call(t, "output", Value::Null)["Str"].as_f64().unwrap_or(0.0);
    s.call(t, "weapon_swap", json!({ "second": true }));
    let s2 = s.call(t, "output", Value::Null)["Str"].as_f64().unwrap_or(0.0);
    s.check(t, s1 == s2 + 5.0, &format!("set I node with set II active: Str {s1} -> {s2} (want -5)"));
    s.call(t, "weapon_swap", json!({ "second": false }));
    let st = s.call(t, "set_attribute", json!({ "id": "56216", "attr": "Int", "mode": 0 }));
    s.check(t, st["attr"]["56216"] == "Int", &format!("set_attribute: {}", st["attr"]));
    let st = s.call(t, "dealloc_node", json!({ "id": "56216", "mode": 0 }));
    s.check(t, st["attr"].get("56216").is_none() && st["ws"].get("56216").is_none(), "dealloc_node left ws/attr behind");

    // the other tree methods inherited from Umbra 1 must work on PoB2
    let tip = s.call(t, "node_tooltip", json!({ "node": "56216" }));
    s.check(t, tip.as_array().map_or(false, |l| !l.is_empty()), "node_tooltip empty");
    let jr = s.call(t, "jewel_radii", Value::Null);
    s.check(t, jr["radii"].as_array().map_or(false, |l| !l.is_empty()), "jewel_radii has no radii");
    let mut p = s.call(t, "node_power", json!({ "start": true, "index": 1, "maxDepth": 3 }));
    for _ in 0..2000 { if p["done"] == true || p.is_null() { break; } p = s.call(t, "node_power", json!({ "index": 1 })); }
    s.check(t, p["nodes"].as_object().map_or(false, |m| !m.is_empty()), "node_power returned no nodes");
    let tl = s.call(t, "timeless_open", Value::Null);
    s.check(t, !tl.is_null(), "timeless_open returned nothing");
    s.call(t, "editor_popup_close", Value::Null);

    // official tree link: PoB2's Export Tree link, Reset, then PoB2's Import Tree restores the same nodes
    let before = s.call(t, "tree_state", Value::Null)["alloc"].as_array().map_or(0, |a| a.len());
    let ex = s.call(t, "tree_link_open", json!({ "export": true }));
    let link = find_ctrl(&ex["popup"]["controls"], "edit").and_then(|c| c["text"].as_str()).unwrap_or("").to_string();
    s.call(t, "editor_popup_close", Value::Null);
    // PoE2 trees have no official web URL in PoB2, so Export Tree gives the bare tree code
    s.check(t, link.len() > 8, &format!("tree export link: {link}"));
    s.call(t, "tree_link_open", Value::Null);
    s.call(t, "editor_set", json!({ "scope": "build", "popup": true, "name": "name", "text": "Link" }));
    s.call(t, "editor_set", json!({ "scope": "build", "popup": true, "name": "edit", "text": link }));
    let st = s.call(t, "editor_set", json!({ "scope": "build", "popup": true, "name": "import", "click": true }));
    // PoB2 closes the popup only when DecodeURL succeeded (it then makes the link the new active tree)
    s.check(t, st["popup"].is_null(), &format!("tree import kept the popup open: {}", st["popup"]["title"]));
    if !st["popup"].is_null() { s.call(t, "editor_popup_close", Value::Null); }
    let after = s.call(t, "tree_state", Value::Null)["alloc"].as_array().map_or(0, |a| a.len());
    s.check(t, before > 1 && after == before, &format!("tree link round trip: {before} nodes before, {after} after"));
}

fn opt_text(o: &Value) -> String {
    o.as_array().map(|r| r.iter().filter_map(|x| x[0].as_str()).collect()).unwrap_or_default()
}
fn find_ctrl<'a>(controls: &'a Value, name: &str) -> Option<&'a Value> {
    controls.as_array()?.iter().find(|c| c["name"] == name)
}
fn opt_index(c: Option<&Value>, want: &str) -> Option<usize> {
    c?["options"].as_array()?.iter().position(|o| opt_text(o) == want).map(|i| i + 1)
}
fn slot_item(items: &Value, slot: &str) -> i64 {
    items["slots"].as_array().and_then(|l| l.iter().find(|x| x["name"] == slot)).map_or(-1, |x| x["itemId"].as_i64().unwrap_or(0))
}

// PoE2 items: rune sockets, charms, weapon set II, tooltips, DBs and the item editor (PoB2's own controls).
fn items_sweep(s: &mut Sweep) {
    let t = "items";
    s.call(t, "new_build", Value::Null);
    let base = s.call(t, "output", Value::Null)["Armour"].as_f64().unwrap_or(0.0);
    // PoB2 keeps a socketed rune as "Rune: <name>" plus its mod line flagged (rune), as the game's copied text has it
    let body = |rune: &str| {
        let line = if rune == "None" { "" } else { "16% increased Armour, Evasion and Energy Shield (rune)\n" };
        format!("Rarity: RARE\nDoom Shell\nVaal Cuirass\nQuality: 20\nSockets: S S\nRune: {rune}\nRune: None\n{line}+50 to maximum Life")
    };
    let r = s.call(t, "item_add", json!({ "raw": body("Iron Rune"), "slot": "Body Armour" }));
    let with_rune = r["id"].as_i64().unwrap_or(0);
    s.check(t, slot_item(&r["items"], "Body Armour") == with_rune && with_rune > 0, "rune body armour not equipped in Body Armour");
    s.check(t, r["items"]["items"].as_array().map_or(false, |l| l.iter().any(|x| x["id"] == with_rune && x["raw"].as_str().unwrap_or("").contains("Rune: Iron Rune"))),
        "items raw lost Rune: Iron Rune");
    s.check(t, r["items"]["items"].as_array().map_or(false, |l| l.iter().any(|x| x["id"] == with_rune && x["runes"][0] == "Iron Rune" && x["runeSockets"] == 2)),
        "items: runes/runeSockets not reported");
    let armour_rune = s.call(t, "output", Value::Null)["Armour"].as_f64().unwrap_or(0.0);
    s.check(t, armour_rune > base, &format!("Armour {base} -> {armour_rune} after equipping rune body armour"));
    let r = s.call(t, "item_add", json!({ "raw": body("None"), "slot": "Body Armour" }));
    let armour_plain = s.call(t, "output", Value::Null)["Armour"].as_f64().unwrap_or(0.0);
    s.check(t, armour_rune > armour_plain, &format!("Iron Rune adds no Armour ({armour_plain} without, {armour_rune} with)"));
    s.call(t, "item_delete", json!({ "id": r["id"] }));
    s.call(t, "item_equip", json!({ "slot": "Body Armour", "id": with_rune }));

    // charm slot and weapon set II
    let r = s.call(t, "item_add", json!({ "raw": "Rarity: NORMAL\nThawing Charm", "slot": "Charm 1" }));
    s.check(t, slot_item(&r["items"], "Charm 1") == r["id"].as_i64().unwrap_or(-2), "charm not listed under Charm 1");
    s.call(t, "weapon_swap", json!({ "second": true }));
    let r = s.call(t, "item_add", json!({ "raw": "Rarity: NORMAL\nGolden Blade", "slot": "Weapon 1 Swap" }));
    s.check(t, slot_item(&r["items"], "Weapon 1 Swap") == r["id"].as_i64().unwrap_or(-2), "sword not listed under Weapon 1 Swap");
    s.check(t, r["items"]["useSecondWeaponSet"] == true, "useSecondWeaponSet not reported");
    s.call(t, "weapon_swap", json!({ "second": false }));

    // tooltips and PoB2's item databases
    let tt = s.call(t, "item_tooltip", json!({ "id": with_rune }));
    s.check(t, tt.as_array().map_or(false, |l| !l.is_empty()), "item_tooltip(id) empty");
    let tt = s.call(t, "item_tooltip", json!({ "raw": body("Iron Rune") }));
    s.check(t, tt.as_array().map_or(false, |l| !l.is_empty()), "item_tooltip(raw) empty");
    let db = s.call(t, "item_db", json!({ "q": "", "limit": 5 }));
    s.check(t, db["total"].as_i64().unwrap_or(0) > 0, "item_db uniques empty");
    if let Some(name) = db["items"][0]["name"].as_str() {
        s.call(t, "item_tooltip", json!({ "unique": name }));
    }
    let db = s.call(t, "item_db", json!({ "q": "", "rares": true, "limit": 5 }));
    s.check(t, db["total"].as_i64().unwrap_or(0) > 0, "item_db rares empty");

    // editor: open an equipped item, then craft from a PoE2 base, socket a rune, add to the build
    let st = s.call(t, "editor_open", json!({ "id": with_rune }));
    s.check(t, find_ctrl(&st["controls"], "displayItemRune1").is_some(), "editor_open: no displayItemRune1 control");
    s.call(t, "editor_close", Value::Null);
    let before = s.call(t, "items", Value::Null)["items"].as_array().map_or(0, |l| l.len());
    let st = s.call(t, "editor_craft", Value::Null);
    let pc = st["popup"]["controls"].clone();
    match opt_index(find_ctrl(&pc, "type"), "Body Armour: Armour") {
        Some(i) => { s.call(t, "editor_set", json!({ "popup": true, "name": "type", "index": i })); }
        None => s.check(t, false, "craft popup: no Body Armour: Armour type"),
    }
    let st = s.call(t, "editor_state", Value::Null);
    match opt_index(find_ctrl(&st["popup"]["controls"], "base"), "Vaal Cuirass") {
        Some(i) => { s.call(t, "editor_set", json!({ "popup": true, "name": "base", "index": i })); }
        None => s.check(t, false, "craft popup: no Vaal Cuirass base"),
    }
    let st = s.call(t, "editor_set", json!({ "popup": true, "name": "save", "click": true }));
    s.check(t, st["open"] == true && st["controls"].as_array().map_or(false, |l| !l.is_empty()), "editor_state after craft has no controls");
    // PoB2 labels rune entries by their mod line; the rune name comes through as the entry's detail
    let rune_idx = find_ctrl(&st["controls"], "displayItemRune1").and_then(|c| c["details"].as_array())
        .and_then(|d| d.iter().position(|x| opt_text(x) == "Iron Rune")).map(|i| i + 1);
    match rune_idx {
        Some(i) => {
            let st = s.call(t, "editor_set", json!({ "name": "displayItemRune1", "index": i }));
            let lines: String = st["tooltip"].to_string();
            s.check(t, lines.contains("Armour, Evasion and Energy Shield"), "rune choice not in editor tooltip");
        }
        None => s.check(t, false, "crafted Vaal Cuirass: no Iron Rune option"),
    }
    s.call(t, "editor_set", json!({ "name": "addDisplayItem", "click": true }));
    let after = s.call(t, "items", Value::Null);
    let n = after["items"].as_array().map_or(0, |l| l.len());
    s.check(t, n == before + 1, &format!("editor_craft add: {before} -> {n} items"));
    s.check(t, after["items"].as_array().and_then(|l| l.last()).map_or(false, |x| x["raw"].as_str().unwrap_or("").contains("Rune: Iron Rune")),
        "crafted item lost its rune");
    s.call(t, "editor_close", Value::Null);
}

fn num(v: &Value, k: &str) -> f64 { v[k].as_f64().unwrap_or(0.0) }
fn gem_id(gems: &Value, name: &str, support: bool) -> Value {
    gems.as_array().and_then(|l| l.iter().find(|g| g["name"] == name && g["support"] == support)).map_or(Value::Null, |g| g["id"].clone())
}

// PoE2 skills: gem picker from PoB2 data, spirit reservation, main skill, supports, weapon-set-specific groups.
fn skills_sweep(s: &mut Sweep, xml: &str) {
    let t = "skills";
    s.call(t, "load_xml", json!({ "xml": xml, "name": t }));
    let gems = s.call(t, "gems", Value::Null);
    let names: Vec<&str> = gems.as_array().map(|l| l.iter().filter_map(|g| g["name"].as_str()).collect()).unwrap_or_default();
    s.check(t, names.len() > 300, &format!("gems: only {} entries", names.len()));
    for n in ["Herald of Ice", "Ice Shot", "Bow Shot", "Fork"] { s.check(t, names.contains(&n), &format!("gems: no {n}")); }
    // PoB2 data has a skill and a support both named Unleash: the picker needs ids, not names
    let unleash_sup = gem_id(&gems, "Unleash", true);
    s.check(t, unleash_sup.is_string() && gem_id(&gems, "Unleash", false).is_string(), "gems: Unleash skill + support not both listed with ids");
    let herald = gem_id(&gems, "Herald of Ice", false);

    let sk = s.call(t, "skills", Value::Null);
    // PoB2 0.25 dropped the group's "Socketed in" slot for per-group weapon set flags (Set 1/2/3)
    let set_flags = sk["weaponSetCount"].is_number();
    if set_flags {
        let first = &sk["groups"][0];
        s.check(t, sk["weaponSetCount"].as_u64().is_some_and(|n| n == 2 || n == 3) && sk["weaponSet"] == 1, &format!("skills: weapon sets {} of {}", sk["weaponSet"], sk["weaponSetCount"]));
        s.check(t, first["sets"].as_array().is_some_and(|l| l.len() == 3) && first["setValid"].as_array().is_some_and(|l| l.len() == 3), &format!("skills: group without set flags {first}"));
    } else {
        let slots: Vec<&str> = sk["slots"].as_array().map(|l| l.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
        s.check(t, slots.contains(&"Weapon 1 Swap") && !slots.iter().any(|x| x.starts_with("Charm")), &format!("skills.slots not PoB2's group slot list: {slots:?}"));
    }
    let ngroups = sk["groups"].as_array().map_or(0, |l| l.len());

    // spirit: a Herald reserves spirit; unreserved drops by exactly what PoB2 reserved
    let o0 = s.call(t, "output", Value::Null);
    s.call(t, "group_add", json!({}));
    let g = ngroups + 1;
    let sk = s.call(t, "gem_set", json!({ "group": g, "id": herald }));
    let gem = &sk["groups"][g - 1]["gems"][0];
    s.check(t, gem["name"] == "Herald of Ice" && gem["errMsg"].is_null() && gem["support"] == false, &format!("gem_set by id: {gem}"));
    let o1 = s.call(t, "output", Value::Null);
    // output.SpiritReserved is capped at Spirit (this build is over-reserved); the group's own reservation is not
    let reserved = num(&sk["groups"][g - 1], "spiritReserved");
    let dropped = num(&o0, "SpiritUnreserved") - num(&o1, "SpiritUnreserved");
    println!("[{t}] Herald of Ice: Spirit {} group reserves {reserved}, unreserved {} -> {}", o1["Spirit"], o0["SpiritUnreserved"], o1["SpiritUnreserved"]);
    s.check(t, reserved > 0.0 && (dropped - reserved).abs() < 1e-6, &format!("Herald of Ice: group reserves {reserved}, unreserved -{dropped}"));
    let side = s.call(t, "sidebar", Value::Null);
    let labels = side["rows"].to_string();
    s.check(t, labels.contains("Unreserved Spirit"), "sidebar: no Unreserved Spirit row after reserving");
    let tip = s.call(t, "gem_tooltip", json!({ "group": g, "gem": 1 }));
    s.check(t, tip.as_array().map_or(0, |l| l.len()) > 3 && tip.to_string().contains("Herald of Ice"), "gem_tooltip: not PoB2's full gem tooltip");

    // gem_set by id works for names PoB2 data has twice
    let sk = s.call(t, "gem_set", json!({ "group": g, "id": unleash_sup }));
    let gem = &sk["groups"][g - 1]["gems"][1];
    s.check(t, gem["name"] == "Unleash" && gem["support"] == true && gem["errMsg"].is_null(), &format!("gem_set Unleash support by id: {gem}"));
    s.call(t, "gem_delete", json!({ "group": g, "gem": 2 }));

    // main skill: Bow Shot (group 1) vs Ice Shot (group 4) give different main DPS
    s.call(t, "set_main", json!({ "index": 1 }));
    let bow = num(&s.call(t, "output", Value::Null), "CombinedDPS");
    s.call(t, "set_main", json!({ "index": 4 }));
    let ice = num(&s.call(t, "output", Value::Null), "CombinedDPS");
    println!("[{t}] main DPS: Bow Shot {bow} | Ice Shot {ice}");
    s.check(t, bow > 0.0 && ice > 0.0 && bow != ice, &format!("set_main: Bow Shot {bow} vs Ice Shot {ice}"));
    for scope in ["main", "calcs"] {
        let r = s.call(t, "skill_select", json!({ "scope": scope }));
        s.check(t, r["rows"].as_array().map_or(false, |l| !l.is_empty()), &format!("skill_select {scope}: no rows"));
    }

    // support: Bow Shot without / with Brutality II
    s.call(t, "set_main", json!({ "index": 1 }));
    let sk = s.call(t, "skills", Value::Null);
    let pos = sk["groups"][0]["gems"].as_array().and_then(|l| l.iter().position(|x| x["name"] == "Brutality II")).map(|i| i + 1);
    match pos {
        Some(i) => {
            s.call(t, "gem_delete", json!({ "group": 1, "gem": i }));
            let without = num(&s.call(t, "output", Value::Null), "CombinedDPS");
            s.call(t, "gem_set", json!({ "group": 1, "id": gem_id(&gems, "Brutality II", true) }));
            let with = num(&s.call(t, "output", Value::Null), "CombinedDPS");
            println!("[{t}] Bow Shot DPS: without Brutality II {without} | with {with} (loaded {bow})");
            s.check(t, without != with && (with - bow).abs() <= bow * 0.005, &format!("support: without {without}, re-added {with}, loaded {bow}"));
        }
        None => s.check(t, false, "attack.xml group 1 has no Brutality II"),
    }

    // weapon-set-specific group: socketed in Weapon 1 Swap, it only reserves while set II is active.
    // Equipping the bow in the swap slot drops the swap talisman's item-granted group, so find ours by its gem.
    let items = s.call(t, "items", Value::Null);
    s.call(t, "item_equip", json!({ "slot": "Weapon 1 Swap", "id": slot_item(&items, "Weapon 1") }));
    let herald_group = |sk: &Value| sk["groups"].as_array().and_then(|l| l.iter().find(|x| x["source"].is_null() && x["gems"][0]["name"] == "Herald of Ice"))
        .map_or(Value::Null, |x| x.clone());
    let u0 = num(&s.call(t, "output", Value::Null), "SpiritUnreserved");
    let gi = herald_group(&s.call(t, "skills", Value::Null))["index"].clone();
    // set II only: PoB2 0.25 through the group's set flags, older PoB2 through the swap weapon slot
    let only_set2 = if set_flags { json!({ "index": gi, "sets": [false, true, false] }) } else { json!({ "index": gi, "slot": "Weapon 1 Swap" }) };
    let sk = s.call(t, "group_set", only_set2);
    let hg = herald_group(&sk);
    if set_flags {
        s.check(t, hg["sets"] == json!([false, true, false]), &format!("set flags after group_set: {}", hg["sets"]));
        let none = s.call(t, "group_set", json!({ "index": gi, "sets": [false, false, false] }));
        s.check(t, has_error_key(&none) || none.is_null(), "group_set accepted a group with no weapon set");
        s.fails.retain(|f| !f.contains("pelo menos um conjunto de armas")); // the refusal above is the expected outcome
    }
    s.check(t, hg["slotEnabled"] == false, &format!("set I: swap group slotEnabled {}", hg["slotEnabled"]));
    let u1 = num(&s.call(t, "output", Value::Null), "SpiritUnreserved");
    s.check(t, u1 - u0 == reserved, &format!("set I: moving Herald to swap gave unreserved {u0} -> {u1} (want +{reserved})"));
    // PoB2 0.25 calculates in the set the main group can use: the main group becomes one that can run in set II
    let main_before = s.call(t, "info", Value::Null)["mainSocketGroup"].clone();
    if set_flags {
        let skv = s.call(t, "skills", Value::Null);
        let g2 = skv["groups"].as_array().and_then(|l| l.iter().find(|x| x["index"] != gi && x["enabled"] == true && x["setLocked"] == false
            && x["sets"][1] == true && x["setValid"][1] == true && x["gems"].as_array().is_some_and(|g| g.iter().any(|m| m["support"] == false))))
            .map_or(Value::Null, |x| x["index"].clone());
        s.check(t, g2.is_number(), "no skill group usable in set II to be the main group");
        if g2.is_number() { s.call(t, "set_main", json!({ "index": g2 })); }
    }
    s.call(t, "weapon_swap", json!({ "second": true }));
    let skv = s.call(t, "skills", Value::Null);
    let hg = herald_group(&skv);
    if set_flags { s.check(t, skv["calcWeaponSet"] == 2, &format!("set II: calcWeaponSet {}", skv["calcWeaponSet"])); }
    s.check(t, hg["slotEnabled"] == true && num(&hg, "spiritReserved") > 0.0, &format!("set II: swap group {hg}"));
    let on = num(&s.call(t, "output", Value::Null), "SpiritUnreserved");
    s.call(t, "group_set", json!({ "index": gi, "enabled": false }));
    let off = num(&s.call(t, "output", Value::Null), "SpiritUnreserved");
    println!("[{t}] set II: unreserved {on} with swap Herald, {off} without");
    s.check(t, off - on == num(&hg, "spiritReserved"), &format!("set II: swap Herald unreserved {on} vs {off}"));
    s.call(t, "weapon_swap", json!({ "second": false }));
    if set_flags {
        // set III (PoB2 0.25): selectable from the bridge; the calc set follows the main group (PoB2's own rule)
        let it = s.call(t, "weapon_swap", json!({ "set": 3 }));
        s.check(t, it["weaponSet"] == 3 && it["weaponSetCount"] == 3, &format!("weapon_swap set 3: {} of {}", it["weaponSet"], it["weaponSetCount"]));
        println!("[{t}] set III selected: calc runs in set {}", it["calcWeaponSet"]);
        let bad = s.call(t, "weapon_swap", json!({ "set": 4 }));
        s.check(t, bad.is_null() || has_error_key(&bad), "weapon_swap accepted set 4");
        s.fails.retain(|f| !f.contains("conjunto de armas inválido")); // the refusal above is the expected outcome
        let it = s.call(t, "weapon_swap", json!({ "set": 1 }));
        s.check(t, it["weaponSet"] == 1 && it["useSecondWeaponSet"] == false, &format!("weapon_swap back to set 1: {}", it["weaponSet"]));
        if main_before.is_number() { s.call(t, "set_main", json!({ "index": main_before })); }
    }
    s.call(t, "group_delete", json!({ "index": gi }));
}

fn ctrl_text(controls: &Value, name: &str) -> String {
    find_ctrl(controls, name).map_or(String::new(), |c| if c["kind"] == "edit" { c["text"].as_str().unwrap_or("").to_string() } else { opt_text(&c["label"]) })
}

// PoB2 0.25 trade URL path: base64url of a zlib stream (TradeHelpers.B64GzipEncode)
fn b64_zlib(s: &str) -> String {
    use std::io::Read;
    let mut bits = 0u32;
    let mut n = 0;
    let mut raw = Vec::new();
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            _ => continue, // padding
        } as u32;
        bits = (bits << 6) | v;
        n += 6;
        if n >= 8 { n -= 8; raw.push((bits >> n) as u8); bits &= (1 << n) - 1; }
    }
    let mut out = String::new();
    let _ = flate2::read::ZlibDecoder::new(&raw[..]).read_to_string(&mut out);
    out
}

// percent-decoding for the trade URL's q= parameter
fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap_or(b'?'));
            i += 3;
        } else {
            out.push(if b[i] == b'+' { b' ' } else { b[i] });
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

// export -> load_code round trips, share code with weapon sets/attribute choices, Party/Compare/Import surfaces,
// PoB2's build-code import box, and the Trader's "Find best" query (offline: UMBRA_OFFLINE)
fn share_sweep(s: &mut Sweep, root: &std::path::Path) {
    for tag in ["attack", "spell", "minion"] {
        let t = &format!("share-{tag}");
        s.call(t, "load_xml", json!({ "xml": std::fs::read_to_string(root.join(format!("{tag}.xml"))).unwrap(), "name": tag }));
        let o1 = s.call(t, "output", Value::Null);
        let code = s.call(t, "export", Value::Null)["code"].as_str().unwrap_or("").to_string();
        s.check(t, code.len() > 100 && !code.contains('+') && !code.contains('/'), "export code is not base64url");
        s.call(t, "load_code", json!({ "code": code }));
        let o2 = s.call(t, "output", Value::Null);
        // the minion reference's damage is its minions' (player CombinedDPS is 0 in the PoB2 GUI too)
        let dps = |o: &Value| if tag == "minion" { num(&o["Minion"], "WithDotDPS") } else { num(o, "CombinedDPS") };
        for k in ["CombinedDPS", "Life"] {
            let (a, b) = if k == "Life" { (num(&o1, k), num(&o2, k)) } else { (dps(&o1), dps(&o2)) };
            println!("[{t}] {k} {a} -> {b} after export/load_code");
            s.check(t, a > 0.0 && (a - b).abs() <= a.abs() * 1e-9, &format!("{k} {a} -> {b} after export/load_code"));
        }
    }

    // weapon sets and attribute choices survive the share code (Witch: 44871, then 56216 in set II as Dex)
    let t = "share-tree";
    s.call(t, "new_build", Value::Null);
    s.call(t, "set_tree", json!({ "classId": 1, "ascendClassId": 0, "nodes": ["44871", { "id": "56216", "ws": 2, "attr": "Dex" }] }));
    let before = s.call(t, "tree_state", Value::Null);
    let code = s.call(t, "export", Value::Null)["code"].as_str().unwrap_or("").to_string();
    s.call(t, "new_build", Value::Null);
    s.call(t, "load_code", json!({ "code": code }));
    let after = s.call(t, "tree_state", Value::Null);
    s.check(t, before["ws"]["56216"] == 2 && before["attr"]["56216"] == "Dex", &format!("setup ws {} attr {}", before["ws"], before["attr"]));
    s.check(t, after["ws"] == before["ws"] && after["attr"] == before["attr"] && after["classId"] == before["classId"],
        &format!("share code lost weapon sets/attributes: ws {} attr {} class {}", after["ws"], after["attr"], after["classId"]));

    // PoB2's Import/Export tab: code box validates a code; the character section needs OAuth (PoE2 has no public profile)
    let t = "share-import";
    let attack = std::fs::read_to_string(root.join("attack.xml")).unwrap();
    s.call(t, "load_xml", json!({ "xml": attack, "name": "attack" }));
    let code = s.call(t, "export", Value::Null)["code"].as_str().unwrap_or("").to_string();
    let imp = s.call(t, "surface", json!({ "scope": "import" }));
    s.check(t, find_ctrl(&imp["controls"], "authenticateButton").is_some(), "import surface: no 'Authorize with Path of Exile' button");
    let imp = s.call(t, "editor_set", json!({ "scope": "import", "name": "importCodeIn", "text": code }));
    s.check(t, ctrl_text(&imp["controls"], "importCodeState").contains("Code is valid"), &format!("import code state: {}", ctrl_text(&imp["controls"], "importCodeState")));
    let imp = s.call(t, "editor_set", json!({ "scope": "import", "name": "importCodeIn", "text": "https://pobb.in/kid8DI3He1g4" }));
    s.check(t, ctrl_text(&imp["controls"], "importCodeState").contains("pobb.in"), &format!("pobb.in URL state: {}", ctrl_text(&imp["controls"], "importCodeState")));
    s.call(t, "editor_set", json!({ "scope": "import", "name": "generateCode", "click": true }));
    let imp = s.call(t, "surface", json!({ "scope": "import" }));
    s.check(t, ctrl_text(&imp["controls"], "generateCodeOut").len() > 100, "Generate left the code box empty");

    // Party: the tab draws, and a support code imports this build's buffs
    let t = "share-party";
    let party = s.call(t, "surface", json!({ "scope": "party" }));
    // PoB2's PartyTab:Draw draws only its background and controls: the surface is its positioned controls
    s.check(t, find_ctrl(&party["controls"], "importCodeIn").is_some() && find_ctrl(&party["controls"], "ShowAdvanceTools").is_some(),
        "party surface: no import box / advanced toggle");
    let plain = s.call(t, "export", Value::Null)["xml"].as_str().unwrap_or("").to_string();
    let sup = s.call(t, "export", json!({ "support": true }));
    let (support, sxml) = (sup["code"].as_str().unwrap_or("").to_string(), sup["xml"].as_str().unwrap_or("").to_string());
    println!("[{t}] support export: {} ExportedBuffs blocks (plain export {})", sxml.matches("<ExportedBuffs").count(), plain.matches("<ExportedBuffs").count());
    s.check(t, sxml.contains("<ExportedBuffs") && !plain.contains("<ExportedBuffs"), "support export carries no ExportedBuffs (or plain export does)");
    s.call(t, "editor_set", json!({ "scope": "party", "name": "importCodeIn", "text": support }));
    s.call(t, "editor_set", json!({ "scope": "party", "name": "importCodeGo", "click": true }));
    // the raw buff lists are PoB's "Show Advanced Info" view
    let party = s.call(t, "editor_set", json!({ "scope": "party", "name": "ShowAdvanceTools", "state": true }));
    let auras = ["editPartyMemberStats", "editAuras", "editCurses", "editWarcries", "editLinks", "enemyCond", "enemyMods"].iter()
        .map(|n| ctrl_text(&party["controls"], n)).collect::<String>();
    println!("[{t}] party buff lists after support import: {} chars", auras.len());
    s.check(t, !auras.is_empty(), "party: support code imported no buffs");
    s.call(t, "editor_set", json!({ "scope": "party", "name": "ShowAdvanceTools", "state": false }));
    s.call(t, "editor_set", json!({ "scope": "party", "name": "clear", "click": true }));

    // Compare: import a build to compare, then every view draws
    let t = "share-compare";
    let spell = std::fs::read_to_string(root.join("spell.xml")).unwrap();
    s.call(t, "load_xml", json!({ "xml": spell, "name": "spell" }));
    let cmp = s.call(t, "compare_import", json!({ "code": code, "label": "attack" }));
    s.check(t, cmp["draw"].as_array().map_or(false, |d| !d.is_empty()), "compare surface: empty draw list");
    let text = cmp["draw"].to_string();
    s.check(t, text.contains("attack"), "compare summary does not name the compared build");

    // Trader "Find best" (no OAuth token): PoB2 puts a weighted trade2 search URL in the row's box, no request
    let t = "share-trade";
    s.call(t, "load_xml", json!({ "xml": attack, "name": "attack" }));
    let tr = s.call(t, "trade_open", Value::Null);
    let best = |st: &Value| st["popup"]["controls"].as_array().and_then(|c| c.iter().find(|x| x["name"] == "bestButton1")).map_or(Value::Null, |x| x["enabled"].clone());
    // PoB2 0.25 enables it as soon as the popup has a league (Standard offline), before the list request returns
    println!("[{t}] Find best enabled on open: {}", best(&tr));
    // the UI ticks open popups: the (offline) league list falls back to PoB2's Standard/Hardcore
    let tr = s.call(t, "popup_tick", json!({ "scope": "build" }));
    s.check(t, best(&tr) == true, "Find best still disabled after the league list");
    s.check(t, tr["popup"]["title"].as_str().unwrap_or("").len() > 0, &format!("trade_open: no popup ({})", tr["popup"]["title"]));
    let st = s.call(t, "editor_set", json!({ "scope": "build", "popup": true, "name": "bestButton1", "click": true }));
    s.check(t, st["popup"]["title"] == "Query Options", &format!("Find best: popup {}", st["popup"]["title"]));
    s.call(t, "editor_set", json!({ "scope": "build", "popup": true, "name": "generateQuery", "click": true }));
    let mut url = String::new();
    for _ in 0..200 {
        let st = s.call(t, "popup_tick", json!({ "scope": "build" }));
        url = st["popup"]["controls"].as_array().and_then(|c| c.iter().find(|x| x["name"] == "uri1")).and_then(|x| x["text"].as_str()).unwrap_or("").to_string();
        if !url.is_empty() { break; }
    }
    println!("[{t}] Find best URL: {}", &url[..url.len().min(160)]);
    let prefix = "https://www.pathofexile.com/trade2/search/poe2/Standard";
    s.check(t, url.starts_with(prefix), &format!("Find best URL: {}", &url[..url.len().min(200)]));
    let rest = url.strip_prefix(prefix).unwrap_or("");
    let json_text = if let Some(q) = rest.strip_prefix("?q=") { url_decode(q) } else { b64_zlib(rest.trim_start_matches('/')) };
    let q: Value = serde_json::from_str(&json_text).unwrap_or(Value::Null);
    println!("[{t}] Find best URL {} chars, query {} chars: {}", url.len(), json_text.len(), &json_text[..json_text.len().min(120)]);
    // ?q= carried { query = ... }; the 0.25 path form carries the query object itself
    let q = if q["query"].is_object() { q["query"].clone() } else { q };
    let filters = q["stats"][0]["filters"].as_array().map_or(0, |f| f.len());
    println!("[{t}] query stats type {} with {filters} weighted filters", q["stats"][0]["type"]);
    s.check(t, q["stats"][0]["type"] == "weight2" || q["stats"][0]["type"] == "weight", &format!("query is not a weighted search: {}", q["stats"][0]["type"]));
    s.check(t, filters > 0, "weighted query has no stat filters");
    s.call(t, "editor_close", Value::Null);
}

fn main() {
    // the sweep never touches the network: PoB's downloads fail at the host instead
    std::env::set_var("UMBRA_OFFLINE", "1");
    let root = std::env::current_dir().unwrap().join("../../tests/reference");
    let engine = Engine::start(default_pob_dir(), std::env::temp_dir().join("umbra-forge-2-sweep")).expect("engine boot");
    let mut s = Sweep { engine, fails: vec![] };

    // write guard: relative writes (the cwd is the PoB install) are refused; userPath comes from the host user dir
    let g = s.call("guard", "guard_state", Value::Null);
    println!("guard: {g}");
    s.check("guard", g["rplus"].as_str().unwrap_or("").starts_with("read-only"), "io.open(relative, \"r+\") not refused");
    s.check("guard", g["write_refused"] == true, "io.open(\"umbra_x.tmp\", \"w\") did not return nil");
    s.check("guard", g["remove"].as_str().unwrap_or("").starts_with("read-only"), "os.remove(relative) not refused");
    s.check("guard", g["first_run"] == true, "io.open(\"first.run\") not nil");
    s.check("guard", g["currency"] == true, "currency cache not redirected into the engine user dir");
    s.check("guard", g["runtime_path"] != g["script_path"], "GetRuntimePath == GetScriptPath (Main.lua standalone branch puts userPath in the install)");
    let user_dir = g["user_dir"].as_str().unwrap_or("?").to_string();
    s.check("guard", g["user_path"].as_str() == Some(&format!("{user_dir}Path of Building (PoE2)/")),
        &format!("main.userPath {} not {user_dir}Path of Building (PoE2)/ (Settings.xml outside the engine user dir)", g["user_path"]));

    // http_get allow-list: other hosts, http and host tricks are refused before any request
    for url in ["https://example.com/", "http://poe.ninja/", "https://poe.ninja@example.com/", "https://poe.ninja.example.com/", "https://poe.ninja:8080/"] {
        let r = s.engine.call("http_get", &json!({ "url": url }).to_string());
        println!("[http] {url}: {r:?}");
        s.check("http", r.as_ref().err().map_or(false, |e| e.to_string().contains("host não permitido")), &format!("http_get({url}) not refused"));
    }
    // an allowed host passes the check and reaches the host, which is offline here
    let r = s.engine.call("http_get", &json!({ "url": "https://poe.ninja/" }).to_string());
    s.check("http", r.as_ref().err().map_or(false, |e| e.to_string().contains("offline")), &format!("http_get(poe.ninja) did not reach the host: {r:?}"));

    s.call("new", "new_build", Value::Null);
    let side = s.call("new", "sidebar", Value::Null);
    println!("sidebar (new build): {}", side["rows"].as_array().map(|r| r.iter().filter_map(|x| x["label"]["text"].as_str()).collect::<Vec<_>>().join(" | ")).unwrap_or_default());

    tree_mechanics(&mut s, &root);
    items_sweep(&mut s);
    skills_sweep(&mut s, &std::fs::read_to_string(root.join("attack.xml")).expect("attack.xml"));
    share_sweep(&mut s, &root);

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
