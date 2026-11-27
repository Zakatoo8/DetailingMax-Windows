use crate::settings::data_dir;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;

pub fn record(app: &AppHandle, message: &str) -> Result<(), String> {
    let path = data_dir(app)?.join("Logs");
    fs::create_dir_all(&path).map_err(|_| "Не удалось открыть каталог журнала.".to_owned())?;
    let file = path.join("application.log");
    if fs::metadata(&file).is_ok_and(|meta| meta.len() > 2 * 1024 * 1024) {
        let rotated = path.join("application.previous.log");
        if rotated.exists() {
            let _ = fs::remove_file(&rotated);
        }
        let _ = fs::rename(&file, rotated);
    }
    let mut writer = OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)
        .map_err(|_| "Не удалось открыть журнал.".to_owned())?;
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let message: String = message
        .chars()
        .take(4000)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    writeln!(writer, "{timestamp} {message}").map_err(|_| "Не удалось записать ошибку.".into())
}

#[tauri::command]
pub fn log_runtime_error(app: AppHandle, message: String) -> Result<(), String> {
    record(&app, &message)
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
}
