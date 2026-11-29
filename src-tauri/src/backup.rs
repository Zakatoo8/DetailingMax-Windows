use crate::{
    inventory::run,
    settings::{data_dir, with_db_mut},
};
use rusqlite::{backup::Backup, Connection, OpenFlags};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;

type Error = Box<dyn std::error::Error + Send + Sync>;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub(crate) fn vacuum(db: &Connection, to: &Path) -> Result<(), Error> {
    if to.exists() {
        return Err("Выберите имя для нового файла копии.".into());
    }
    let value = to.to_str().ok_or("Недопустимый путь.")?;
    db.execute("VACUUM INTO ?1", [value])?;
    Ok(())
}

fn validate(path: &Path) -> Result<Connection, Error> {
    let from = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    from.execute_batch("PRAGMA trusted_schema=OFF;")?;
    let version: u32 = from.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if !(3..=crate::migrations::LATEST).contains(&version) {
        return Err("Несовместимая версия базы DetailingMax.".into());
    }
    let count:i64=from.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND
      name IN ('settings','clients','vehicles','orders','order_items','vehicle_catalog','appointments','products','services','special_order_products','order_changes','import_profiles')",[],|r|r.get(0))?;
    if count != 12 {
        return Err("Файл не содержит схему DetailingMax.".into());
    }
    let result: String = from.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if result != "ok" {
        return Err("Копия повреждена.".into());
    }
    let broken = from.prepare("PRAGMA foreign_key_check")?.exists([])?;
    if broken {
        return Err("В копии повреждены связи между записями.".into());
    }
    for sql in [
        "SELECT key,value FROM settings LIMIT 0",
        "SELECT id,status FROM orders LIMIT 0",
        "SELECT id,price,quantity FROM order_items LIMIT 0",
    ] {
        from.prepare(sql)?;
    }
    if version >= 5 {
        for sql in [
            "SELECT id, price_date, is_current FROM price_lists LIMIT 0",
            "SELECT heading_key, level FROM price_headings LIMIT 0",
            "SELECT price_list_id, cost, stock, source_row FROM special_order_products LIMIT 0",
        ] {
            from.prepare(sql)?;
        }
    }
    Ok(from)
}

#[tauri::command]
pub async fn create_backup(app: AppHandle, path: String) -> Result<(), String> {
    run(app, move |db| {
        Ok(vacuum(db, Path::new(&path)).map_err(|e| e.to_string()))
    })
    .await?
}

#[tauri::command]
pub async fn validate_backup(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate(Path::new(&path))
            .map(|_| ())
            .map_err(|_| "Выберите целую резервную копию DetailingMax.".to_owned())
    })
    .await
    .map_err(|_| "Не удалось проверить копию.".to_owned())?
}

fn restore(db: &mut Connection, source: &Path, directory: &Path) -> Result<(), Error> {
    let from = validate(source)?;
    fs::create_dir_all(directory)?;
    let original = directory.join(format!(
        "before-restore-{}-{}.sqlite3",
        now(),
        std::process::id()
    ));
    vacuum(db, &original)?;
    Backup::new(&from, db)?.run_to_completion(100, Duration::from_millis(10), None)?;
    Ok(())
}

#[tauri::command]
pub async fn restore_backup(app: AppHandle, path: String) -> Result<(), String> {
    let directory = data_dir(&app)?;
    let source = PathBuf::from(path);
    if fs::canonicalize(&source)
        .ok()
        .zip(fs::canonicalize(directory.join("detailingmax.sqlite3")).ok())
        .is_some_and(|(a, b)| a == b)
    {
        return Err("Выберите файл резервной копии.".into());
    }
    let context = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        with_db_mut(&context, |db| {
            Ok(
                restore(db, &source, &directory.join("Backups")).map_err(|e| {
                    eprintln!("{e}");
                    "Не удалось восстановить копию.".to_owned()
                }),
            )
        })
    })
    .await
    .map_err(|_| "Не удалось восстановить копию.".to_owned())???;
    app.request_restart();
    Ok(())
}

#[derive(serde::Serialize)]
pub struct AppInfo {
    version: String,
    path: String,
}
#[tauri::command]
pub fn get_app_info(app: AppHandle) -> Result<AppInfo, String> {
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        path: data_dir(&app)?.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub fn open_app_folder(app: AppHandle, location: String) -> Result<(), String> {
    let data = data_dir(&app)?;
    let folder = match location.as_str() {
        "data" => data,
        "backup" => crate::auto_backups::backup_status(app)?.map_or_else(
            || data.join("Backups"),
            |status| PathBuf::from(status.actual_directory),
        ),
        _ => return Err("Неизвестная папка.".into()),
    };
    if !folder.is_dir() {
        return Err("Папка недоступна.".into());
    }
    crate::diagnostics::explorer(&folder, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_restores_data_and_rejects_invalid_files() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute("INSERT INTO settings VALUES('user_name','Максим')", [])
            .unwrap();
        let file = dir.path().join("manual.sqlite3");
        vacuum(&db, &file).unwrap();
        db.execute(
            "UPDATE settings SET value='Другое' WHERE key='user_name'",
            [],
        )
        .unwrap();
        restore(&mut db, &file, dir.path()).unwrap();
        assert_eq!(
            db.query_row(
                "SELECT value FROM settings WHERE key='user_name'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "Максим"
        );
        assert!(file.exists());
        let bad = dir.path().join("bad.sqlite3");
        fs::write(&bad, b"invalid").unwrap();
        assert!(validate(&bad).is_err());

        let future = dir.path().join("future.sqlite3");
        let future_db = Connection::open(&future).unwrap();
        future_db
            .pragma_update(None, "user_version", crate::migrations::LATEST + 1)
            .unwrap();
        drop(future_db);
        assert!(validate(&future).is_err());

        let incomplete = dir.path().join("incomplete.sqlite3");
        let incomplete_db = Connection::open(&incomplete).unwrap();
        incomplete_db
            .pragma_update(None, "user_version", crate::migrations::LATEST)
            .unwrap();
        incomplete_db
            .execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);")
            .unwrap();
        drop(incomplete_db);
        assert!(validate(&incomplete).is_err());
    }
}
