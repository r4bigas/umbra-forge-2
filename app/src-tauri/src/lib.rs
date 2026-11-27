pub mod engine;

use tauri::Manager;

/// Single entry point from the UI: `invoke('pob', { method, args })`, args/result are JSON strings.
#[tauri::command]
async fn pob(state: tauri::State<'_, engine::Engine>, method: String, args: String) -> Result<String, String> {
    state.call(&method, &args)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let user_dir = app.path().app_data_dir()?;
            let engine = engine::Engine::start(engine::default_pob_dir(), user_dir)?;
            app.manage(engine);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![pob])
        .run(tauri::generate_context!())
        .expect("error while running Umbra Forge 2");
}
