// Headless check: boot PoB's engine, load a build XML, then run API calls.
// cargo run --example spike -- <build.xml> [method [json-args]]...
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};

fn main() {
    let mut args = std::env::args().skip(1);
    let xml = std::fs::read_to_string(args.next().expect("usage: spike <build.xml> [method [args]]...")).expect("read xml");
    let t = std::time::Instant::now();
    let engine = Engine::start(default_pob_dir(), std::env::temp_dir().join("umbra-forge-2-spike")).expect("engine boot");
    eprintln!("boot {:?}", t.elapsed());
    let load = serde_json::json!({ "xml": xml }).to_string();
    let t = std::time::Instant::now();
    println!("load_xml => {}", engine.call("load_xml", &load).expect("load_xml"));
    eprintln!("load+calc {:?}", t.elapsed());
    let rest: Vec<String> = args.collect();
    let mut i = 0;
    while i < rest.len() {
        let method = &rest[i];
        let a = rest.get(i + 1).filter(|s| s.starts_with('{')).cloned();
        i += if a.is_some() { 2 } else { 1 };
        let t = std::time::Instant::now();
        match engine.call(method, a.as_deref().unwrap_or("")) {
            Ok(r) => println!("{method} ({:?}) => {}", t.elapsed(), if std::env::var("SPIKE_FULL").is_ok() { r.clone() } else { r.chars().take(1500).collect::<String>() }),
            Err(e) => println!("{method} ERROR => {e}"),
        }
    }
}
