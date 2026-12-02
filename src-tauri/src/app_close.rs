use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct CloseGuard(AtomicBool);

#[tauri::command]
pub fn enable_close_guard(app: AppHandle) {
    app.state::<CloseGuard>().0.store(true, Ordering::Release);
}

pub fn request(app: &AppHandle) {
    if app.state::<CloseGuard>().0.load(Ordering::Acquire) {
        if let Err(error) = app.emit_to("main", "app-close-requested", ()) {
            eprintln!("Notify close guard: {error}");
        }
    } else {
        confirm_app_close(app.clone());
    }
}

#[tauri::command]
pub fn confirm_app_close(app: AppHandle) {
    crate::auto_backups::close(app);
}
