use rusqlite::{params, Connection, OptionalExtension};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Settings {
    connection: Mutex<Option<Connection>>,
    closed: AtomicBool,
}

#[derive(Debug)]
struct PreMigrationBackupError;
impl std::fmt::Display for PreMigrationBackupError {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str("Не удалось создать копию перед обновлением базы. Проверьте свободное место и доступ к папке Backups.")
    }
}
impl std::error::Error for PreMigrationBackupError {}

pub(crate) fn open(path: &Path) -> Result<Connection, Box<dyn std::error::Error + Send + Sync>> {
    std::fs::create_dir_all(path)?;
    let mut db = Connection::open(path.join("detailingmax.sqlite3"))?;
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    let version: u32 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let has_schema: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%')",
        [],
        |row| row.get(0),
    )?;
    let needs_backup = has_schema && version < crate::migrations::LATEST;
    if needs_backup {
        crate::backup::before_migration(&db, path, version).map_err(|error| {
            eprintln!("Pre-migration backup: {error}");
            PreMigrationBackupError
        })?;
    }
    crate::migrations::migrate(&mut db)?;
    if needs_backup {
        if let Err(error) = crate::backup::rotate_migration_backups(path) {
            eprintln!("Migration backup rotation: {error}");
        }
    }
    Ok(db)
}

pub(crate) fn with_db<T>(
    app: &AppHandle,
    operation: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    with_db_mut(app, |db| operation(db))
}

pub(crate) fn close_database(app: &AppHandle) {
    let state = app.state::<Settings>();
    state.closed.store(true, Ordering::Release);
    let mut slot = match state.connection.try_lock() {
        Ok(slot) => slot,
        Err(_) => return,
    };
    if let Some(db) = slot.take() {
        if let Err((_, error)) = db.close() {
            eprintln!("Close SQLite: {error}");
        }
    }
}

pub(crate) fn data_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    if cfg!(debug_assertions) {
        if let Some(path) = std::env::var_os("DETAILINGMAX_TEST_DATA") {
            return Ok(path.into());
        }
    }
    app.path().app_data_dir().map_err(|e| {
        eprintln!("{e}");
        "Не удалось найти папку данных.".to_owned()
    })
}

pub(crate) fn with_db_mut<T>(
    app: &AppHandle,
    operation: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let state = app.state::<Settings>();
    let mut connection = state.connection.lock().map_err(|e| {
        eprintln!("{e}");
        "База данных недоступна.".to_owned()
    })?;
    if state.closed.load(Ordering::Acquire) {
        return Err("Приложение завершает работу.".into());
    }
    if connection.is_none() {
        let path = data_dir(app)?;
        *connection = Some(open(&path).map_err(|e| {
            crate::diagnostics::event(
                app,
                "ERROR",
                "migration",
                serde_json::json!({"success":false}),
            );
            eprintln!("{e}");
            if e.is::<PreMigrationBackupError>() {
                e.to_string()
            } else {
                "Не удалось открыть базу данных.".to_owned()
            }
        })?);
        crate::diagnostics::event(
            app,
            "INFO",
            "migration",
            serde_json::json!({"success":true,"schema":crate::migrations::LATEST}),
        );
    }
    operation(connection.as_mut().expect("initialized connection")).map_err(|e| {
        eprintln!("{e}");
        let code = e.sqlite_error().map(|failure| failure.extended_code);
        crate::diagnostics::event(
            app,
            "ERROR",
            "database_error",
            serde_json::json!({"sqliteCode":code}),
        );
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
    Ok(if cfg!(debug_assertions) {
        None
    } else {
        name.filter(|name| valid_user_name(name))
    })
}

#[tauri::command]
pub async fn set_setting(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let value = value.trim().to_owned();
    if key == "user_name" && !valid_user_name(&value) {
        return Err("Введите имя русскими или английскими буквами, до 60 символов.".into());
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

fn valid_user_name(name: &str) -> bool {
    fn letter(ch: char) -> bool {
        ch.is_ascii_alphabetic() || matches!(ch, 'А'..='Я' | 'а'..='я' | 'Ё' | 'ё')
    }
    name.chars().any(letter)
        && name.chars().count() <= 60
        && name
            .chars()
            .all(|ch| letter(ch) || matches!(ch, ' ' | '-' | '\'' | '’'))
}

#[cfg(test)]
mod tests {
    use super::valid_user_name;

    #[test]
    fn rejects_invalid_owner_names() {
        assert!(valid_user_name("Анна-Мария"));
        assert!(valid_user_name("Артём Ёлкин"));
        assert!(valid_user_name("Max"));
        assert!(valid_user_name("Anne-Marie O’Neill"));
        assert!(valid_user_name(&"A".repeat(60)));
        assert!(!valid_user_name(&"A".repeat(61)));
        assert!(!valid_user_name("Max123"));
        assert!(!valid_user_name("-"));
    }
}
