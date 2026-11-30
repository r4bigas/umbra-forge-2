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

/// Shows a blocking error box and exits (startup failures in the windowed build).
fn fatal(msg: &str) -> ! {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (text, title) = (wide(msg), wide("Umbra Forge 2"));
        unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR) };
    }
    eprintln!("{msg}");
    std::process::exit(1)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(native::app::on_shortcut).build())
        .setup(|app| {
            let user_dir = app.path().app_data_dir()?;
            // the real Documents folder (it may be redirected, e.g. to OneDrive): PoB2's Builds folder lives there
            if let Ok(docs) = app.path().document_dir() { std::env::set_var("UMBRA_DOCUMENTS", docs); }
            let engine = match engine::Engine::start(engine::default_pob_dir(), user_dir.clone()) {
                Ok(e) => e,
                // a windowed app has no console: say why it cannot start instead of closing silently
                Err(e) => fatal(&format!(
                    "O Umbra Forge 2 não conseguiu iniciar o motor do Path of Building (PoE2).

{e}

                     Reinstale o Umbra Forge 2 (o instalador traz o motor) ou instale o Path of Building Community (PoE2).

                     Umbra Forge 2 could not start the Path of Building (PoE2) engine. Reinstall Umbra Forge 2 or install Path of Building Community (PoE2)."
                )),
            };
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
