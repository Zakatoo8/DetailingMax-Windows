use tauri::AppHandle;

#[tauri::command]
pub fn log_runtime_error(app: AppHandle, message: String) {
    crate::diagnostics::record_error(&app, &message);
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
}
