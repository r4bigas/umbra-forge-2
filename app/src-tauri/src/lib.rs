pub mod engine;
pub mod native;

use tauri::Manager;

/// Single entry point from the UI: `invoke('pob', { method, args })`, args/result are JSON strings.
#[tauri::command]
async fn pob(state: tauri::State<'_, engine::Engine>, method: String, args: String) -> Result<String, String> {
    state.call(&method, &args)
}

/// Game integration (Client.txt, focus, hotkeys, overlays): `invoke('native', { cmd, args })`, JSON strings.
#[tauri::command]
async fn native(app: tauri::AppHandle, state: tauri::State<'_, native::app::Native>, cmd: String, args: String) -> Result<String, String> {
    let args: serde_json::Value = serde_json::from_str(&args).unwrap_or_default();
    state.call(&app, &cmd, &args).map(|v| v.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(native::app::on_shortcut).build())
        .setup(|app| {
            let user_dir = app.path().app_data_dir()?;
            let engine = engine::Engine::start(engine::default_pob_dir(), user_dir.clone())?;
            app.manage(engine);
            app.manage(native::app::Native::start(app.handle(), user_dir));
            Ok(())
        })
        // the overlays are hidden windows: closing the main window quits the app
        .on_window_event(|w, ev| {
            if w.label() == "main" && matches!(ev, tauri::WindowEvent::Destroyed) { w.app_handle().exit(0); }
        })
        .invoke_handler(tauri::generate_handler![pob, native])
        .run(tauri::generate_context!())
        .expect("error while running Umbra Forge 2");
}
