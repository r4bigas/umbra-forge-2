// Boot check: start PoB2 headless, new_build, info. cargo run --example boot
use umbra_forge_2_lib::engine::{default_pob_dir, Engine};

fn main() {
    let engine = Engine::start(default_pob_dir(), std::env::temp_dir().join("umbra-forge-2-boot")).expect("engine boot");
    println!("new_build => {}", engine.call("new_build", "").expect("new_build"));
    println!("info => {}", engine.call("info", "").expect("info"));
}
