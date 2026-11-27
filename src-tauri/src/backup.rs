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

const DAY: u64 = 86_400;
const RETAIN: usize = 7;
type Error = Box<dyn std::error::Error + Send + Sync>;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn vacuum(db: &Connection, to: &Path) -> Result<(), Error> {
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
    Ok(from)
}

fn recent(directory: &Path) -> Result<Vec<(u64, PathBuf)>, Error> {
    let mut copies = vec![];
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        if let Some(day) = name
            .to_str()
            .and_then(|name| name.strip_prefix("auto-"))
            .and_then(|name| name.strip_suffix(".sqlite3"))
            .and_then(|n| n.parse::<u64>().ok())
        {
            copies.push((day, entry.path()));
        }
    }
    copies.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    Ok(copies)
}

fn daily(db: &Connection, directory: &Path, day: u64) -> Result<(), Error> {
    fs::create_dir_all(directory)?;
    let target = directory.join(format!("auto-{day}.sqlite3"));
    if !target.exists() {
        let staging = directory.join(format!(".auto-{day}-{}.sqlite3", std::process::id()));
        let result =
            vacuum(db, &staging).and_then(|_| fs::rename(&staging, &target).map_err(Into::into));
        if result.is_err() && staging.exists() {
            let _ = fs::remove_file(&staging);
        }
        result?;
    }
    for (_, path) in recent(directory)?.into_iter().skip(RETAIN) {
        fs::remove_file(path)?;
    }
    Ok(())
}

pub fn schedule(app: AppHandle) {
    std::thread::spawn(move || loop {
        match data_dir(&app) {
            Ok(path) => {
                if let Err(error) = crate::settings::with_db(&app, |db| {
                    if let Err(error) = daily(db, &path.join("Backups"), now() / DAY) {
                        eprintln!("Автокопия: {error}");
                    }
                    Ok(())
                }) {
                    eprintln!("Автокопия: {error}");
                }
            }
            Err(error) => eprintln!("Автокопия: {error}"),
        }
        std::thread::sleep(Duration::from_secs(3600));
    });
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_restores_data_and_rotates_only_daily_files() {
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
        for day in 1..=9 {
            daily(&db, dir.path(), day).unwrap();
        }
        assert_eq!(
            recent(dir.path())
                .unwrap()
                .into_iter()
                .map(|x| x.0)
                .collect::<Vec<_>>(),
            [9, 8, 7, 6, 5, 4, 3]
        );
        assert!(file.exists());
        let bad = dir.path().join("bad.sqlite3");
        fs::write(&bad, b"invalid").unwrap();
        assert!(validate(&bad).is_err());
    }
}
