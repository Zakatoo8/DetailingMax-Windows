#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod settings;

fn main() {
    tauri::Builder::default()
        .manage(settings::Settings::default())
        .invoke_handler(tauri::generate_handler![
            settings::get_welcome_name,
            settings::get_setting,
            settings::set_setting
        ])
        .run(tauri::generate_context!())
        .expect("Failed to start DetailingMax");
}
