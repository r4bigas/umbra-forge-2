// Copies Path of Building's LuaJIT (lua51.dll) next to the binaries so Windows finds it at startup.
// The import library is lua/lua51.lib (see lua/gen-lib.cmd and .cargo/config.toml).
use std::path::PathBuf;

fn main() {
    let pob = std::env::var("POB_DIR").map(PathBuf::from).unwrap_or_else(|_| {
        PathBuf::from(std::env::var("APPDATA").unwrap()).join("Path of Building Community (PoE2)")
    });
    let dll = pob.join("lua51.dll");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    // target/<profile>/ is the parent of the "build" folder above OUT_DIR: build/<pkg>-<hash>/out in older cargo,
    // build/<pkg>/<hash>/out in newer ones (a fixed depth copied the DLL into build/ and the exe did not start)
    let target_dir = out.ancestors().find(|p| p.file_name().is_some_and(|n| n == "build")).and_then(|p| p.parent())
        .unwrap_or_else(|| out.ancestors().nth(3).unwrap()).to_path_buf();
    for dir in [target_dir.clone(), target_dir.join("examples"), target_dir.join("deps")] {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::copy(&dll, dir.join("lua51.dll"));
    }
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=POB_DIR");
    tauri_build::build()
}
