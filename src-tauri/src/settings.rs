use rusqlite::{params, Connection, OptionalExtension};
use std::{path::Path, sync::Mutex};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Settings(Mutex<Option<Connection>>);

pub(crate) fn open(path: &Path) -> Result<Connection, Box<dyn std::error::Error + Send + Sync>> {
    std::fs::create_dir_all(path)?;
    let mut db = Connection::open(path.join("detailingmax.sqlite3"))?;
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    crate::migrations::migrate(&mut db)?;
    Ok(db)
}

pub(crate) fn with_db<T>(
    app: &AppHandle,
    operation: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let state = app.state::<Settings>();
    let mut connection = state.0.lock().map_err(|e| {
        eprintln!("{e}");
        "База данных недоступна.".to_owned()
    })?;
    if connection.is_none() {
        let path = if cfg!(debug_assertions) {
            std::env::var_os("DETAILINGMAX_TEST_DATA").map(std::path::PathBuf::from)
        } else {
            None
        };
        let path = match path {
            Some(path) => path,
            None => app.path().app_data_dir().map_err(|e| {
                eprintln!("{e}");
                "Не удалось найти папку данных.".to_owned()
            })?,
        };
        *connection = Some(open(&path).map_err(|e| {
            eprintln!("{e}");
            "Не удалось открыть базу данных.".to_owned()
        })?);
    }
    operation(connection.as_ref().expect("initialized connection")).map_err(|e| {
        eprintln!("{e}");
        "Не удалось выполнить операцию с базой данных.".to_owned()
    })
}

#[tauri::command]
pub async fn get_setting(app: AppHandle, key: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_db(&app, |db| {
            db.query_row("SELECT value FROM settings WHERE key = ?1", [&key], |row| {
                row.get(0)
            })
            .optional()
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_welcome_name(app: AppHandle) -> Result<Option<String>, String> {
    let name = get_setting(app, "user_name".into()).await?;
    Ok(if cfg!(debug_assertions) { None } else { name })
}

#[tauri::command]
pub async fn set_setting(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let value = value.trim().to_owned();
    if key == "user_name" && (value.is_empty() || value.chars().count() > 40) {
        return Err("Введите имя длиной от 1 до 40 символов.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        with_db(&app, |db| {
            db.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )?;
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
